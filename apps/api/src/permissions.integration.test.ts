import { SPECIAL_PROCESS_DECISION_RESPONSIBILITY_KEY } from "@po-flow/contracts";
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

const poInput = {
  customerId: wallisId,
  poNumber: "PO-PERMISSION-1",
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

describeWithDatabase("permission boundaries", () => {
  let connection: DatabaseConnection;
  let app: FastifyInstance;
  let userIds: Map<string, string>;
  let auth: Map<string, { cookie: string; csrf: string }>;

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
        { username: "delegate", displayName: "刘良", passwordHash },
        { username: "operator", displayName: "薛旺革", passwordHash },
        { username: "viewer", displayName: "只读人员", passwordHash },
      ])
      .returning({ id: schema.users.id, username: schema.users.username });
    userIds = new Map(insertedUsers.map((user) => [user.username, user.id]));

    for (const [username, roleKey] of [
      ["admin", "administrator"],
      ["delegate", "sales"],
      ["operator", "yarn_warehouse"],
      ["viewer", "viewer"],
    ] as const) {
      const userId = requiredUser(username);
      const role = ROLE_MATRIX.find((candidate) => candidate.key === roleKey);
      if (!role) throw new Error(`Expected role ${roleKey}`);
      await connection.db
        .insert(schema.userRoles)
        .values({ userId, roleId: role.id });
    }

    await new WorkflowRepository(connection.db).assignResponsibility({
      responsibilityKey: SPECIAL_PROCESS_DECISION_RESPONSIBILITY_KEY,
      variant: "default",
      roleKey: "sales",
      userId: requiredUser("delegate"),
      updatedBy: requiredUser("admin"),
    });

    auth = new Map();
    for (const [index, username] of [
      "admin",
      "delegate",
      "operator",
      "viewer",
    ].entries()) {
      auth.set(username, await login(username, 20 + index));
    }
  });

  afterAll(async () => {
    await app.close();
  });

  function requiredUser(username: string) {
    const id = userIds.get(username);
    if (!id) throw new Error(`Expected ${username}`);
    return id;
  }

  function requiredAuth(username: string) {
    const value = auth.get(username);
    if (!value) throw new Error(`Expected ${username} authentication`);
    return value;
  }

  async function login(username: string, address: number) {
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      remoteAddress: `127.0.3.${address}`,
      payload: { username, password: "correct-password" },
    });
    expect(response.statusCode).toBe(200);
    return authCookies(response.headers["set-cookie"]);
  }

  async function createAndActivate() {
    const admin = requiredAuth("admin");
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/purchase-orders",
      headers: {
        cookie: admin.cookie,
        "x-csrf-token": admin.csrf,
      },
      payload: poInput,
    });
    expect(created.statusCode).toBe(201);
    const purchaseOrder = created.json();

    const activated = await app.inject({
      method: "POST",
      url: `/api/v1/purchase-orders/${purchaseOrder.id}/workflow/activate`,
      headers: {
        cookie: admin.cookie,
        "x-csrf-token": admin.csrf,
      },
      payload: { expectedRowVersion: purchaseOrder.rowVersion },
    });
    expect(activated.statusCode).toBe(201);
    return purchaseOrder;
  }

  it("keeps viewer accounts readable but blocks every tested write and admin route", async () => {
    await createAndActivate();
    const viewer = requiredAuth("viewer");

    const purchaseOrders = await app.inject({
      method: "GET",
      url: "/api/v1/purchase-orders?limit=1",
      headers: { cookie: viewer.cookie },
    });
    expect(purchaseOrders.statusCode).toBe(200);
    expect(purchaseOrders.json().total).toBe(1);

    const tasks = await app.inject({
      method: "GET",
      url: "/api/v1/workflow-tasks?bucket=all",
      headers: { cookie: viewer.cookie },
    });
    expect(tasks.statusCode).toBe(200);

    const createPurchaseOrder = await app.inject({
      method: "POST",
      url: "/api/v1/purchase-orders",
      headers: {
        cookie: viewer.cookie,
        "x-csrf-token": viewer.csrf,
      },
      payload: poInput,
    });
    expect(createPurchaseOrder.statusCode).toBe(403);
    expect(createPurchaseOrder.json().code).toBe("FORBIDDEN");

    const updateProgress = await app.inject({
      method: "PATCH",
      url: "/api/v1/workflow-tasks/00000000-0000-4000-8000-000000000999/fields/test",
      headers: {
        cookie: viewer.cookie,
        "x-csrf-token": viewer.csrf,
      },
      payload: { kind: "value", value: "x", expectedVersion: 0 },
    });
    expect(updateProgress.statusCode).toBe(403);
    expect(updateProgress.json().code).toBe("FORBIDDEN");

    const administration = await app.inject({
      method: "GET",
      url: "/api/v1/workflow/special-process-delegate",
      headers: { cookie: viewer.cookie },
    });
    expect(administration.statusCode).toBe(403);
    expect(administration.json().code).toBe("FORBIDDEN");
  });

  it("reserves trade-profile mutations for administrators", async () => {
    const delegate = requiredAuth("delegate");
    const profilePayload = {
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
    };
    const readable = await app.inject({
      method: "GET",
      url: "/api/v1/trade-profiles?kind=company",
      headers: { cookie: delegate.cookie },
    });
    expect(readable.statusCode).toBe(200);

    const forbidden = await app.inject({
      method: "POST",
      url: "/api/v1/trade-profiles",
      headers: {
        cookie: delegate.cookie,
        "x-csrf-token": delegate.csrf,
      },
      payload: profilePayload,
    });
    expect(forbidden.statusCode).toBe(403);
    expect(forbidden.json().code).toBe("FORBIDDEN");

    const admin = requiredAuth("admin");
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/trade-profiles",
      headers: { cookie: admin.cookie, "x-csrf-token": admin.csrf },
      payload: profilePayload,
    });
    expect(created.statusCode).toBe(201);
  });

  it("allows both administrators and the assigned delegate to decide special processes", async () => {
    const purchaseOrder = await createAndActivate();

    for (const [username, expected] of [
      ["admin", true],
      ["delegate", true],
      ["operator", false],
      ["viewer", false],
    ] as const) {
      const response = await app.inject({
        method: "GET",
        url: `/api/v1/purchase-orders/${purchaseOrder.id}/progress`,
        headers: { cookie: requiredAuth(username).cookie },
      });
      expect(response.statusCode).toBe(200);
      expect(response.json().canDecideSpecialProcess).toBe(expected);
    }

    const admin = requiredAuth("admin");
    const adminDecision = await app.inject({
      method: "PUT",
      url: `/api/v1/purchase-orders/${purchaseOrder.id}/special-process-decision`,
      headers: {
        cookie: admin.cookie,
        "x-csrf-token": admin.csrf,
      },
      payload: {
        expectedVersion: 0,
        frontRequired: true,
        backRequired: false,
        reason: "管理员确认需要特殊工序",
      },
    });
    expect(adminDecision.statusCode).toBe(200);
    expect(adminDecision.json()).toMatchObject({
      required: true,
      frontRequired: true,
      backRequired: true,
      version: 1,
      decidedBy: requiredUser("admin"),
    });

    const delegate = requiredAuth("delegate");
    const delegateDecision = await app.inject({
      method: "PUT",
      url: `/api/v1/purchase-orders/${purchaseOrder.id}/special-process-decision`,
      headers: {
        cookie: delegate.cookie,
        "x-csrf-token": delegate.csrf,
      },
      payload: {
        expectedVersion: 1,
        frontRequired: false,
        backRequired: false,
        reason: "指定负责人复核后确认不需要",
      },
    });
    expect(delegateDecision.statusCode).toBe(200);
    expect(delegateDecision.json()).toMatchObject({
      required: false,
      frontRequired: false,
      backRequired: false,
      version: 2,
      decidedBy: requiredUser("delegate"),
    });

    const operator = requiredAuth("operator");
    const forbidden = await app.inject({
      method: "PUT",
      url: `/api/v1/purchase-orders/${purchaseOrder.id}/special-process-decision`,
      headers: {
        cookie: operator.cookie,
        "x-csrf-token": operator.csrf,
      },
      payload: {
        expectedVersion: 2,
        frontRequired: true,
        backRequired: true,
        reason: "无授权人员尝试修改",
      },
    });
    expect(forbidden.statusCode).toBe(403);
    expect(forbidden.json().code).toBe("FORBIDDEN");
  });
});
