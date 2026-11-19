import {
  createDatabase,
  type DatabaseConnection,
  migrateDatabase,
  schema,
  seedCustomers,
  seedWorkflowV3,
  WorkflowRepository,
} from "@po-flow/database";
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
  const pairs = (Array.isArray(setCookie) ? setCookie : [setCookie])
    .map((value) => value?.split(";", 1)[0])
    .filter((value): value is string => Boolean(value));
  const csrf = pairs
    .find((pair) => pair.startsWith("po_csrf="))
    ?.slice("po_csrf=".length);
  if (!csrf) throw new Error("Expected authentication cookies");
  return { cookie: pairs.join("; "), csrf };
}

describeWithDatabase("audit log API", () => {
  let app: FastifyInstance;
  let connection: DatabaseConnection;
  let auth: Map<string, { cookie: string; csrf: string }>;
  let purchaseOrderId: string;

  beforeAll(async () => {
    connection = createDatabase(testDatabaseUrl as string, 4);
    await migrateDatabase(connection.db);
    app = await buildApp({ config, databaseConnection: connection });
  });

  beforeEach(async () => {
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
        { displayName: "管理员", passwordHash, username: "admin" },
        { displayName: "刘良", passwordHash, username: "sales" },
        { displayName: "彭加伟", passwordHash, username: "operator" },
        { displayName: "无对应节点岗位", passwordHash, username: "outsider" },
      ])
      .returning({ id: schema.users.id, username: schema.users.username });
    const userIds = new Map(inserted.map((user) => [user.username, user.id]));
    for (const [username, roleKey] of [
      ["admin", "administrator"],
      ["sales", "sales"],
      ["operator", "front_finishing"],
      ["outsider", "production"],
    ] as const) {
      const userId = userIds.get(username);
      const role = ROLE_MATRIX.find((candidate) => candidate.key === roleKey);
      if (!userId || !role) throw new Error(`Expected ${username} role`);
      await connection.db.insert(schema.userRoles).values({
        roleId: role.id,
        userId,
      });
    }
    const adminId = userIds.get("admin");
    const salesId = userIds.get("sales");
    const operatorId = userIds.get("operator");
    if (!adminId || !salesId || !operatorId) {
      throw new Error("Expected audit log users");
    }
    const workflows = new WorkflowRepository(connection.db);
    await workflows.assignResponsibility({
      responsibilityKey: "liu_liang",
      roleKey: "sales",
      updatedBy: adminId,
      userId: salesId,
      variant: "default",
    });
    await workflows.assignResponsibility({
      responsibilityKey: "peng_jiawei",
      roleKey: "front_finishing",
      updatedBy: adminId,
      userId: operatorId,
      variant: "odd",
    });

    auth = new Map();
    for (const [index, username] of [
      "admin",
      "sales",
      "operator",
      "outsider",
    ].entries()) {
      const login = await app.inject({
        method: "POST",
        url: "/api/v1/auth/login",
        remoteAddress: `127.0.11.${20 + index}`,
        payload: { password: "correct-password", username },
      });
      expect(login.statusCode).toBe(200);
      auth.set(username, authCookies(login.headers["set-cookie"]));
    }

    const admin = requiredAuth("admin");
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/purchase-orders",
      headers: { cookie: admin.cookie, "x-csrf-token": admin.csrf },
      payload: {
        batchNumber: "K101",
        customerId: wallisId,
        poNumber: "AUDIT-API-PO",
        customerStyle: "AUDIT-STYLE",
        descriptionZh: "审计 API 测试",
        colorZh: "黑色",
        destinationCountry: "GB",
        freightMethodZh: "海运",
        orderedQuantity: 100,
        orderDate: "2026-08-09",
        exFactoryDate: "2026-10-01",
      },
    });
    expect(created.statusCode).toBe(201);
    purchaseOrderId = created.json().id;
    const activated = await app.inject({
      method: "POST",
      url: `/api/v1/purchase-orders/${purchaseOrderId}/workflow/activate`,
      headers: { cookie: admin.cookie, "x-csrf-token": admin.csrf },
      payload: { expectedRowVersion: created.json().rowVersion },
    });
    expect(activated.statusCode).toBe(201);

    const sales = requiredAuth("sales");
    const tasks = await app.inject({
      method: "GET",
      url: "/api/v1/workflow-tasks?scope=mine&bucket=ready&stageKey=production_order",
      headers: { cookie: sales.cookie, "x-client-kind": "miniapp" },
    });
    expect(tasks.statusCode).toBe(200);
    const task = tasks.json().items[0] as { id: string } | undefined;
    if (!task) throw new Error("Expected sales production task");
    const updated = await app.inject({
      method: "PATCH",
      url: `/api/v1/workflow-tasks/${task.id}/fields/production_order_opened_at`,
      headers: {
        cookie: sales.cookie,
        "x-client-kind": "miniapp",
        "x-csrf-token": sales.csrf,
      },
      payload: {
        expectedVersion: 0,
        kind: "value",
        value: "2026-08-09 10:00",
      },
    });
    expect(updated.statusCode).toBe(200);
  });

  afterAll(async () => {
    await app.close();
    await connection.close();
  });

  function requiredAuth(username: string) {
    const value = auth.get(username);
    if (!value) throw new Error(`Expected ${username} auth`);
    return value;
  }

  it("lets only administrators filter the unified safe log", async () => {
    const admin = requiredAuth("admin");
    const response = await app.inject({
      method: "GET",
      url: "/api/v1/admin/audit-events?sourceClient=miniapp&keyword=AUDIT-API-PO",
      headers: { cookie: admin.cookie },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      items: [
        {
          action: "status.value_updated",
          actorName: "刘良",
          fieldKey: "production_order_opened_at",
          purchaseOrderId,
          sourceClient: "miniapp",
        },
      ],
      total: 1,
    });
    expect(response.body).not.toContain("oldValue");
    expect(response.body).not.toContain("newValue");

    const forbidden = await app.inject({
      method: "GET",
      url: "/api/v1/admin/audit-events",
      headers: { cookie: requiredAuth("operator").cookie },
    });
    expect(forbidden.statusCode).toBe(403);
  });

  it("uses a stable cursor and validates bad filters", async () => {
    const admin = requiredAuth("admin");
    const first = await app.inject({
      method: "GET",
      url: `/api/v1/admin/audit-events?keyword=AUDIT-API-PO&limit=1`,
      headers: { cookie: admin.cookie },
    });
    expect(first.statusCode).toBe(200);
    expect(first.json().items).toHaveLength(1);
    expect(first.json().nextCursor).toBeTruthy();
    const second = await app.inject({
      method: "GET",
      url: `/api/v1/admin/audit-events?keyword=AUDIT-API-PO&limit=10&cursor=${encodeURIComponent(first.json().nextCursor)}`,
      headers: { cookie: admin.cookie },
    });
    expect(second.statusCode).toBe(200);
    expect(
      second
        .json()
        .items.some(({ id }: { id: string }) =>
          first.json().items.some((item: { id: string }) => item.id === id),
        ),
    ).toBe(false);

    const invalid = await app.inject({
      method: "GET",
      url: "/api/v1/admin/audit-events?cursor=invalid",
      headers: { cookie: admin.cookie },
    });
    expect(invalid.statusCode).toBe(400);
  });

  it("allows a task role and global readers to read a PO timeline", async () => {
    for (const username of ["admin", "sales", "operator"] as const) {
      const response = await app.inject({
        method: "GET",
        url: `/api/v1/purchase-orders/${purchaseOrderId}/timeline`,
        headers: { cookie: requiredAuth(username).cookie },
      });
      expect(response.statusCode).toBe(200);
      expect(response.json().items).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ action: "status.value_updated" }),
          expect.objectContaining({ action: "workflow.activated" }),
        ]),
      );
    }

    const forbidden = await app.inject({
      method: "GET",
      url: `/api/v1/purchase-orders/${purchaseOrderId}/timeline`,
      headers: { cookie: requiredAuth("outsider").cookie },
    });
    expect(forbidden.statusCode).toBe(403);
  });
});
