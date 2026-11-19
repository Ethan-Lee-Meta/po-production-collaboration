import { mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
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
import { and, eq } from "drizzle-orm";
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
  const pairs = (Array.isArray(setCookie) ? setCookie : [setCookie])
    .map((value) => value?.split(";", 1)[0])
    .filter((value): value is string => Boolean(value));
  const csrf = pairs
    .find((pair) => pair.startsWith("po_csrf="))
    ?.slice("po_csrf=".length);
  if (!csrf) throw new Error("Expected authentication cookies");
  return { cookie: pairs.join("; "), csrf };
}

function multipartBody(options: {
  content: Buffer;
  expectedVersion: number | string;
  fileFirst?: boolean;
  filename: string;
  includeVersionField?: boolean;
  mediaType: string;
}) {
  const boundary = `po-flow-image-${crypto.randomUUID()}`;
  const versionPart = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="expectedVersion"\r\n\r\n${options.expectedVersion}\r\n`,
  );
  const filePart = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${options.filename}"\r\nContent-Type: ${options.mediaType}\r\n\r\n`,
    ),
    options.content,
    Buffer.from("\r\n"),
  ]);
  const versionParts =
    options.includeVersionField === false ? [] : [versionPart];
  return {
    contentType: `multipart/form-data; boundary=${boundary}`,
    payload: Buffer.concat([
      ...(options.fileFirst
        ? [filePart, ...versionParts]
        : [...versionParts, filePart]),
      Buffer.from(`--${boundary}--\r\n`),
    ]),
  };
}

const png = (label: string) =>
  Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.from(label),
  ]);

describeWithDatabase("style image API", () => {
  let app: FastifyInstance;
  let connection: DatabaseConnection;
  let storageRoot: string;
  let adminAuth: { cookie: string; csrf: string };
  let operatorAuth: { cookie: string; csrf: string };
  let viewerAuth: { cookie: string; csrf: string };
  let taskId: string;
  let purchaseOrderId: string;
  let imageVersion: number;

  beforeAll(async () => {
    storageRoot = await mkdtemp(path.join(tmpdir(), "po-flow-style-api-"));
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
      uploadMaxBytes: 10 * 1_024 * 1_024,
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
    const styleImageRoot = path.join(storageRoot, "style-images");
    await rm(styleImageRoot, { recursive: true, force: true });
    await mkdir(styleImageRoot, { recursive: true });
    await connection.client.unsafe(
      'TRUNCATE TABLE "users", "roles", "customers", "workflow_templates" CASCADE',
    );
    await seedRoleMatrix(connection.db);
    await seedCustomers(connection.db);
    await seedWorkflowV3(connection.db);
    const passwordHash = await hashPassword("correct-password");
    const inserted = await connection.db
      .insert(schema.users)
      .values([
        { username: "admin", displayName: "管理员", passwordHash },
        { username: "operator", displayName: "前整人员", passwordHash },
        { username: "viewer", displayName: "只读", passwordHash },
      ])
      .returning({ id: schema.users.id, username: schema.users.username });
    for (const [username, roleKey] of [
      ["admin", "administrator"],
      ["operator", "front_finishing"],
      ["viewer", "viewer"],
    ] as const) {
      const user = inserted.find(
        (candidate) => candidate.username === username,
      );
      const role = ROLE_MATRIX.find((candidate) => candidate.key === roleKey);
      if (!user || !role) throw new Error("Expected style-image identities");
      await connection.db
        .insert(schema.userRoles)
        .values({ userId: user.id, roleId: role.id });
    }
    async function login(username: string, address: string) {
      const response = await app.inject({
        method: "POST",
        url: "/api/v1/auth/login",
        remoteAddress: address,
        payload: { username, password: "correct-password" },
      });
      expect(response.statusCode).toBe(200);
      return authCookies(response.headers["set-cookie"]);
    }
    adminAuth = await login("admin", "127.0.9.1");
    operatorAuth = await login("operator", "127.0.9.2");
    viewerAuth = await login("viewer", "127.0.9.3");

    const created = await app.inject({
      method: "POST",
      url: "/api/v1/purchase-orders",
      headers: {
        cookie: adminAuth.cookie,
        "x-csrf-token": adminAuth.csrf,
      },
      payload: {
        customerId: wallisId,
        poNumber: "PO-STYLE-IMAGE",
        customerStyle: "STYLE-IMAGE",
        descriptionZh: "款式图片测试",
        colorZh: "黑色",
        destinationCountry: "GB",
        freightMethodZh: "海运",
        orderedQuantity: 100,
        orderDate: "2026-08-01",
        exFactoryDate: "2026-09-01",
      },
    });
    expect(created.statusCode).toBe(201);
    const po = created.json() as { id: string; rowVersion: number };
    purchaseOrderId = po.id;
    const activated = await app.inject({
      method: "POST",
      url: `/api/v1/purchase-orders/${po.id}/workflow/activate`,
      headers: {
        cookie: adminAuth.cookie,
        "x-csrf-token": adminAuth.csrf,
      },
      payload: { expectedRowVersion: po.rowVersion },
    });
    expect(activated.statusCode).toBe(201);
    const [task] = await connection.db
      .select({ id: schema.purchaseOrderStageTasks.id })
      .from(schema.purchaseOrderStageTasks)
      .where(
        and(
          eq(schema.purchaseOrderStageTasks.purchaseOrderId, purchaseOrderId),
          eq(schema.purchaseOrderStageTasks.stageKey, "po_setup"),
        ),
      );
    if (!task) throw new Error("Expected PO setup task");
    taskId = task.id;

    const [imageField] = await connection.db
      .select({
        fieldKey: schema.statusValues.fieldKey,
        version: schema.statusValues.version,
      })
      .from(schema.statusValues)
      .where(
        and(
          eq(schema.statusValues.purchaseOrderId, purchaseOrderId),
          eq(schema.statusValues.fieldKey, "image"),
        ),
      )
      .limit(1);
    if (!imageField) throw new Error("Expected V3 image field");
    expect(imageField.fieldKey).toBe("image");
    imageVersion = imageField.version;
  });

  afterAll(async () => {
    await app.close();
    await connection.close();
    await rm(storageRoot, { recursive: true, force: true });
  });

  async function storedImageCount() {
    const entries = await readdir(path.join(storageRoot, "style-images"), {
      recursive: true,
    });
    return entries.filter((entry) => /\.(?:jpg|png|webp)$/.test(entry)).length;
  }

  async function upload(
    auth: { cookie: string; csrf: string },
    expectedVersion: number | string,
    content = png("first"),
    mediaType = "image/png",
    filename = "style.png",
    fileFirst = false,
    queryVersion?: number | string,
    includeVersionField = true,
  ) {
    const body = multipartBody({
      content,
      expectedVersion,
      fileFirst,
      filename,
      includeVersionField,
      mediaType,
    });
    const query =
      queryVersion === undefined
        ? ""
        : `?expectedVersion=${encodeURIComponent(String(queryVersion))}`;
    return app.inject({
      method: "POST",
      url: `/api/v1/workflow-tasks/${taskId}/style-image${query}`,
      headers: {
        cookie: auth.cookie,
        "content-type": body.contentType,
        "x-csrf-token": auth.csrf,
      },
      payload: body.payload,
    });
  }

  it("uploads, replaces, audits, lists, and streams immutable image versions", async () => {
    const first = await upload(adminAuth, imageVersion);
    expect(first.statusCode).toBe(201);
    expect(first.json()).toMatchObject({
      previousImageId: null,
      field: {
        fieldKey: "image",
        version: imageVersion + 1,
        state: "complete",
      },
      image: { source: "manual", mediaType: "image/png" },
    });
    const firstImageId = first.json().image.id as string;

    const second = await upload(adminAuth, imageVersion + 1, png("second"));
    expect(second.statusCode).toBe(201);
    expect(second.json().previousImageId).toBe(firstImageId);
    const secondImageId = second.json().image.id as string;

    const history = await app.inject({
      method: "GET",
      url: `/api/v1/purchase-orders/${purchaseOrderId}/style-images`,
      headers: { cookie: viewerAuth.cookie },
    });
    expect(history.statusCode).toBe(200);
    expect(history.json().currentImageId).toBe(secondImageId);
    expect(history.json().items).toHaveLength(2);

    const content = await app.inject({
      method: "GET",
      url: `/api/v1/style-images/${firstImageId}/content`,
      headers: { cookie: viewerAuth.cookie },
    });
    expect(content.statusCode).toBe(200);
    expect(content.headers["cache-control"]).toBe("private, no-store");
    expect(content.headers["content-type"]).toContain("image/png");
    expect(content.headers["x-content-type-options"]).toBe("nosniff");
    expect(content.rawPayload).toEqual(png("first"));

    const operatorHistory = await app.inject({
      method: "GET",
      url: `/api/v1/purchase-orders/${purchaseOrderId}/style-images`,
      headers: { cookie: operatorAuth.cookie },
    });
    expect(operatorHistory.statusCode).toBe(200);
    expect(operatorHistory.json().currentImageId).toBe(secondImageId);
    const operatorContent = await app.inject({
      method: "GET",
      url: `/api/v1/style-images/${firstImageId}/content`,
      headers: { cookie: operatorAuth.cookie },
    });
    expect(operatorContent.statusCode).toBe(200);
    expect(operatorContent.rawPayload).toEqual(png("first"));

    const audits = await connection.db
      .select()
      .from(schema.auditEvents)
      .where(eq(schema.auditEvents.entityType, "style_image"));
    expect(audits.map(({ action }) => action).sort()).toEqual([
      "purchase_order.style_image.replaced",
      "purchase_order.style_image.uploaded",
    ]);
  });

  it("deletes persisted style images and their files with an explicitly marked test PO", async () => {
    const uploaded = await upload(adminAuth, imageVersion);
    expect(uploaded.statusCode).toBe(201);
    expect(await storedImageCount()).toBe(1);

    await connection.db
      .update(schema.purchaseOrders)
      .set({ extraData: { isTest: true } })
      .where(eq(schema.purchaseOrders.id, purchaseOrderId));
    const [currentPurchaseOrder] = await connection.db
      .select({ rowVersion: schema.purchaseOrders.rowVersion })
      .from(schema.purchaseOrders)
      .where(eq(schema.purchaseOrders.id, purchaseOrderId));
    if (!currentPurchaseOrder) {
      throw new Error("Expected test purchase order");
    }

    const deleted = await app.inject({
      method: "DELETE",
      url: `/api/v1/purchase-orders/${purchaseOrderId}/test`,
      headers: {
        cookie: adminAuth.cookie,
        "x-csrf-token": adminAuth.csrf,
      },
      payload: {
        rowVersion: currentPurchaseOrder.rowVersion,
        confirmationPoNumber: "PO-STYLE-IMAGE",
        reason: "清理带款式图片的测试 PO",
      },
    });

    expect(deleted.statusCode).toBe(200);
    expect(deleted.json()).toMatchObject({
      deleted: true,
      deletedFileCount: 1,
      poNumber: "PO-STYLE-IMAGE",
    });
    expect(await storedImageCount()).toBe(0);
    const images = await connection.db
      .select()
      .from(schema.styleImages)
      .where(eq(schema.styleImages.purchaseOrderId, purchaseOrderId));
    expect(images).toHaveLength(0);
  });

  it("keeps a content-addressed image file referenced by an import candidate", async () => {
    const uploaded = await upload(adminAuth, imageVersion);
    expect(uploaded.statusCode).toBe(201);
    const [styleImage] = await connection.db
      .select({ storageKey: schema.styleImages.storageKey })
      .from(schema.styleImages)
      .where(eq(schema.styleImages.purchaseOrderId, purchaseOrderId));
    if (!styleImage) throw new Error("Expected uploaded style image");
    await connection.db.insert(schema.sourceFiles).values({
      customerId: wallisId,
      sha256: "f".repeat(64),
      originalName: "pending-import.xlsx",
      storedName: "pending-import.xlsx",
      storageKey: "source-files/pending-import.xlsx",
      mediaType:
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      sizeBytes: 1_024,
      state: "review",
      metadata: { styleImages: [{ storageKey: styleImage.storageKey }] },
    });
    await connection.db
      .update(schema.purchaseOrders)
      .set({ extraData: { isTest: true } })
      .where(eq(schema.purchaseOrders.id, purchaseOrderId));
    const [currentPurchaseOrder] = await connection.db
      .select({ rowVersion: schema.purchaseOrders.rowVersion })
      .from(schema.purchaseOrders)
      .where(eq(schema.purchaseOrders.id, purchaseOrderId));
    if (!currentPurchaseOrder) throw new Error("Expected test purchase order");

    const deleted = await app.inject({
      method: "DELETE",
      url: `/api/v1/purchase-orders/${purchaseOrderId}/test`,
      headers: {
        cookie: adminAuth.cookie,
        "x-csrf-token": adminAuth.csrf,
      },
      payload: {
        rowVersion: currentPurchaseOrder.rowVersion,
        confirmationPoNumber: "PO-STYLE-IMAGE",
        reason: "保留导入候选图片文件",
      },
    });

    expect(deleted.statusCode).toBe(200);
    expect(deleted.json()).toMatchObject({ deletedFileCount: 0 });
    expect(await storedImageCount()).toBe(1);
  });

  it("preflights query versions before reading miniapp upload files", async () => {
    expect(await storedImageCount()).toBe(0);
    const invalid = await upload(
      adminAuth,
      imageVersion,
      png("invalid-query"),
      "image/png",
      "style.png",
      true,
      "invalid",
      false,
    );
    expect(invalid.statusCode).toBe(400);
    expect(await storedImageCount()).toBe(0);

    const uploaded = await upload(
      adminAuth,
      imageVersion,
      png("miniapp-query"),
      "image/png",
      "style.png",
      true,
      imageVersion,
      false,
    );
    expect(uploaded.statusCode).toBe(201);
    expect(uploaded.json().image.source).toBe("manual");
    expect(await storedImageCount()).toBe(1);
  });

  it("rejects requests before storing unauthorized, stale, invalid, or misordered files", async () => {
    expect(await storedImageCount()).toBe(0);
    expect((await upload(viewerAuth, imageVersion)).statusCode).toBe(403);
    expect(await storedImageCount()).toBe(0);
    expect(
      (await upload(operatorAuth, imageVersion, png("unauthorized")))
        .statusCode,
    ).toBe(403);
    expect(await storedImageCount()).toBe(0);
    expect((await upload(adminAuth, "invalid")).statusCode).toBe(400);
    expect(await storedImageCount()).toBe(0);
    expect(
      (
        await upload(
          adminAuth,
          imageVersion,
          png("file-first"),
          "image/png",
          "style.png",
          true,
        )
      ).statusCode,
    ).toBe(400);
    expect(await storedImageCount()).toBe(0);

    const textUpdate = await app.inject({
      method: "PATCH",
      url: `/api/v1/workflow-tasks/${taskId}/fields/image`,
      headers: {
        cookie: adminAuth.cookie,
        "x-csrf-token": adminAuth.csrf,
      },
      payload: {
        kind: "value",
        expectedVersion: imageVersion,
        value: "not-a-file",
      },
    });
    expect(textUpdate.statusCode).toBe(400);
    expect(await storedImageCount()).toBe(0);

    expect((await upload(adminAuth, imageVersion)).statusCode).toBe(201);
    expect(await storedImageCount()).toBe(1);
    expect(
      (await upload(adminAuth, imageVersion, png("stale"))).statusCode,
    ).toBe(409);
    expect(await storedImageCount()).toBe(1);
    expect(
      (
        await upload(
          adminAuth,
          imageVersion + 1,
          Buffer.from("%PDF-1.7"),
          "image/png",
          "fake.png",
        )
      ).statusCode,
    ).toBe(415);
    expect(await storedImageCount()).toBe(1);
  });
});
