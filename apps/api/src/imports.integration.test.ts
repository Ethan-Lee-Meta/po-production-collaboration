import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import {
  createDatabase,
  type DatabaseConnection,
  migrateDatabase,
  schema,
  seedCustomers,
  seedWorkflowV3,
} from "@po-flow/database";
import { LocalFileStorage } from "@po-flow/file-storage";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { buildApp } from "./app.js";
import { hashPassword } from "./auth/password.js";
import { ROLE_MATRIX, seedRoleMatrix } from "./auth/role-matrix.js";
import type { AppConfig } from "./config.js";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;
const wallisId = "10000000-0000-4000-8000-000000000001";

function authCookies(setCookie: string | string[] | undefined) {
  const pairs: string[] = [];
  for (const value of Array.isArray(setCookie) ? setCookie : [setCookie]) {
    const pair = value?.split(";", 1)[0];
    if (pair) {
      pairs.push(pair);
    }
  }
  const csrf = pairs
    .find((pair) => pair.startsWith("po_csrf="))
    ?.slice("po_csrf=".length);
  if (!csrf) {
    throw new Error("Expected authentication cookies");
  }
  return { cookie: pairs.join("; "), csrf };
}

function multipartBody(options: {
  content: Buffer;
  filename: string;
  mediaType: string;
  customerId?: string | undefined;
}) {
  const boundary = `po-flow-${crypto.randomUUID()}`;
  const chunks: Buffer[] = [];
  if (options.customerId) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="customerId"\r\n\r\n${options.customerId}\r\n`,
      ),
    );
  }
  chunks.push(
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${options.filename}"\r\nContent-Type: ${options.mediaType}\r\n\r\n`,
    ),
    options.content,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  );
  return {
    contentType: `multipart/form-data; boundary=${boundary}`,
    payload: Buffer.concat(chunks),
  };
}

describeWithDatabase("source-file import API", () => {
  let app: FastifyInstance;
  let auth: { cookie: string; csrf: string };
  let connection: DatabaseConnection;
  let storageRoot: string;
  let userId: string;

  beforeAll(async () => {
    storageRoot = await mkdtemp(path.join(tmpdir(), "po-flow-import-api-"));
    connection = createDatabase(testDatabaseUrl as string, 4);
    await migrateDatabase(connection.db);
    const config: AppConfig = {
      nodeEnv: "test",
      logLevel: "silent",
      host: "127.0.0.1",
      port: 8080,
      databaseUrl: testDatabaseUrl ?? "postgresql://unused",
      storageRoot,
      publicOrigin: "http://127.0.0.1:4173",
      sessionCookieSecure: false,
      sessionTtlHours: 8,
      rolePreviewEnabled: false,
      uploadMaxBytes: 1_024 * 1_024,
    };
    const storage = new LocalFileStorage(storageRoot);
    await storage.initialize();
    app = await buildApp({
      config,
      databaseConnection: connection,
      fileStorage: storage,
    });
  });

  beforeEach(async () => {
    await connection.client.unsafe(
      'TRUNCATE TABLE "users", "roles", "customers", "audit_events", "jobs", "source_files", "workflow_templates", "translation_entries", "missing_translations" CASCADE',
    );
    await seedRoleMatrix(connection.db);
    await seedCustomers(connection.db);
    await seedWorkflowV3(connection.db);
    const [user] = await connection.db
      .insert(schema.users)
      .values({
        username: "admin",
        displayName: "管理员",
        passwordHash: await hashPassword("correct-password"),
      })
      .returning({ id: schema.users.id });
    const adminRole = ROLE_MATRIX.find(({ key }) => key === "administrator");
    if (!user || !adminRole) {
      throw new Error("Test administrator setup failed");
    }
    userId = user.id;
    await connection.db.insert(schema.userRoles).values({
      userId: user.id,
      roleId: adminRole.id,
    });
    const login = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      remoteAddress: `127.0.3.${Math.floor(Math.random() * 200) + 1}`,
      payload: { username: "admin", password: "correct-password" },
    });
    auth = authCookies(login.headers["set-cookie"]);
  });

  afterAll(async () => {
    await app.close();
    await rm(storageRoot, { recursive: true, force: true });
  });

  async function upload(
    options: {
      content?: Buffer | undefined;
      customerId?: string | undefined;
      filename?: string | undefined;
      mediaType?: string | undefined;
    } = {},
  ) {
    const body = multipartBody({
      content: options.content ?? Buffer.from("%PDF-1.7\nPO fixture"),
      customerId: options.customerId,
      filename: options.filename ?? "wallis.pdf",
      mediaType: options.mediaType ?? "application/pdf",
    });
    return app.inject({
      method: "POST",
      url: "/api/v1/imports",
      headers: {
        cookie: auth.cookie,
        "content-type": body.contentType,
        "x-csrf-token": auth.csrf,
      },
      payload: body.payload,
    });
  }

  const reviewedDraft = {
    draftKey: "0003446123",
    customerCode: "WALLIS",
    poNumber: "0003446123",
    customerStyle: "BYY15526",
    descriptionOriginal: "Longline Seam Cardigan navy",
    descriptionZh: "长款接缝开衫",
    colorOriginal: "navy",
    colorZh: "藏青色",
    destinationCountry: "GB",
    freightMethodOriginal: "Sea",
    freightMethodZh: "海运",
    currency: "USD",
    unitPrice: 11,
    orderedQuantity: 251,
    orderDate: "2026-03-19",
    exFactoryDate: "2026-06-15",
    extraData: {},
  };

  async function markReadyForReview(sourceFileId: string) {
    await connection.db
      .update(schema.sourceFiles)
      .set({
        metadata: {
          drafts: [{ draftKey: reviewedDraft.draftKey, extraData: {} }],
          fields: [],
          issues: [],
        },
        parserKey: "arcadia-po-pdf",
        parserVersion: "1.0.0",
        state: "review",
        uploadedBy: userId,
      })
      .where(eq(schema.sourceFiles.id, sourceFileId));
  }

  async function accept(
    sourceFileId: string,
    draft: Record<string, unknown> = reviewedDraft,
  ) {
    return app.inject({
      method: "POST",
      url: `/api/v1/imports/${sourceFileId}/accept`,
      headers: {
        cookie: auth.cookie,
        "x-csrf-token": auth.csrf,
      },
      payload: {
        drafts: [draft],
        reason: "已对照原始 PO 核对",
      },
    });
  }

  it("queues a source file without requiring a customer selection", async () => {
    const response = await upload();

    expect(response.statusCode).toBe(202);
    expect(response.json()).toMatchObject({
      jobId: expect.any(String),
      sourceFile: {
        customerCode: null,
        customerId: null,
        customerName: null,
        originalName: "wallis.pdf",
        state: "queued",
      },
    });
    expect(response.json().sourceFile).not.toHaveProperty("storageKey");
    expect(response.json().sourceFile).not.toHaveProperty("storedName");

    const persistedJobs = await connection.db.select().from(schema.jobs);
    expect(persistedJobs).toMatchObject([
      { state: "queued", type: "parse_source_file" },
    ]);
    const [audit] = await connection.db
      .select({ action: schema.auditEvents.action })
      .from(schema.auditEvents)
      .where(eq(schema.auditEvents.action, "source_file.queued"));
    expect(audit?.action).toBe("source_file.queued");
  });

  it("previews global batches, saves the chosen number, and rejects occupied or revised batch changes", async () => {
    const context = () =>
      app.inject({
        method: "POST",
        url: "/api/v1/imports/batch-number-context",
        headers: { cookie: auth.cookie, "x-csrf-token": auth.csrf },
        payload: {
          drafts: [
            { customerCode: "wallis", poNumber: reviewedDraft.poNumber },
          ],
        },
      });
    expect((await context()).json()).toEqual({
      nextBatchNumber: "K1",
      existingOrders: [],
    });
    const id = (await upload()).json().sourceFile.id as string;
    await markReadyForReview(id);
    const accepted = await accept(id, { ...reviewedDraft, batchNumber: "k40" });
    expect(accepted.statusCode).toBe(200);
    expect(accepted.json().activationFailures).toEqual([]);
    const [po] = await connection.db.select().from(schema.purchaseOrders);
    expect(po).toMatchObject({ batchNumber: "K40", currentVersion: 1 });
    const [setup] = await connection.db
      .select()
      .from(schema.statusValues)
      .where(eq(schema.statusValues.fieldKey, "factory_number"));
    expect(setup?.value).toBe("K40");
    expect((await context()).json()).toEqual({
      nextBatchNumber: "K41",
      existingOrders: [
        {
          customerCode: "WALLIS",
          poNumber: reviewedDraft.poNumber,
          batchNumber: "K40",
        },
      ],
    });
    const revisionId = (
      await upload({ content: Buffer.from("%PDF-1.7\nrevision batch fixture") })
    ).json().sourceFile.id as string;
    await markReadyForReview(revisionId);
    const conflict = await accept(revisionId, {
      ...reviewedDraft,
      poNumber: "NEW-PO",
      batchNumber: "K40",
    });
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json().detail).toContain("K40");
    expect(
      (await accept(revisionId, { ...reviewedDraft, batchNumber: "K41" }))
        .statusCode,
    ).toBe(409);
    expect(
      (
        await accept(revisionId, {
          ...reviewedDraft,
          batchNumber: "K40",
          orderedQuantity: 200,
        })
      ).statusCode,
    ).toBe(200);
    expect(
      await connection.db.select().from(schema.purchaseOrders),
    ).toMatchObject([
      { batchNumber: "K40", currentVersion: 2, orderedQuantity: 200 },
    ]);
  });

  it("rolls back the entire file on batch conflicts and serializes competing imports", async () => {
    const createReview = async (suffix: string, keys: string[]) => {
      const id = (
        await upload({ content: Buffer.from(`%PDF-1.7\n${suffix}`) })
      ).json().sourceFile.id as string;
      await markReadyForReview(id);
      await connection.db
        .update(schema.sourceFiles)
        .set({
          metadata: {
            drafts: keys.map((draftKey) => ({ draftKey })),
            fields: [],
            issues: [],
          },
        })
        .where(eq(schema.sourceFiles.id, id));
      return id;
    };
    const first = await createReview("first", [reviewedDraft.draftKey]);
    const second = await createReview("second", [reviewedDraft.draftKey]);
    const results = await Promise.all([
      accept(first, {
        ...reviewedDraft,
        poNumber: "RACE-A",
        batchNumber: "K50",
      }),
      accept(second, {
        ...reviewedDraft,
        poNumber: "RACE-B",
        batchNumber: "K50",
      }),
    ]);
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    const multi = await createReview("multi", ["a", "b"]);
    const submit = (batches: string[]) =>
      app.inject({
        method: "POST",
        url: `/api/v1/imports/${multi}/accept`,
        headers: { cookie: auth.cookie, "x-csrf-token": auth.csrf },
        payload: {
          reason: "核对批号",
          drafts: ["a", "b"].map((draftKey, index) => ({
            ...reviewedDraft,
            draftKey,
            poNumber: `MULTI-${draftKey}`,
            batchNumber: batches[index],
          })),
        },
      });
    expect((await submit(["K51", "K50"])).statusCode).toBe(409);
    expect((await submit(["K51", "K51"])).statusCode).toBe(409);
    expect(
      await connection.db.select().from(schema.purchaseOrders),
    ).toHaveLength(1);
    const [pending] = await connection.db
      .select()
      .from(schema.sourceFiles)
      .where(eq(schema.sourceFiles.id, multi));
    expect(pending?.state).toBe("review");
    expect((await submit(["K51", "K52"])).statusCode).toBe(200);
    expect(
      await connection.db.select().from(schema.purchaseOrders),
    ).toHaveLength(3);
  });

  it("rejects identical content even when the filename changes", async () => {
    expect((await upload()).statusCode).toBe(202);
    const duplicate = await upload({ filename: "renamed.pdf" });

    expect(duplicate.statusCode).toBe(409);
    expect(duplicate.json().code).toBe("DUPLICATE_FILE");
    expect(await connection.db.select().from(schema.sourceFiles)).toHaveLength(
      1,
    );
    expect(await connection.db.select().from(schema.jobs)).toHaveLength(1);
  });

  it("rejects content whose signature does not match the file type", async () => {
    const response = await upload({ content: Buffer.from("not a pdf") });

    expect(response.statusCode).toBe(415);
    expect(response.json().code).toBe("UNSUPPORTED_FILE_TYPE");
    expect(await connection.db.select().from(schema.sourceFiles)).toHaveLength(
      0,
    );
  });

  it("lists imports with explicit customer isolation", async () => {
    const uploaded = await upload({ customerId: wallisId });
    const sourceFileId = uploaded.json().sourceFile.id as string;
    const list = await app.inject({
      method: "GET",
      url: `/api/v1/imports?customerId=${wallisId}&state=queued`,
      headers: { cookie: auth.cookie },
    });
    expect(list.statusCode).toBe(200);
    expect(list.json()).toMatchObject({
      items: [{ id: sourceFileId, customerCode: "WALLIS", state: "queued" }],
      nextCursor: null,
    });

    const detail = await app.inject({
      method: "GET",
      url: `/api/v1/imports/${sourceFileId}`,
      headers: { cookie: auth.cookie },
    });
    expect(detail.statusCode).toBe(200);
    expect(detail.json()).toMatchObject({
      id: sourceFileId,
      customerId: wallisId,
    });
  });

  it("accepts a reviewed import and activates its production workflow", async () => {
    const uploaded = await upload();
    const sourceFileId = uploaded.json().sourceFile.id as string;
    await markReadyForReview(sourceFileId);

    const response = await accept(sourceFileId);

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      activatedPurchaseOrderIds: [expect.any(String)],
      activationFailures: [],
      purchaseOrderIds: [expect.any(String)],
      sourceFile: { id: sourceFileId, state: "accepted" },
    });
    const [purchaseOrder] = await connection.db
      .select()
      .from(schema.purchaseOrders);
    expect(purchaseOrder).toMatchObject({
      batchNumber: "K1",
      currentVersion: 1,
      customerId: wallisId,
      orderedQuantity: 251,
      poNumber: "0003446123",
      state: "active",
    });
    const [version] = await connection.db
      .select()
      .from(schema.purchaseOrderVersions);
    expect(version).toMatchObject({
      sourceFileId,
      version: 1,
    });
    expect(
      await connection.db.select().from(schema.purchaseOrderStageTasks),
    ).toHaveLength(13);
  });

  it("imports source-only values without requiring Chinese fields", async () => {
    const uploaded = await upload({
      content: Buffer.from("%PDF-1.7\nsource-only PO fixture"),
      filename: "source-only.pdf",
    });
    const sourceFileId = uploaded.json().sourceFile.id as string;
    await markReadyForReview(sourceFileId);

    const response = await accept(sourceFileId, {
      ...reviewedDraft,
      colorZh: null,
      descriptionZh: null,
      orderDate: null,
      exFactoryDate: null,
    });

    expect(response.statusCode).toBe(200);
    const [purchaseOrder] = await connection.db
      .select()
      .from(schema.purchaseOrders);
    expect(purchaseOrder).toMatchObject({
      colorOriginal: "navy",
      colorZh: "",
      descriptionOriginal: "Longline Seam Cardigan navy",
      descriptionZh: "",
      orderDate: null,
      exFactoryDate: null,
      poNumber: "0003446123",
      state: "active",
    });
  });

  it("imports a changed source file as a new version of the same PO", async () => {
    const firstUpload = await upload();
    const firstSourceId = firstUpload.json().sourceFile.id as string;
    await markReadyForReview(firstSourceId);
    expect((await accept(firstSourceId)).statusCode).toBe(200);

    const revisionUpload = await upload({
      content: Buffer.from("%PDF-1.7\nchanged PO fixture"),
      filename: "wallis-v2.pdf",
    });
    const revisionSourceId = revisionUpload.json().sourceFile.id as string;
    await markReadyForReview(revisionSourceId);
    const revision = await accept(revisionSourceId, {
      ...reviewedDraft,
      orderedQuantity: 300,
    });

    expect(revision.statusCode).toBe(200);
    const [purchaseOrder] = await connection.db
      .select()
      .from(schema.purchaseOrders);
    expect(purchaseOrder).toMatchObject({
      batchNumber: "K1",
      currentVersion: 2,
      orderedQuantity: 300,
      rowVersion: 3,
    });
    const versions = await connection.db
      .select()
      .from(schema.purchaseOrderVersions);
    expect(versions).toHaveLength(2);
    expect(versions.map(({ sourceFileId }) => sourceFileId)).toEqual([
      firstSourceId,
      revisionSourceId,
    ]);
  });
});
