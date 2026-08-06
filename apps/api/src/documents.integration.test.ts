import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";

import {
  createDatabase,
  type DatabaseConnection,
  DocumentRepository,
  migrateDatabase,
  schema,
  seedCustomers,
  seedDocumentTemplates,
  seedWorkflowV3,
} from "@po-flow/database";
import {
  generateBusinessWorkbook,
  generateProgressWorkbook,
} from "@po-flow/document-engine";
import { LocalFileStorage } from "@po-flow/file-storage";
import ExcelJS from "exceljs";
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
      'TRUNCATE TABLE "users", "roles", "customers", "audit_events", "jobs", "purchase_orders", "document_templates", "workflow_templates" CASCADE',
    );
    await seedRoleMatrix(connection.db);
    await seedCustomers(connection.db);
    await seedDocumentTemplates(connection.db);
    await seedWorkflowV3(connection.db);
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

  async function createAndActivateProgressPurchaseOrder(
    poNumber: string,
    exFactoryDate: string,
  ) {
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/purchase-orders",
      headers: { cookie: auth.cookie, "x-csrf-token": auth.csrf },
      payload: {
        customerId: wallisId,
        poNumber,
        customerStyle: `STYLE-${poNumber}`,
        descriptionZh: "筛选导出测试款",
        colorZh: "黑色",
        destinationCountry: "GB",
        freightMethodZh: "海运",
        orderedQuantity: 100,
        orderDate: "2026-07-01",
        exFactoryDate,
      },
    });
    expect(created.statusCode).toBe(201);
    const purchaseOrder = created.json();
    const activated = await app.inject({
      method: "POST",
      url: `/api/v1/purchase-orders/${purchaseOrder.id}/workflow/activate`,
      headers: { cookie: auth.cookie, "x-csrf-token": auth.csrf },
      payload: { expectedRowVersion: purchaseOrder.rowVersion },
    });
    expect(activated.statusCode).toBe(201);
    return purchaseOrder.id as string;
  }

  it("resolves every filtered progress PO before creating a generation batch", async () => {
    const firstId = await createAndActivateProgressPurchaseOrder(
      "FILTER-EXPORT-1",
      "2026-09-01",
    );
    const secondId = await createAndActivateProgressPurchaseOrder(
      "FILTER-EXPORT-2",
      "2026-09-02",
    );
    await createAndActivateProgressPurchaseOrder(
      "OTHER-EXPORT-1",
      "2026-09-03",
    );

    const queued = await app.inject({
      method: "POST",
      url: "/api/v1/documents/from-progress-filter",
      headers: { cookie: auth.cookie, "x-csrf-token": auth.csrf },
      payload: {
        templateKey: "internal-progress-v1",
        scope: "all",
        filters: { bucket: "all", keyword: "FILTER-EXPORT" },
      },
    });
    expect(queued.statusCode).toBe(202);
    expect(queued.json()).toMatchObject({
      state: "queued",
      templateKey: "internal-progress-v1",
      validationResult: { purchaseOrderCount: 2 },
      filters: {
        keyword: "FILTER-EXPORT",
        resolvedPurchaseOrderCount: 2,
        selectionMode: "all-filtered",
        source: "progress-page",
      },
    });

    const repository = new DocumentRepository(connection.db);
    const generation = await repository.loadGeneration(
      queued.json().id as string,
    );
    expect(generation.purchaseOrders.map(({ id }) => id).sort()).toEqual(
      [firstId, secondId].sort(),
    );

    const empty = await app.inject({
      method: "POST",
      url: "/api/v1/documents/from-progress-filter",
      headers: { cookie: auth.cookie, "x-csrf-token": auth.csrf },
      payload: {
        templateKey: "internal-progress-v1",
        scope: "all",
        filters: { bucket: "all", keyword: "NO-SUCH-PO" },
      },
    });
    expect(empty.statusCode).toBe(400);
  });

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
    expect(download.headers["content-type"]).toContain(
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    expect(download.rawPayload.subarray(0, 2).toString()).toBe("PK");
  });

  it("paginates generation history while preserving the total", async () => {
    const purchaseOrderId = await createPurchaseOrder();
    for (let index = 0; index < 3; index += 1) {
      const queued = await app.inject({
        method: "POST",
        url: "/api/v1/documents",
        headers: { cookie: auth.cookie, "x-csrf-token": auth.csrf },
        payload: {
          filters: { sequence: index },
          purchaseOrderIds: [purchaseOrderId],
          templateKey: "internal-progress-v1",
        },
      });
      expect(queued.statusCode).toBe(202);
    }

    const first = await app.inject({
      method: "GET",
      url: "/api/v1/documents?limit=2",
      headers: { cookie: auth.cookie },
    });
    expect(first.statusCode).toBe(200);
    const firstBody = first.json();
    expect(firstBody.items).toHaveLength(2);
    expect(firstBody.totalCount).toBe(3);
    expect(firstBody.nextCursor).toEqual(expect.any(String));

    const second = await app.inject({
      method: "GET",
      url: `/api/v1/documents?limit=2&cursor=${encodeURIComponent(firstBody.nextCursor)}`,
      headers: { cookie: auth.cookie },
    });
    expect(second.statusCode).toBe(200);
    const secondBody = second.json();
    expect(secondBody.items).toHaveLength(1);
    expect(secondBody.totalCount).toBe(3);
    expect(secondBody.nextCursor).toBeNull();
    expect(firstBody.items.map(({ id }: { id: string }) => id)).not.toContain(
      secondBody.items[0].id,
    );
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
    sheet.getCell("O2").value = "客户要求更新交期";
    const body = multipartWorkbook(
      Buffer.from(await workbook.xlsx.writeBuffer()),
    );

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
    expect(first.statusCode).toBe(200);
    expect(first.json()).toMatchObject({ duplicate: false, importedCount: 1 });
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
    expect(repeated.statusCode).toBe(200);
    expect(repeated.json()).toMatchObject({
      duplicate: true,
      importedCount: 1,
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
        customerId: null,
        data: {
          address: "Dongguan, China",
          countryCode: "CN",
          legalName: "Factory Ltd",
        },
        kind: "company",
      },
    });
    const customer = await app.inject({
      method: "POST",
      url: "/api/v1/trade-profiles",
      headers: { cookie: auth.cookie, "x-csrf-token": auth.csrf },
      payload: {
        customerId: wallisId,
        data: {
          address: "London, United Kingdom",
          countryCode: "GB",
          legalName: "Wallis Retail Ltd",
        },
        kind: "customer",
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
        customerId: wallisId,
        data: {
          address: "Dongguan, China",
          countryCode: "CN",
          legalName: "Factory Ltd",
        },
        kind: "company",
      },
    });
    expect(invalid.statusCode).toBe(400);

    const created = await app.inject({
      method: "POST",
      url: "/api/v1/trade-profiles",
      headers: { cookie: auth.cookie, "x-csrf-token": auth.csrf },
      payload: {
        customerId: null,
        data: {
          address: "Dongguan, China",
          countryCode: "CN",
          legalName: "Factory Ltd",
        },
        kind: "company",
      },
    });
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({ kind: "company", version: 1 });
  });
});
