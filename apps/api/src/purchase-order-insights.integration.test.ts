import {
  createDatabase,
  migrateDatabase,
  schema,
  seedCustomers,
  seedDocumentTemplates,
  type DatabaseConnection,
} from "@po-flow/database";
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
const internalProgressTemplateId = "40000000-0000-4000-8000-000000000001";

const config: AppConfig = {
  nodeEnv: "test",
  logLevel: "silent",
  host: "127.0.0.1",
  port: 8080,
  databaseUrl: testDatabaseUrl ?? "postgresql://unused",
  storageRoot: ".data/test-storage",
  publicOrigin: "http://127.0.0.1:4173",
  sessionCookieSecure: false,
  sessionTtlHours: 8,
  rolePreviewEnabled: false,
  uploadMaxBytes: 25 * 1_024 * 1_024,
};

function authCookies(setCookie: string | string[] | undefined) {
  const pairs: string[] = [];
  for (const value of Array.isArray(setCookie) ? setCookie : [setCookie]) {
    const pair = value?.split(";", 1)[0];
    if (pair) pairs.push(pair);
  }
  const csrf = pairs
    .find((pair) => pair.startsWith("po_csrf="))
    ?.slice("po_csrf=".length);
  if (!csrf) throw new Error("Expected authentication cookies");
  return { cookie: pairs.join("; "), csrf };
}

describeWithDatabase("purchase order insights API", () => {
  let connection: DatabaseConnection;
  let app: FastifyInstance;
  let auth: { cookie: string; csrf: string };
  let adminUserId: string;

  beforeAll(async () => {
    connection = createDatabase(testDatabaseUrl as string, 4);
    await migrateDatabase(connection.db);
    app = await buildApp({ config, databaseConnection: connection });
  });

  beforeEach(async () => {
    await connection.client.unsafe(
      'TRUNCATE TABLE "users", "roles", "customers", "audit_events" CASCADE',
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
    const adminRole = ROLE_MATRIX.find(({ key }) => key === "administrator");
    if (!user || !adminRole) throw new Error("Test administrator setup failed");
    adminUserId = user.id;
    await connection.db.insert(schema.userRoles).values({
      roleId: adminRole.id,
      userId: user.id,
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
  });

  it("returns versions and history while enforcing related-file permissions", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/purchase-orders",
      headers: { cookie: auth.cookie, "x-csrf-token": auth.csrf },
      payload: {
        customerId: wallisId,
        poNumber: "PO-INSIGHTS-1",
        customerStyle: "STYLE-INSIGHTS",
        descriptionOriginal: "Insight Cardigan",
        descriptionZh: "历史测试开衫",
        colorOriginal: "Black",
        colorZh: "黑色",
        destinationCountry: "GB",
        freightMethodOriginal: "SEA",
        freightMethodZh: "海运",
        orderedQuantity: 800,
        orderDate: "2026-08-01",
        exFactoryDate: "2026-09-01",
      },
    });
    expect(created.statusCode).toBe(201);
    const purchaseOrderId = created.json().id as string;

    const changed = await app.inject({
      method: "PATCH",
      url: `/api/v1/purchase-orders/${purchaseOrderId}/shipping-date`,
      headers: { cookie: auth.cookie, "x-csrf-token": auth.csrf },
      payload: {
        rowVersion: 1,
        reason: "客户确认改到九月中旬",
        exFactoryDate: "2026-09-15",
      },
    });
    expect(changed.statusCode).toBe(200);

    const [sourceFile] = await connection.db
      .insert(schema.sourceFiles)
      .values({
        customerId: wallisId,
        purchaseOrderId,
        sha256: "a".repeat(64),
        originalName: "wallis-original-po.pdf",
        storedName: "wallis-original-po.pdf",
        storageKey: "tests/insights/wallis-original-po.pdf",
        mediaType: "application/pdf",
        sizeBytes: 4096,
        uploadedBy: adminUserId,
      })
      .returning({ id: schema.sourceFiles.id });
    if (!sourceFile) throw new Error("Expected source file");
    await connection.db
      .update(schema.purchaseOrderVersions)
      .set({ sourceFileId: sourceFile.id })
      .where(
        and(
          eq(schema.purchaseOrderVersions.purchaseOrderId, purchaseOrderId),
          eq(schema.purchaseOrderVersions.version, 1),
        ),
      );

    const [batch] = await connection.db
      .insert(schema.generationBatches)
      .values({
        templateId: internalProgressTemplateId,
        customerId: wallisId,
        customerScope: [wallisId],
        filterSnapshot: { source: "purchase-order-insights-test" },
        validationResult: { ok: true },
        dataCutoffAt: new Date(),
        state: "completed",
        requestedBy: adminUserId,
        completedAt: new Date(),
      })
      .returning({ id: schema.generationBatches.id });
    if (!batch) throw new Error("Expected generation batch");

    await connection.db.insert(schema.generationPurchaseOrders).values({
      generationBatchId: batch.id,
      purchaseOrderId,
      purchaseOrderVersion: 2,
    });
    await connection.db.insert(schema.generatedFiles).values({
      generationBatchId: batch.id,
      customerId: wallisId,
      filename: "PO-INSIGHTS-1-progress.xlsx",
      storageKey: "tests/insights/PO-INSIGHTS-1-progress.xlsx",
      mediaType:
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      sha256: "b".repeat(64),
      sizeBytes: 8192,
    });

    const response = await app.inject({
      method: "GET",
      url: `/api/v1/purchase-orders/${purchaseOrderId}/insights`,
      headers: { cookie: auth.cookie },
    });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body).toMatchObject({
      currentVersion: 2,
      purchaseOrderId,
      relatedFiles: {
        generatedFilesVisible: true,
        sourceFilesVisible: true,
      },
    });
    expect(body.versions).toHaveLength(2);
    expect(body.versions[0]).toMatchObject({
      version: 2,
      changeReason: "客户确认改到九月中旬",
      createdByName: "管理员",
    });
    expect(body.versions[0].changedFields).toContain("exFactoryDate");
    expect(body.versions[1]).toMatchObject({
      version: 1,
      sourceFileId: sourceFile.id,
      sourceFileName: "wallis-original-po.pdf",
    });
    expect(
      body.history.map(({ action }: { action: string }) => action),
    ).toEqual(
      expect.arrayContaining([
        "purchase_order.created",
        "purchase_order.version_created",
      ]),
    );
    expect(body.relatedFiles.sourceFiles).toEqual([
      expect.objectContaining({
        originalName: "wallis-original-po.pdf",
        uploadedByName: "管理员",
      }),
    ]);
    expect(body.relatedFiles.generatedFiles).toEqual([
      expect.objectContaining({
        batchId: batch.id,
        filename: "PO-INSIGHTS-1-progress.xlsx",
        purchaseOrderVersion: 2,
        templateKey: "internal-progress-v1",
        templateTitle: "内部完整进度",
      }),
    ]);

    const [viewer] = await connection.db
      .insert(schema.users)
      .values({
        username: "viewer",
        displayName: "只读用户",
        passwordHash: await hashPassword("viewer-password"),
      })
      .returning({ id: schema.users.id });
    const viewerRole = ROLE_MATRIX.find(({ key }) => key === "viewer");
    if (!viewer || !viewerRole) throw new Error("Test viewer setup failed");
    await connection.db.insert(schema.userRoles).values({
      roleId: viewerRole.id,
      userId: viewer.id,
    });
    const viewerLogin = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      remoteAddress: "127.0.4.1",
      payload: { username: "viewer", password: "viewer-password" },
    });
    const viewerAuth = authCookies(viewerLogin.headers["set-cookie"]);
    const viewerResponse = await app.inject({
      method: "GET",
      url: `/api/v1/purchase-orders/${purchaseOrderId}/insights`,
      headers: { cookie: viewerAuth.cookie },
    });
    expect(viewerResponse.statusCode).toBe(200);
    const viewerBody = viewerResponse.json();
    expect(viewerBody.versions).toHaveLength(2);
    expect(viewerBody.versions[1]).toMatchObject({
      version: 1,
      sourceFileId: null,
      sourceFileName: null,
    });
    expect(viewerBody.history.length).toBeGreaterThanOrEqual(2);
    expect(viewerBody.relatedFiles).toMatchObject({
      generatedFiles: [],
      generatedFilesVisible: false,
      sourceFiles: [],
      sourceFilesVisible: false,
    });
  });
});
