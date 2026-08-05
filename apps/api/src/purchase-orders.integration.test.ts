import {
  createDatabase,
  migrateDatabase,
  schema,
  seedCustomers,
  type DatabaseConnection,
} from "@po-flow/database";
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

const poInput = {
  customerId: wallisId,
  poNumber: "PO-100",
  customerStyle: "BYY15526",
  descriptionOriginal: "Longline Seam Cardigan",
  descriptionZh: "长款缝线开衫",
  colorOriginal: "Black",
  colorZh: "黑色",
  destinationCountry: "GB",
  freightMethodOriginal: "SEA",
  freightMethodZh: "海运",
  currency: "GBP",
  unitPrice: 12.5,
  orderedQuantity: 1_000,
  orderDate: "2026-08-01",
  exFactoryDate: "2026-09-01",
};

describeWithDatabase("customer and PO API", () => {
  let connection: DatabaseConnection;
  let app: FastifyInstance;
  let auth: { cookie: string; csrf: string };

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
    const passwordHash = await hashPassword("correct-password");
    const [user] = await connection.db
      .insert(schema.users)
      .values({
        username: "admin",
        displayName: "管理员",
        passwordHash,
      })
      .returning({ id: schema.users.id });
    const adminRole = ROLE_MATRIX.find(({ key }) => key === "administrator");
    if (!user || !adminRole) {
      throw new Error("Test administrator setup failed");
    }
    await connection.db.insert(schema.userRoles).values({
      userId: user.id,
      roleId: adminRole.id,
    });
    const login = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      remoteAddress: `127.0.1.${Math.floor(Math.random() * 200) + 1}`,
      payload: { username: "admin", password: "correct-password" },
    });
    auth = authCookies(login.headers["set-cookie"]);
  });

  afterAll(async () => {
    await app.close();
  });

  async function createPo(overrides: Record<string, unknown> = {}) {
    return app.inject({
      method: "POST",
      url: "/api/v1/purchase-orders",
      headers: { cookie: auth.cookie, "x-csrf-token": auth.csrf },
      payload: { ...poInput, ...overrides },
    });
  }

  it("returns six distinct customer records and customer detail", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/api/v1/customers",
      headers: { cookie: auth.cookie },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().items).toHaveLength(6);
    expect(
      response.json().items.map(({ code }: { code: string }) => code),
    ).toEqual(
      expect.arrayContaining([
        "WALLIS",
        "BURTON",
        "DEBENHAMS",
        "JADED_LONDON",
        "URBAN_OUTFITTERS",
        "NEXT_UK",
      ]),
    );

    const detail = await app.inject({
      method: "GET",
      url: `/api/v1/customers/${wallisId}`,
      headers: { cookie: auth.cookie },
    });
    expect(detail.json()).toMatchObject({ code: "WALLIS", name: "Wallis" });
  });

  it("creates an initial PO version and exposes customer-scoped filters", async () => {
    const created = await createPo();
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({
      customerCode: "WALLIS",
      customerName: "Wallis",
      poNumber: "PO-100",
      batchNumber: "K1",
      currentVersion: 1,
      rowVersion: 1,
      state: "active",
    });

    const list = await app.inject({
      method: "GET",
      url: `/api/v1/purchase-orders?customerId=${wallisId}&state=active&exFactoryDateFrom=2026-09-01&keyword=PO-100`,
      headers: { cookie: auth.cookie },
    });
    expect(list.statusCode).toBe(200);
    expect(list.json()).toMatchObject({
      items: [{ customerCode: "WALLIS", poNumber: "PO-100" }],
      nextCursor: null,
    });

    const versions = await connection.db
      .select()
      .from(schema.purchaseOrderVersions);
    expect(versions).toHaveLength(1);
  });

  it("rejects duplicate PO numbers within the same customer", async () => {
    expect((await createPo()).statusCode).toBe(201);
    const duplicate = await createPo({ batchNumber: "K99" });
    expect(duplicate.statusCode).toBe(409);
    expect(duplicate.json().code).toBe("CONFLICT");
  });

  it("versions shipping-date changes and rejects stale updates", async () => {
    const created = await createPo();
    const id = created.json().id as string;
    const changed = await app.inject({
      method: "PATCH",
      url: `/api/v1/purchase-orders/${id}/shipping-date`,
      headers: { cookie: auth.cookie, "x-csrf-token": auth.csrf },
      payload: {
        rowVersion: 1,
        reason: "客户调整交期",
        exFactoryDate: "2026-09-15",
      },
    });
    expect(changed.statusCode).toBe(200);
    expect(changed.json()).toMatchObject({
      exFactoryDate: "2026-09-15",
      currentVersion: 2,
      rowVersion: 2,
    });

    const stale = await app.inject({
      method: "POST",
      url: `/api/v1/purchase-orders/${id}/versions`,
      headers: { cookie: auth.cookie, "x-csrf-token": auth.csrf },
      payload: {
        rowVersion: 1,
        reason: "过期页面修改",
        colorZh: "深黑色",
      },
    });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().code).toBe("CONFLICT");
  });

  it("cancels a PO as a new audited version and blocks later edits", async () => {
    const created = await createPo();
    const id = created.json().id as string;
    const cancelled = await app.inject({
      method: "POST",
      url: `/api/v1/purchase-orders/${id}/cancel`,
      headers: { cookie: auth.cookie, "x-csrf-token": auth.csrf },
      payload: { rowVersion: 1, reason: "客户取消订单" },
    });
    expect(cancelled.statusCode).toBe(200);
    expect(cancelled.json()).toMatchObject({
      state: "cancelled",
      currentVersion: 2,
      cancellationReason: "客户取消订单",
    });

    const edit = await app.inject({
      method: "POST",
      url: `/api/v1/purchase-orders/${id}/versions`,
      headers: { cookie: auth.cookie, "x-csrf-token": auth.csrf },
      payload: { rowVersion: 2, reason: "不应允许修改", colorZh: "红色" },
    });
    expect(edit.statusCode).toBe(409);
    expect(edit.json().code).toBe("PO_CANCELLED");

    const [audit] = await connection.db
      .select({ action: schema.auditEvents.action })
      .from(schema.auditEvents)
      .where(eq(schema.auditEvents.action, "purchase_order.cancelled"));
    expect(audit?.action).toBe("purchase_order.cancelled");
  });

  it("allows only an administrator to permanently delete an explicitly marked test PO", async () => {
    const formal = await createPo({ poNumber: "PO-FORMAL" });
    const formalDelete = await app.inject({
      method: "DELETE",
      url: `/api/v1/purchase-orders/${formal.json().id}/test`,
      headers: { cookie: auth.cookie, "x-csrf-token": auth.csrf },
      payload: {
        rowVersion: 1,
        confirmationPoNumber: "PO-FORMAL",
        reason: "不应删除正式订单",
      },
    });
    expect(formalDelete.statusCode).toBe(409);

    const testPo = await createPo({
      poNumber: "PO-TEST-DELETE",
      extraData: { isTest: true },
    });
    const id = testPo.json().id as string;
    const deleted = await app.inject({
      method: "DELETE",
      url: `/api/v1/purchase-orders/${id}/test`,
      headers: { cookie: auth.cookie, "x-csrf-token": auth.csrf },
      payload: {
        rowVersion: 1,
        confirmationPoNumber: "PO-TEST-DELETE",
        reason: "清理自动化测试数据",
      },
    });
    expect(deleted.statusCode).toBe(200);
    expect(deleted.json()).toMatchObject({
      deleted: true,
      poNumber: "PO-TEST-DELETE",
    });

    const missing = await app.inject({
      method: "GET",
      url: `/api/v1/purchase-orders/${id}`,
      headers: { cookie: auth.cookie },
    });
    expect(missing.statusCode).toBe(404);
    const deletionAudit = await connection.db
      .select()
      .from(schema.auditEvents)
      .where(eq(schema.auditEvents.action, "test_purchase_order.deleted"));
    expect(deletionAudit).toHaveLength(1);
    expect(deletionAudit[0]).toMatchObject({
      entityId: id,
      purchaseOrderId: null,
      actorId: expect.any(String),
    });
  });

  it("paginates without repeating PO records", async () => {
    await createPo({ poNumber: "PO-1" });
    await createPo({ poNumber: "PO-2" });
    await createPo({ poNumber: "PO-3" });
    const first = await app.inject({
      method: "GET",
      url: "/api/v1/purchase-orders?limit=2",
      headers: { cookie: auth.cookie },
    });
    const firstBody = first.json();
    expect(firstBody.items).toHaveLength(2);
    expect(firstBody.totalCount).toBe(3);
    expect(firstBody.nextCursor).toEqual(expect.any(String));

    const second = await app.inject({
      method: "GET",
      url: `/api/v1/purchase-orders?limit=2&cursor=${encodeURIComponent(firstBody.nextCursor)}`,
      headers: { cookie: auth.cookie },
    });
    expect(second.json().items).toHaveLength(1);
    expect(second.json().totalCount).toBe(3);
    expect(second.json().items[0].id).not.toBe(firstBody.items[0].id);
    expect(second.json().items[0].id).not.toBe(firstBody.items[1].id);
  });

  it("filters explicitly marked test POs on the server", async () => {
    await createPo({ poNumber: "PO-FORMAL-FILTER" });
    await createPo({
      poNumber: "PO-TEST-FILTER",
      extraData: { isTest: true },
    });
    const response = await app.inject({
      method: "GET",
      url: "/api/v1/purchase-orders?testOnly=true&limit=1",
      headers: { cookie: auth.cookie },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      totalCount: 1,
      nextCursor: null,
      items: [{ poNumber: "PO-TEST-FILTER" }],
    });
  });

  it("returns 403 when a logged-in account lacks customer permission", async () => {
    const [user] = await connection.db
      .insert(schema.users)
      .values({
        username: "no-role",
        displayName: "无角色",
        passwordHash: await hashPassword("correct-password"),
      })
      .returning({ id: schema.users.id });
    expect(user).toBeDefined();
    const login = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      remoteAddress: "127.0.2.1",
      payload: { username: "no-role", password: "correct-password" },
    });
    const noRoleAuth = authCookies(login.headers["set-cookie"]);
    const response = await app.inject({
      method: "GET",
      url: "/api/v1/customers",
      headers: { cookie: noRoleAuth.cookie },
    });
    expect(response.statusCode).toBe(403);
    expect(response.json().code).toBe("FORBIDDEN");
  });
});
