import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";

import {
  createDatabase,
  type DatabaseConnection,
  DocumentRepository,
  JobLeaseLostError,
  JobRepository,
  migrateDatabase,
  schema,
  seedCustomers,
  seedDocumentTemplates,
} from "@po-flow/database";
import {
  generateBusinessWorkbook,
  generateProgressWorkbook,
  parseCustomerCommentsWorkbook,
} from "@po-flow/document-engine";
import { LocalFileStorage } from "@po-flow/file-storage";
import { eq } from "drizzle-orm";
import ExcelJS from "exceljs";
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
  const pairs = (Array.isArray(setCookie) ? setCookie : [setCookie]).flatMap(
    (value) => value?.split(";", 1)[0] ?? [],
  );
  const csrf = pairs
    .find((pair) => pair.startsWith("po_csrf="))
    ?.slice("po_csrf=".length);
  if (!csrf) throw new Error("Expected authentication cookies");
  return { cookie: pairs.join("; "), csrf };
}

function multipartWorkbook(buffer: Buffer) {
  const boundary = `po-flow-${crypto.randomUUID()}`;
  return {
    contentType: `multipart/form-data; boundary=${boundary}`,
    payload: Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="customer-progress.xlsx"\r\nContent-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet\r\n\r\n`,
      ),
      buffer,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]),
  };
}

describeWithDatabase("document generation API", () => {
  let app: FastifyInstance;
  let auth: { cookie: string; csrf: string };
  let connection: DatabaseConnection;
  let storage: LocalFileStorage;
  let storageRoot: string;

  beforeAll(async () => {
    storageRoot = await mkdtemp(path.join(tmpdir(), "po-flow-documents-api-"));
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
      uploadMaxBytes: 25 * 1024 * 1024,
    };
    storage = new LocalFileStorage(storageRoot);
    await storage.initialize();
    app = await buildApp({
      config,
      databaseConnection: connection,
      fileStorage: storage,
    });
  });

  beforeEach(async () => {
    await connection.client.unsafe(
      'TRUNCATE TABLE "users", "roles", "customers", "audit_events", "jobs", "purchase_orders", "document_templates" CASCADE',
    );
    await seedRoleMatrix(connection.db);
    await seedCustomers(connection.db);
    await seedDocumentTemplates(connection.db);
    const [user] = await connection.db
      .insert(schema.users)
      .values({
        username: "admin",
        displayName: "管理员",
        passwordHash: await hashPassword("correct-password"),
      })
      .returning({ id: schema.users.id });
    const role = ROLE_MATRIX.find(({ key }) => key === "administrator");
    if (!user || !role) throw new Error("Administrator setup failed");
    await connection.db.insert(schema.userRoles).values({
      roleId: role.id,
      userId: user.id,
    });
    const login = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      remoteAddress: `127.0.4.${Math.floor(Math.random() * 200) + 1}`,
      payload: { password: "correct-password", username: "admin" },
    });
    auth = authCookies(login.headers["set-cookie"]);
  });

  afterAll(async () => {
    await app.close();
    await rm(storageRoot, { force: true, recursive: true });
  });

  async function createPurchaseOrder() {
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/purchase-orders",
      headers: { cookie: auth.cookie, "x-csrf-token": auth.csrf },
      payload: {
        customerId: wallisId,
        poNumber: "PO-100",
        customerStyle: "BYY15526",
        descriptionZh: "长款开衫",
        colorZh: "藏青色",
        destinationCountry: "GB",
        freightMethodZh: "海运",
        orderedQuantity: 251,
        orderDate: "2026-07-01",
        exFactoryDate: "2026-09-01",
      },
    });
    expect(response.statusCode).toBe(201);
    return response.json().id as string;
  }

  it("freezes PO data, generates XLSX, and downloads the completed file", async () => {
    const purchaseOrderId = await createPurchaseOrder();
    const queued = await app.inject({
      method: "POST",
      url: "/api/v1/documents",
      headers: { cookie: auth.cookie, "x-csrf-token": auth.csrf },
      payload: {
        filters: { customerId: wallisId },
        purchaseOrderIds: [purchaseOrderId],
        templateKey: "internal-progress-v1",
      },
    });
    expect(queued.statusCode).toBe(202);
    expect(queued.json()).toMatchObject({
      state: "queued",
      templateKey: "internal-progress-v1",
      validationResult: { purchaseOrderCount: 1 },
    });

    const repository = new DocumentRepository(connection.db);
    const batchId = queued.json().id as string;
    const generation = await repository.loadGeneration(batchId);
    const output = await generateProgressWorkbook({
      batchId,
      dataCutoffAt: generation.dataCutoffAt.toISOString(),
      purchaseOrders: generation.purchaseOrders,
      templateKey: "internal-progress-v1",
    });
    const stored = await storage.storeGeneratedFile({
      batchId,
      buffer: output.buffer,
      extension: ".xlsx",
    });
    await repository.markCompleted(batchId, {
      customerId: null,
      filename: output.filename,
      mediaType: output.mediaType,
      ...stored,
    });
    const completed = await repository.findById(batchId);
    if (!completed?.fileId) throw new Error("Expected generated file");

    const download = await app.inject({
      method: "GET",
      url: `/api/v1/documents/${batchId}/files/${completed.fileId}/download`,
      headers: { cookie: auth.cookie },
    });
    expect(download.statusCode).toBe(200);
    expect(download.headers["cache-control"]).toBe("private, no-store");
    expect(download.headers["content-type"]).toContain(
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    expect(download.rawPayload.subarray(0, 2).toString()).toBe("PK");
  });

  it("preflights and freezes original source files for ZIP generation", async () => {
    const purchaseOrderId = await createPurchaseOrder();
    const missing = await app.inject({
      method: "POST",
      url: "/api/v1/documents/preflight",
      headers: { cookie: auth.cookie },
      payload: {
        purchaseOrderIds: [purchaseOrderId],
        templateKey: "source-archive-v1",
      },
    });
    expect(missing.statusCode).toBe(200);
    expect(missing.json()).toMatchObject({
      issues: [{ code: "MISSING_SOURCE_FILE" }],
      ready: false,
    });

    const stored = await storage.storeSourceFile({
      declaredMediaType: "application/pdf",
      maxBytes: 1_024,
      originalName: "wallis-original.pdf",
      stream: Readable.from(Buffer.from("%PDF-1.7\nPO source")),
    });
    const [source] = await connection.db
      .insert(schema.sourceFiles)
      .values({
        customerId: wallisId,
        mediaType: stored.mediaType,
        originalName: stored.originalName,
        sha256: stored.sha256,
        sizeBytes: stored.sizeBytes,
        storageKey: stored.storageKey,
        storedName: stored.storedName,
      })
      .returning({ id: schema.sourceFiles.id });
    if (!source) throw new Error("Source file insert failed");
    await connection.db
      .update(schema.purchaseOrderVersions)
      .set({ sourceFileId: source.id })
      .where(eq(schema.purchaseOrderVersions.purchaseOrderId, purchaseOrderId));

    const ready = await app.inject({
      method: "POST",
      url: "/api/v1/documents/preflight",
      headers: { cookie: auth.cookie },
      payload: {
        purchaseOrderIds: [purchaseOrderId],
        templateKey: "source-archive-v1",
      },
    });
    expect(ready.json()).toEqual({ issues: [], ready: true });

    const queued = await app.inject({
      method: "POST",
      url: "/api/v1/documents",
      headers: { cookie: auth.cookie, "x-csrf-token": auth.csrf },
      payload: {
        filters: { customerId: wallisId },
        purchaseOrderIds: [purchaseOrderId],
        templateKey: "source-archive-v1",
      },
    });
    expect(queued.statusCode).toBe(202);
    const generation = await new DocumentRepository(
      connection.db,
    ).loadGeneration(queued.json().id);
    expect(generation.sourceFiles).toEqual([
      expect.objectContaining({
        originalName: "wallis-original.pdf",
        storageKey: stored.storageKey,
        mappings: [expect.objectContaining({ purchaseOrderId, version: 1 })],
      }),
    ]);
  });

  it("imports customer comments once using hidden workbook identities", async () => {
    const purchaseOrderId = await createPurchaseOrder();
    const queued = await app.inject({
      method: "POST",
      url: "/api/v1/documents",
      headers: { cookie: auth.cookie, "x-csrf-token": auth.csrf },
      payload: {
        filters: { customerId: wallisId },
        purchaseOrderIds: [purchaseOrderId],
        templateKey: "customer-progress-v1",
      },
    });
    expect(queued.statusCode).toBe(202);
    const batchId = queued.json().id as string;
    const repository = new DocumentRepository(connection.db);
    const generation = await repository.loadGeneration(batchId);
    const output = await generateProgressWorkbook({
      batchId,
      dataCutoffAt: generation.dataCutoffAt.toISOString(),
      purchaseOrders: generation.purchaseOrders,
      templateKey: "customer-progress-v1",
    });
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(Uint8Array.from(output.buffer).buffer);
    const sheet = workbook.getWorksheet("客户进度");
    if (!sheet) throw new Error("Expected customer progress worksheet");
    sheet.getCell("P2").value = "客户要求更新交期";
    const commentWorkbook = Buffer.from(await workbook.xlsx.writeBuffer());
    const body = multipartWorkbook(commentWorkbook);

    const first = await app.inject({
      method: "POST",
      url: "/api/v1/documents/comments/import",
      headers: {
        cookie: auth.cookie,
        "content-type": body.contentType,
        "x-csrf-token": auth.csrf,
      },
      payload: body.payload,
    });
    expect(first.statusCode).toBe(202);
    expect(first.json()).toMatchObject({
      duplicate: false,
      importedCount: null,
      state: "queued",
    });
    const commentImportId = first.json().id as string;
    expect(await connection.db.select().from(schema.comments)).toEqual([]);

    const record = await repository.findCommentImport(commentImportId);
    if (!record) throw new Error("Expected queued comment import");
    const queue = new JobRepository(connection.db);
    const firstClaimAt = new Date();
    const stale = await queue.claimNext({
      leaseSeconds: 5,
      now: firstClaimAt,
      types: ["import_customer_comments"],
      workerId: "stale-comment-worker",
    });
    const current = await queue.claimNext({
      leaseSeconds: 30,
      now: new Date(firstClaimAt.getTime() + 5_001),
      types: ["import_customer_comments"],
      workerId: "current-comment-worker",
    });
    if (!stale || !current) throw new Error("Expected comment-import claims");
    const staleFence = {
      executionToken: stale.executionToken,
      jobId: stale.id,
      workerId: "stale-comment-worker",
    };
    const currentFence = {
      executionToken: current.executionToken,
      jobId: current.id,
      workerId: "current-comment-worker",
    };
    await expect(
      repository.markCommentImportProcessing(commentImportId, staleFence),
    ).rejects.toBeInstanceOf(JobLeaseLostError);
    expect(await connection.db.select().from(schema.comments)).toEqual([]);
    await repository.markCommentImportProcessing(commentImportId, currentFence);
    await repository.importComments(
      {
        comments: await parseCustomerCommentsWorkbook(commentWorkbook),
        originalName: record.originalName,
        sha256: record.sha256,
        sizeBytes: record.sizeBytes,
        storageKey: record.storageKey,
      },
      {
        id: record.importedBy,
        requestId: `test-comment-import:${commentImportId}`,
        sourceClient: "worker",
      },
      commentImportId,
      currentFence,
    );

    const completed = await app.inject({
      method: "GET",
      url: `/api/v1/documents/comments/imports/${commentImportId}`,
      headers: { cookie: auth.cookie },
    });
    expect(completed.statusCode).toBe(200);
    expect(completed.json()).toMatchObject({
      id: commentImportId,
      importedCount: 1,
      state: "completed",
    });
    const repeated = await app.inject({
      method: "POST",
      url: "/api/v1/documents/comments/import",
      headers: {
        cookie: auth.cookie,
        "content-type": body.contentType,
        "x-csrf-token": auth.csrf,
      },
      payload: body.payload,
    });
    expect(repeated.statusCode).toBe(202);
    expect(repeated.json()).toMatchObject({
      duplicate: true,
      importedCount: 1,
      state: "completed",
    });
    const saved = await connection.db.select().from(schema.comments);
    expect(saved).toMatchObject([
      {
        content: "客户要求更新交期",
        purchaseOrderId,
        round: 1,
      },
    ]);
  });

  it("updates versioned PO document data and preflights invoices", async () => {
    const purchaseOrderId = await createPurchaseOrder();
    const initial = await app.inject({
      method: "GET",
      url: `/api/v1/purchase-orders/${purchaseOrderId}/document-data`,
      headers: { cookie: auth.cookie },
    });
    expect(initial.statusCode).toBe(200);
    expect(initial.json()).toMatchObject({
      purchaseOrderId,
      version: 0,
    });

    const missing = await app.inject({
      method: "POST",
      url: "/api/v1/documents/preflight",
      headers: { cookie: auth.cookie },
      payload: {
        purchaseOrderIds: [purchaseOrderId],
        templateKey: "commercial-invoice-v1",
      },
    });
    expect(missing.statusCode).toBe(200);
    expect(missing.json()).toMatchObject({ ready: false });

    const company = await app.inject({
      method: "POST",
      url: "/api/v1/trade-profiles",
      headers: { cookie: auth.cookie, "x-csrf-token": auth.csrf },
      payload: {
        active: true,
        customerId: null,
        data: {
          address: "Dongguan, China",
          countryCode: "CN",
          legalName: "Factory Ltd",
        },
        isDefault: false,
        kind: "company",
        reason: "建立我方主体",
      },
    });
    const customer = await app.inject({
      method: "POST",
      url: "/api/v1/trade-profiles",
      headers: { cookie: auth.cookie, "x-csrf-token": auth.csrf },
      payload: {
        active: true,
        customerId: wallisId,
        data: {
          address: "London, United Kingdom",
          countryCode: "GB",
          legalName: "Wallis Retail Ltd",
        },
        isDefault: true,
        kind: "customer",
        reason: "建立客户主体",
      },
    });
    expect(company.statusCode).toBe(201);
    expect(customer.statusCode).toBe(201);

    const updated = await app.inject({
      method: "PUT",
      url: `/api/v1/purchase-orders/${purchaseOrderId}/document-data`,
      headers: { cookie: auth.cookie, "x-csrf-token": auth.csrf },
      payload: {
        data: {
          companyProfileId: company.json().id,
          countryOfOrigin: "CN",
          currency: "GBP",
          customerProfileId: customer.json().id,
          hsCode: "61102000",
          incoterm: "FOB",
          unitPrice: "12.34",
        },
        expectedVersion: 0,
        reason: "补充发票资料",
      },
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json()).toMatchObject({
      data: { currency: "GBP", unitPrice: "12.34" },
      version: 1,
    });
    const ready = await app.inject({
      method: "POST",
      url: "/api/v1/documents/preflight",
      headers: { cookie: auth.cookie },
      payload: {
        purchaseOrderIds: [purchaseOrderId],
        templateKey: "commercial-invoice-v1",
      },
    });
    expect(ready.statusCode).toBe(200);
    expect(ready.json()).toEqual({ issues: [], ready: true });

    const queued = await app.inject({
      method: "POST",
      url: "/api/v1/documents",
      headers: { cookie: auth.cookie, "x-csrf-token": auth.csrf },
      payload: {
        filters: { customerId: wallisId },
        purchaseOrderIds: [purchaseOrderId],
        templateKey: "commercial-invoice-v1",
      },
    });
    expect(queued.statusCode).toBe(202);
    const repository = new DocumentRepository(connection.db);
    const generation = await repository.loadGeneration(queued.json().id);
    expect(generation.purchaseOrders[0]).toMatchObject({
      documentDataVersion: 1,
      tradeProfiles: expect.arrayContaining([
        expect.objectContaining({ kind: "company" }),
        expect.objectContaining({ kind: "customer" }),
      ]),
    });
    const workbook = await generateBusinessWorkbook({
      batchId: queued.json().id,
      dataCutoffAt: generation.dataCutoffAt.toISOString(),
      purchaseOrders: generation.purchaseOrders,
      templateKey: "commercial-invoice-v1",
    });
    expect(workbook.buffer.subarray(0, 2).toString()).toBe("PK");

    const stale = await app.inject({
      method: "PUT",
      url: `/api/v1/purchase-orders/${purchaseOrderId}/document-data`,
      headers: { cookie: auth.cookie, "x-csrf-token": auth.csrf },
      payload: {
        data: updated.json().data,
        expectedVersion: 0,
        reason: "使用过期版本更新",
      },
    });
    expect(stale.statusCode).toBe(409);
  });

  it("uses customer role defaults and freezes their versions when generation is queued", async () => {
    const purchaseOrderId = await createPurchaseOrder();
    const company = await app.inject({
      method: "POST",
      url: "/api/v1/trade-profiles",
      headers: { cookie: auth.cookie, "x-csrf-token": auth.csrf },
      payload: {
        active: true,
        customerId: null,
        data: {
          address: "Dongguan, China",
          countryCode: "CN",
          legalName: "Factory Ltd",
        },
        isDefault: false,
        kind: "company",
        reason: "建立我方主体",
      },
    });
    const billTo = await app.inject({
      method: "POST",
      url: `/api/v1/customers/${wallisId}/profiles`,
      headers: { cookie: auth.cookie, "x-csrf-token": auth.csrf },
      payload: {
        active: true,
        customerId: wallisId,
        data: {
          address: "Original London address",
          countryCode: "GB",
          legalName: "Original Wallis Billing Ltd",
          taxNumber: "GB-ORIGINAL",
        },
        isDefault: true,
        kind: "customer",
        reason: "建立默认账单主体",
      },
    });
    const notifyParty = await app.inject({
      method: "POST",
      url: `/api/v1/customers/${wallisId}/profiles`,
      headers: { cookie: auth.cookie, "x-csrf-token": auth.csrf },
      payload: {
        active: true,
        customerId: wallisId,
        data: {
          address: "Forwarder House, London",
          countryCode: "GB",
          legalName: "Original Forwarder Ltd",
        },
        isDefault: true,
        kind: "notify_party",
        reason: "建立默认通知方",
      },
    });
    expect(company.statusCode).toBe(201);
    expect(billTo.statusCode).toBe(201);
    expect(notifyParty.statusCode).toBe(201);

    const updated = await app.inject({
      method: "PUT",
      url: `/api/v1/purchase-orders/${purchaseOrderId}/document-data`,
      headers: { cookie: auth.cookie, "x-csrf-token": auth.csrf },
      payload: {
        data: {
          companyProfileId: company.json().id,
          countryOfOrigin: "CN",
          currency: "GBP",
          hsCode: "61102000",
          incoterm: "FOB",
          unitPrice: "12.34",
        },
        expectedVersion: 0,
        reason: "补充发票交易资料",
      },
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json().data).toMatchObject({
      customerProfileId: billTo.json().id,
      notifyPartyProfileId: notifyParty.json().id,
    });

    const selection = await app.inject({
      method: "POST",
      url: "/api/v1/documents/data/selection",
      headers: { cookie: auth.cookie },
      payload: { purchaseOrderIds: [purchaseOrderId] },
    });
    expect(selection.json().items[0].data).toMatchObject({
      customerProfileId: billTo.json().id,
      notifyPartyProfileId: notifyParty.json().id,
    });

    const queued = await app.inject({
      method: "POST",
      url: "/api/v1/documents",
      headers: { cookie: auth.cookie, "x-csrf-token": auth.csrf },
      payload: {
        filters: { customerId: wallisId },
        purchaseOrderIds: [purchaseOrderId],
        templateKey: "commercial-invoice-v1",
      },
    });
    expect(queued.statusCode).toBe(202);
    const repository = new DocumentRepository(connection.db);
    const frozenBeforeEdit = await repository.loadGeneration(queued.json().id);
    expect(frozenBeforeEdit.purchaseOrders[0]).toMatchObject({
      documentData: {
        customerProfileId: billTo.json().id,
        notifyPartyProfileId: notifyParty.json().id,
      },
      tradeProfiles: expect.arrayContaining([
        expect.objectContaining({
          data: expect.objectContaining({
            legalName: "Original Wallis Billing Ltd",
          }),
          id: billTo.json().id,
          kind: "customer",
          version: 1,
        }),
        expect.objectContaining({
          data: expect.objectContaining({
            legalName: "Original Forwarder Ltd",
          }),
          id: notifyParty.json().id,
          kind: "notify_party",
          version: 1,
        }),
      ]),
    });

    const edited = await app.inject({
      method: "PUT",
      url: `/api/v1/customers/${wallisId}/profiles/${billTo.json().id}`,
      headers: { cookie: auth.cookie, "x-csrf-token": auth.csrf },
      payload: {
        active: true,
        data: {
          ...billTo.json().data,
          legalName: "Edited After Queue Ltd",
        },
        expectedVersion: 1,
        isDefault: true,
        reason: "排队后更新正式资料",
      },
    });
    expect(edited.statusCode).toBe(200);
    const frozenAfterEdit = await repository.loadGeneration(queued.json().id);
    expect(
      frozenAfterEdit.purchaseOrders[0]?.tradeProfiles?.find(
        ({ id }) => id === billTo.json().id,
      ),
    ).toMatchObject({
      data: { legalName: "Original Wallis Billing Ltd" },
      version: 1,
    });
  });

  it("requires CSRF for document data writes and applies bulk defaults", async () => {
    const purchaseOrderId = await createPurchaseOrder();
    const selection = await app.inject({
      method: "POST",
      url: "/api/v1/documents/data/selection",
      headers: { cookie: auth.cookie },
      payload: { purchaseOrderIds: [purchaseOrderId] },
    });
    expect(selection.statusCode).toBe(200);
    expect(selection.json()).toMatchObject({
      items: [{ purchaseOrderId, version: 0 }],
    });
    const rejected = await app.inject({
      method: "POST",
      url: "/api/v1/documents/data/bulk",
      headers: { cookie: auth.cookie },
      payload: {
        defaults: { countryOfOrigin: "CN", currency: "GBP" },
        purchaseOrderIds: [purchaseOrderId],
        reason: "批量补充资料",
      },
    });
    expect(rejected.statusCode).toBe(403);

    const applied = await app.inject({
      method: "POST",
      url: "/api/v1/documents/data/bulk",
      headers: { cookie: auth.cookie, "x-csrf-token": auth.csrf },
      payload: {
        defaults: { countryOfOrigin: "CN", currency: "GBP" },
        purchaseOrderIds: [purchaseOrderId],
        reason: "批量补充资料",
      },
    });
    expect(applied.statusCode).toBe(200);
    expect(applied.json().items).toMatchObject([
      { data: { countryOfOrigin: "CN", currency: "GBP" }, version: 1 },
    ]);
  });

  it("creates trade profiles with customer scope validation", async () => {
    const invalid = await app.inject({
      method: "POST",
      url: "/api/v1/trade-profiles",
      headers: { cookie: auth.cookie, "x-csrf-token": auth.csrf },
      payload: {
        active: true,
        customerId: wallisId,
        data: {
          address: "Dongguan, China",
          countryCode: "CN",
          legalName: "Factory Ltd",
        },
        isDefault: false,
        kind: "company",
        reason: "验证客户范围",
      },
    });
    expect(invalid.statusCode).toBe(400);

    const created = await app.inject({
      method: "POST",
      url: "/api/v1/trade-profiles",
      headers: { cookie: auth.cookie, "x-csrf-token": auth.csrf },
      payload: {
        active: true,
        customerId: null,
        data: {
          address: "Dongguan, China",
          countryCode: "CN",
          legalName: "Factory Ltd",
        },
        isDefault: false,
        kind: "company",
        reason: "建立我方主体",
      },
    });
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({ kind: "company", version: 1 });
  });
});
