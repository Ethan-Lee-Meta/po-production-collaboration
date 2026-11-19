import {
  createDatabase,
  type DatabaseConnection,
  migrateDatabase,
  schema,
  seedCustomers,
  seedWorkflowV3,
  WorkflowRepository,
} from "@po-flow/database";
import { SPECIAL_PROCESS_DECISION_RESPONSIBILITY_KEY } from "@po-flow/contracts";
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
  if (!csrf) {
    throw new Error("Expected authentication cookies");
  }
  return { cookie: pairs.join("; "), csrf };
}

const poInput = {
  customerId: wallisId,
  poNumber: "PO-WORKFLOW-1",
  customerStyle: "BYY15526",
  descriptionOriginal: "Longline Seam Cardigan",
  descriptionZh: "长款缝线开衫",
  colorOriginal: "Black",
  colorZh: "黑色",
  destinationCountry: "GB",
  freightMethodOriginal: "SEA",
  freightMethodZh: "海运",
  orderedQuantity: 1_000,
  orderDate: "2026-08-01",
  exFactoryDate: "2026-09-01",
};

describeWithDatabase("progress API", () => {
  let connection: DatabaseConnection;
  let app: FastifyInstance;
  let adminAuth: { cookie: string; csrf: string };
  let liuAuth: { cookie: string; csrf: string };
  let xueAuth: { cookie: string; csrf: string };
  let userIds: Map<string, string>;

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
    const insertedUsers = await connection.db
      .insert(schema.users)
      .values([
        { username: "admin", displayName: "Jeven", passwordHash },
        { username: "liu", displayName: "刘良", passwordHash },
        { username: "xue", displayName: "薛旺革", passwordHash },
      ])
      .returning({ id: schema.users.id, username: schema.users.username });
    userIds = new Map(insertedUsers.map((user) => [user.username, user.id]));
    for (const [username, roleKey] of [
      ["admin", "administrator"],
      ["liu", "sales"],
      ["xue", "yarn_warehouse"],
    ] as const) {
      const userId = userIds.get(username);
      const role = ROLE_MATRIX.find((candidate) => candidate.key === roleKey);
      if (!userId || !role) {
        throw new Error("Progress API identity setup failed");
      }
      await connection.db
        .insert(schema.userRoles)
        .values({ userId, roleId: role.id });
    }
    const workflowRepository = new WorkflowRepository(connection.db);
    await workflowRepository.assignResponsibility({
      responsibilityKey: "liu_liang",
      variant: "default",
      roleKey: "sales",
      userId: requiredUser("liu"),
      updatedBy: requiredUser("admin"),
    });
    await workflowRepository.assignResponsibility({
      responsibilityKey: "xue_wangge",
      variant: "default",
      roleKey: "yarn_warehouse",
      userId: requiredUser("xue"),
      updatedBy: requiredUser("admin"),
    });

    await workflowRepository.assignResponsibility({
      responsibilityKey: SPECIAL_PROCESS_DECISION_RESPONSIBILITY_KEY,
      variant: "default",
      roleKey: "sales",
      userId: requiredUser("liu"),
      updatedBy: requiredUser("admin"),
    });
    adminAuth = await login("admin");
    liuAuth = await login("liu");
    xueAuth = await login("xue");
  });

  afterAll(async () => {
    await app.close();
  });

  function requiredUser(username: string) {
    const id = userIds.get(username);
    if (!id) {
      throw new Error(`Expected ${username}`);
    }
    return id;
  }

  async function login(username: string) {
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      remoteAddress: `127.0.2.${Math.floor(Math.random() * 200) + 1}`,
      payload: { username, password: "correct-password" },
    });
    expect(response.statusCode).toBe(200);
    return authCookies(response.headers["set-cookie"]);
  }

  async function createAndActivate() {
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/purchase-orders",
      headers: {
        cookie: adminAuth.cookie,
        "x-csrf-token": adminAuth.csrf,
      },
      payload: poInput,
    });
    expect(created.statusCode).toBe(201);
    const purchaseOrder = created.json();
    const activated = await app.inject({
      method: "POST",
      url: `/api/v1/purchase-orders/${purchaseOrder.id}/workflow/activate`,
      headers: {
        cookie: adminAuth.cookie,
        "x-csrf-token": adminAuth.csrf,
      },
      payload: { expectedRowVersion: purchaseOrder.rowVersion },
    });
    expect(activated.statusCode).toBe(201);
    return { purchaseOrder, activated: activated.json() };
  }

  it("activates V3 and gives administrators a customer-separated overview", async () => {
    const { activated } = await createAndActivate();
    expect(activated).toMatchObject({ taskCount: 13, fieldCount: 58 });

    const response = await app.inject({
      method: "GET",
      url: "/api/v1/workflow-tasks?scope=all&bucket=ready&customerId=10000000-0000-4000-8000-000000000001",
      headers: { cookie: adminAuth.cookie },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().items).toEqual([
      expect.objectContaining({
        customerCode: "WALLIS",
        customerName: "Wallis",
        stageKey: "production_order",
        roleLabel: "营业 / 售前",
        assigneeName: null,
      }),
    ]);

    const wrongState = await app.inject({
      method: "GET",
      url: "/api/v1/workflow-tasks?scope=all&bucket=all&purchaseOrderState=completed",
      headers: { cookie: adminAuth.cookie },
    });
    expect(wrongState.statusCode).toBe(200);
    expect(wrongState.json().items).toEqual([]);

    const activeState = await app.inject({
      method: "GET",
      url: "/api/v1/workflow-tasks?scope=all&bucket=all&purchaseOrderState=active&stageKey=production_order",
      headers: { cookie: adminAuth.cookie },
    });
    expect(activeState.statusCode).toBe(200);
    expect(activeState.json().items).toEqual([
      expect.objectContaining({ stageKey: "production_order" }),
    ]);
  });

  it("gives sales global read access while production roles remain scoped to their own tasks", async () => {
    const { purchaseOrder } = await createAndActivate();
    const completeProgress = await app.inject({
      method: "GET",
      url: `/api/v1/purchase-orders/${purchaseOrder.id}/progress`,
      headers: { cookie: liuAuth.cookie, "x-client-kind": "miniapp" },
    });
    expect(completeProgress.statusCode).toBe(200);
    expect(completeProgress.json().tasks).toHaveLength(13);
    expect(
      completeProgress
        .json()
        .tasks.reduce(
          (total: number, task: { fields: unknown[] }) =>
            total + task.fields.length,
          0,
        ),
    ).toBe(58);

    const mine = await app.inject({
      method: "GET",
      url: "/api/v1/workflow-tasks?bucket=ready",
      headers: { cookie: liuAuth.cookie, "x-client-kind": "miniapp" },
    });
    expect(mine.statusCode).toBe(200);
    const [productionTask] = mine.json().items;
    expect(productionTask).toMatchObject({
      stageKey: "production_order",
      roleLabel: "营业 / 售前",
      assigneeName: null,
    });

    const allForSales = await app.inject({
      method: "GET",
      url: "/api/v1/workflow-tasks?scope=all&bucket=all",
      headers: { cookie: liuAuth.cookie },
    });
    expect(allForSales.statusCode).toBe(200);
    expect(allForSales.json().items).toHaveLength(13);

    const updated = await app.inject({
      method: "PATCH",
      url: `/api/v1/workflow-tasks/${productionTask.id}/fields/production_order_opened_at`,
      headers: {
        cookie: liuAuth.cookie,
        "x-csrf-token": liuAuth.csrf,
        "x-client-kind": "miniapp",
      },
      payload: {
        kind: "value",
        value: "2026-08-01 10:00",
        expectedVersion: 0,
      },
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json()).toMatchObject({
      taskState: "complete",
      releasedQuantity: 1_000,
    });

    const yarnTasks = await app.inject({
      method: "GET",
      url: "/api/v1/workflow-tasks?bucket=ready",
      headers: { cookie: xueAuth.cookie, "x-client-kind": "miniapp" },
    });
    expect(yarnTasks.statusCode).toBe(200);
    expect(yarnTasks.json().items).toEqual([
      expect.objectContaining({ stageKey: "yarn_arrival" }),
    ]);

    const productionForbidden = await app.inject({
      method: "GET",
      url: "/api/v1/workflow-tasks?scope=all&bucket=all",
      headers: { cookie: xueAuth.cookie },
    });
    expect(productionForbidden.statusCode).toBe(403);
  });
});
