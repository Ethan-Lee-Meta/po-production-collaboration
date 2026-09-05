import {
  createDatabase,
  type DatabaseConnection,
  migrateDatabase,
  schema,
  seedCustomers,
  seedWorkflowV3,
} from "@po-flow/database";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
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

describeWithDatabase("global progress read scope", () => {
  let app: FastifyInstance;
  let connection: DatabaseConnection;
  let auth: Map<string, { cookie: string; csrf: string }>;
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
        { username: "admin", displayName: "管理员", passwordHash },
        { username: "sales", displayName: "营业", passwordHash },
        { username: "operator", displayName: "生产人员", passwordHash },
        { username: "viewer", displayName: "只读人员", passwordHash },
      ])
      .returning({ id: schema.users.id, username: schema.users.username });
    userIds = new Map(insertedUsers.map((user) => [user.username, user.id]));

    for (const [username, roleKey] of [
      ["admin", "administrator"],
      ["sales", "sales"],
      ["operator", "front_finishing"],
      ["viewer", "viewer"],
    ] as const) {
      const userId = userIds.get(username);
      const role = ROLE_MATRIX.find((candidate) => candidate.key === roleKey);
      if (!userId || !role) throw new Error(`Expected ${username} role setup`);
      await connection.db
        .insert(schema.userRoles)
        .values({ roleId: role.id, userId });
    }

    auth = new Map();
    for (const [index, username] of [
      "admin",
      "sales",
      "operator",
      "viewer",
    ].entries()) {
      const login = await app.inject({
        method: "POST",
        url: "/api/v1/auth/login",
        remoteAddress: `127.0.8.${40 + index}`,
        payload: { username, password: "correct-password" },
      });
      expect(login.statusCode).toBe(200);
      auth.set(username, authCookies(login.headers["set-cookie"]));
    }
  });

  afterAll(async () => {
    await app.close();
    await connection.close();
  });

  function requiredAuth(username: string) {
    const value = auth.get(username);
    if (!value) throw new Error(`Expected ${username} authentication`);
    return value;
  }

  async function createAndActivate() {
    const admin = requiredAuth("admin");
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/purchase-orders",
      headers: { cookie: admin.cookie, "x-csrf-token": admin.csrf },
      payload: {
        customerId: wallisId,
        poNumber: "PO-SCOPE-1",
        customerStyle: "BYY15526",
        descriptionZh: "长款缝线开衫",
        colorZh: "黑色",
        destinationCountry: "GB",
        freightMethodZh: "海运",
        orderedQuantity: 1_000,
        orderDate: "2026-08-01",
        exFactoryDate: "2026-09-01",
      },
    });
    expect(created.statusCode).toBe(201);
    const purchaseOrder = created.json() as { id: string; rowVersion: number };
    const activated = await app.inject({
      method: "POST",
      url: `/api/v1/purchase-orders/${purchaseOrder.id}/workflow/activate`,
      headers: { cookie: admin.cookie, "x-csrf-token": admin.csrf },
      payload: { expectedRowVersion: purchaseOrder.rowVersion },
    });
    expect(activated.statusCode).toBe(201);
    return purchaseOrder;
  }

  it("allows viewer and sales to read every task while production roles remain scoped to mine", async () => {
    await createAndActivate();

    for (const username of ["viewer", "sales"] as const) {
      const response = await app.inject({
        method: "GET",
        url: "/api/v1/workflow-tasks?scope=all&bucket=all",
        headers: { cookie: requiredAuth(username).cookie },
      });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({ total: 13 });
      expect(response.json().items).toHaveLength(13);
    }

    const forbidden = await app.inject({
      method: "GET",
      url: "/api/v1/workflow-tasks?scope=all&bucket=all",
      headers: { cookie: requiredAuth("operator").cookie },
    });
    expect(forbidden.statusCode).toBe(403);
    expect(forbidden.json().code).toBe("FORBIDDEN");
  });

  it("allows global readers to open unassigned task details without granting edit rights", async () => {
    await createAndActivate();
    const viewer = requiredAuth("viewer");
    const listed = await app.inject({
      method: "GET",
      url: "/api/v1/workflow-tasks?scope=all&bucket=all&stageKey=production_order",
      headers: { cookie: viewer.cookie },
    });
    expect(listed.statusCode).toBe(200);
    const task = listed.json().items[0] as { id: string } | undefined;
    expect(task?.id).toBeTruthy();
    if (!task) throw new Error("Expected an unassigned production-order task");

    for (const username of ["viewer", "sales"] as const) {
      const detail = await app.inject({
        method: "GET",
        url: `/api/v1/workflow-tasks/${task.id}`,
        headers: { cookie: requiredAuth(username).cookie },
      });
      expect(detail.statusCode).toBe(200);
      expect(detail.json()).toMatchObject({ id: task.id, canEdit: false });
    }

    const forbidden = await app.inject({
      method: "GET",
      url: `/api/v1/workflow-tasks/${task.id}`,
      headers: { cookie: requiredAuth("operator").cookie },
    });
    expect(forbidden.statusCode).toBe(403);
    expect(forbidden.json().code).toBe("FORBIDDEN");
  });

  it("keeps an assigned read-only task non-editable in task details", async () => {
    await createAndActivate();
    const viewer = requiredAuth("viewer");
    const listed = await app.inject({
      method: "GET",
      url: "/api/v1/workflow-tasks?scope=all&bucket=all&stageKey=production_order",
      headers: { cookie: viewer.cookie },
    });
    expect(listed.statusCode).toBe(200);
    const task = listed.json().items[0] as { id: string } | undefined;
    const viewerId = userIds.get("viewer");
    if (!task || !viewerId) throw new Error("Expected viewer task fixture");
    await connection.db
      .update(schema.purchaseOrderStageTasks)
      .set({ assigneeUserId: viewerId })
      .where(eq(schema.purchaseOrderStageTasks.id, task.id));

    const detail = await app.inject({
      method: "GET",
      url: `/api/v1/workflow-tasks/${task.id}`,
      headers: { cookie: viewer.cookie },
    });
    expect(detail.statusCode).toBe(200);
    expect(detail.json()).toMatchObject({
      id: task.id,
      canEdit: false,
      editBlockReason: "read_only_account",
    });
  });

  it("returns explicit edit rights and block reasons for full PO progress", async () => {
    const purchaseOrder = await createAndActivate();

    const viewerProgress = await app.inject({
      method: "GET",
      url: `/api/v1/purchase-orders/${purchaseOrder.id}/progress`,
      headers: { cookie: requiredAuth("viewer").cookie },
    });
    expect(viewerProgress.statusCode).toBe(200);
    expect(viewerProgress.json().tasks).toHaveLength(13);
    expect(
      viewerProgress
        .json()
        .tasks.every(
          (task: { canEdit: boolean; editBlockReason: string }) =>
            !task.canEdit && task.editBlockReason === "read_only_account",
        ),
    ).toBe(true);

    const salesProgress = await app.inject({
      method: "GET",
      url: `/api/v1/purchase-orders/${purchaseOrder.id}/progress`,
      headers: { cookie: requiredAuth("sales").cookie },
    });
    expect(salesProgress.statusCode).toBe(200);
    expect(
      salesProgress
        .json()
        .tasks.every(
          (task: { canEdit: boolean; editBlockReason: string }) =>
            !task.canEdit && task.editBlockReason === "task_not_assigned",
        ),
    ).toBe(true);

    const adminProgress = await app.inject({
      method: "GET",
      url: `/api/v1/purchase-orders/${purchaseOrder.id}/progress`,
      headers: { cookie: requiredAuth("admin").cookie },
    });
    expect(adminProgress.statusCode).toBe(200);
    expect(
      adminProgress
        .json()
        .tasks.some(
          (task: { canEdit: boolean; editBlockReason: string | null }) =>
            task.canEdit && task.editBlockReason === null,
        ),
    ).toBe(true);
  });

  it("uses the same global or personal task scope in the overview metrics", async () => {
    await createAndActivate();

    for (const username of ["viewer", "sales"] as const) {
      const response = await app.inject({
        method: "GET",
        url: "/api/v1/overview",
        headers: { cookie: requiredAuth(username).cookie },
      });
      expect(response.statusCode).toBe(200);
      expect(response.json().metrics).toMatchObject({
        activePurchaseOrders: 1,
        readyTasks: 1,
        waitingTasks: 11,
      });
    }

    const operatorOverview = await app.inject({
      method: "GET",
      url: "/api/v1/overview",
      headers: { cookie: requiredAuth("operator").cookie },
    });
    expect(operatorOverview.statusCode).toBe(200);
    expect(operatorOverview.json().metrics).toMatchObject({
      activePurchaseOrders: 1,
      readyTasks: 0,
      waitingTasks: 0,
    });
  });
});
