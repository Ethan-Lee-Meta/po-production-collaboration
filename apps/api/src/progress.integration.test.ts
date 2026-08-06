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

  async function createAndActivate(overrides: Partial<typeof poInput> = {}) {
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/purchase-orders",
      headers: {
        cookie: adminAuth.cookie,
        "x-csrf-token": adminAuth.csrf,
      },
      payload: { ...poInput, ...overrides },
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
    expect(activated).toMatchObject({ taskCount: 13, fieldCount: 53 });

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
        assigneeName: "刘良",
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

  it("paginates complete progress by PO and returns full aggregate totals", async () => {
    for (let index = 0; index < 3; index += 1) {
      await createAndActivate({
        poNumber: `PO-PAGE-${index + 1}`,
        exFactoryDate: `2026-09-0${index + 1}`,
        orderedQuantity: 100 + index,
      });
    }

    const first = await app.inject({
      method: "GET",
      url: "/api/v1/workflow-tasks?scope=all&bucket=all&pageBy=purchase-order&limit=2",
      headers: { cookie: adminAuth.cookie },
    });
    expect(first.statusCode).toBe(200);
    const firstBody = first.json();
    expect(firstBody.items).toHaveLength(26);
    expect(firstBody.totalCount).toBe(3);
    expect(firstBody.detailCount).toBe(39);
    expect(firstBody.totalQuantity).toBe(303);
    expect(firstBody.nextCursor).toEqual(expect.any(String));
    const firstIds = new Set(
      firstBody.items.map(
        ({ purchaseOrderId }: { purchaseOrderId: string }) => purchaseOrderId,
      ),
    );
    expect(firstIds.size).toBe(2);

    const second = await app.inject({
      method: "GET",
      url: `/api/v1/workflow-tasks?scope=all&bucket=all&pageBy=purchase-order&limit=2&cursor=${encodeURIComponent(firstBody.nextCursor)}`,
      headers: { cookie: adminAuth.cookie },
    });
    expect(second.statusCode).toBe(200);
    const secondBody = second.json();
    expect(secondBody.items).toHaveLength(13);
    expect(secondBody.totalCount).toBe(3);
    expect(secondBody.detailCount).toBe(39);
    expect(secondBody.totalQuantity).toBe(303);
    expect(secondBody.nextCursor).toBeNull();
    const secondIds = new Set(
      secondBody.items.map(
        ({ purchaseOrderId }: { purchaseOrderId: string }) => purchaseOrderId,
      ),
    );
    expect(secondIds.size).toBe(1);
    expect([...secondIds].some((id) => firstIds.has(id))).toBe(false);

    const invalid = await app.inject({
      method: "GET",
      url: "/api/v1/workflow-tasks?scope=all&bucket=all&pageBy=purchase-order&cursor=invalid",
      headers: { cookie: adminAuth.cookie },
    });
    expect(invalid.statusCode).toBe(400);
  });

  it("paginates flat task lists for the miniapp with stable totals", async () => {
    for (let index = 0; index < 3; index += 1) {
      await createAndActivate({
        poNumber: `MINI-PAGE-${index + 1}`,
        exFactoryDate: `2026-10-0${index + 1}`,
      });
    }

    const first = await app.inject({
      method: "GET",
      url: "/api/v1/workflow-tasks?scope=all&bucket=all&pageBy=task&stageKey=shipping&keyword=MINI-PAGE&limit=2",
      headers: { cookie: adminAuth.cookie },
    });
    expect(first.statusCode).toBe(200);
    const firstBody = first.json();
    expect(firstBody.items).toHaveLength(2);
    expect(firstBody.totalCount).toBe(3);
    expect(firstBody.nextCursor).toEqual(expect.any(String));

    const second = await app.inject({
      method: "GET",
      url: `/api/v1/workflow-tasks?scope=all&bucket=all&pageBy=task&stageKey=shipping&keyword=MINI-PAGE&limit=2&cursor=${encodeURIComponent(firstBody.nextCursor)}`,
      headers: { cookie: adminAuth.cookie },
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

  it("limits ordinary accounts to their own tasks and advances the next role", async () => {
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
    ).toBe(53);

    const mine = await app.inject({
      method: "GET",
      url: "/api/v1/workflow-tasks?bucket=ready",
      headers: { cookie: liuAuth.cookie, "x-client-kind": "miniapp" },
    });
    expect(mine.statusCode).toBe(200);
    const [productionTask] = mine.json().items;
    expect(productionTask).toMatchObject({
      stageKey: "production_order",
      assigneeName: "刘良",
    });

    const forbidden = await app.inject({
      method: "GET",
      url: "/api/v1/workflow-tasks?scope=all&bucket=all",
      headers: { cookie: liuAuth.cookie },
    });
    expect(forbidden.statusCode).toBe(403);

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
  });
});
