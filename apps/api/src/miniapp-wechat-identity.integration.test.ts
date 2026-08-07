import {
  createDatabase,
  migrateDatabase,
  schema,
  type DatabaseConnection,
} from "@po-flow/database";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { buildApp } from "./app.js";
import { hashPassword } from "./auth/password.js";
import { ROLE_MATRIX, seedRoleMatrix } from "./auth/role-matrix.js";
import type { WechatMiniappCodeExchange } from "./auth/wechat-miniapp.js";
import type { AppConfig } from "./config.js";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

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
  wechatMiniappAppId: "wx0123456789abcdef",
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

const exchange: WechatMiniappCodeExchange = {
  async exchange(code) {
    return { openid: `openid-${code}` };
  },
};

describeWithDatabase("formal WeChat miniapp identity flow", () => {
  let connection: DatabaseConnection;
  let app: FastifyInstance;
  let adminAuth: { cookie: string; csrf: string };
  let employeeId: string;

  beforeAll(async () => {
    connection = createDatabase(testDatabaseUrl as string, 4);
    await migrateDatabase(connection.db);
    app = await buildApp({
      config,
      databaseConnection: connection,
      wechatMiniappCodeExchange: exchange,
    });
  });

  beforeEach(async () => {
    await connection.client.unsafe(
      'TRUNCATE TABLE "users", "roles", "audit_events", "wechat_miniapp_identities" CASCADE',
    );
    await seedRoleMatrix(connection.db);

    const passwordHash = await hashPassword("correct-password");
    const [admin, employee, viewer] = await connection.db
      .insert(schema.users)
      .values([
        {
          username: "admin",
          displayName: "管理员",
          passwordHash,
        },
        {
          username: "front-a",
          displayName: "前整甲",
          passwordHash,
        },
        {
          username: "viewer",
          displayName: "只读用户",
          passwordHash,
        },
      ])
      .returning({ id: schema.users.id, username: schema.users.username });
    if (!admin || !employee || !viewer) throw new Error("User seed failed");
    employeeId = employee.id;

    const administrator = ROLE_MATRIX.find(
      ({ key }) => key === "administrator",
    );
    const frontFinishing = ROLE_MATRIX.find(
      ({ key }) => key === "front_finishing",
    );
    const viewerRole = ROLE_MATRIX.find(({ key }) => key === "viewer");
    if (!administrator || !frontFinishing || !viewerRole) {
      throw new Error("Role seed failed");
    }
    await connection.db.insert(schema.userRoles).values([
      { roleId: administrator.id, userId: admin.id },
      { roleId: frontFinishing.id, userId: employee.id },
      { roleId: viewerRole.id, userId: viewer.id },
    ]);

    const login = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      remoteAddress: "127.0.5.1",
      payload: { username: "admin", password: "correct-password" },
    });
    adminAuth = authCookies(login.headers["set-cookie"]);
  });

  afterAll(async () => {
    await app.close();
  });

  it("registers an unassigned identity, binds it, authenticates it and revokes it on unbind", async () => {
    const first = await app.inject({
      method: "POST",
      url: "/api/v1/auth/miniapp/wechat",
      headers: { "x-client-kind": "miniapp" },
      payload: { code: "employee-code" },
    });
    expect(first.statusCode).toBe(202);
    expect(first.json()).toMatchObject({
      status: "unassigned",
      bindingCode: expect.stringMatching(/^WX-[0-9A-F]{12}$/),
    });
    expect(JSON.stringify(first.json())).not.toContain("openid");

    const list = await app.inject({
      method: "GET",
      url: "/api/v1/admin/miniapp-identities",
      headers: { cookie: adminAuth.cookie },
    });
    expect(list.statusCode).toBe(200);
    expect(JSON.stringify(list.json())).not.toContain("openid");
    const identity = list.json().identities[0];
    expect(identity).toMatchObject({
      bindingCode: first.json().bindingCode,
      userId: null,
    });
    expect(list.json().users).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: employeeId, displayName: "前整甲" }),
      ]),
    );

    const assigned = await app.inject({
      method: "PUT",
      url: `/api/v1/admin/miniapp-identities/${identity.id}/binding`,
      headers: {
        cookie: adminAuth.cookie,
        "x-csrf-token": adminAuth.csrf,
      },
      payload: { userId: employeeId },
    });
    expect(assigned.statusCode).toBe(200);
    expect(assigned.json()).toMatchObject({
      userDisplayName: "前整甲",
      userId: employeeId,
      username: "front-a",
    });

    const authenticated = await app.inject({
      method: "POST",
      url: "/api/v1/auth/miniapp/wechat",
      headers: { "x-client-kind": "miniapp" },
      payload: { code: "employee-code" },
    });
    expect(authenticated.statusCode).toBe(200);
    expect(authenticated.json()).toMatchObject({
      status: "authenticated",
      accessToken: expect.any(String),
      user: {
        id: employeeId,
        displayName: "前整甲",
        roles: ["front_finishing"],
      },
    });

    const token = authenticated.json().accessToken as string;
    const sessionBeforeUnbind = await app.inject({
      method: "GET",
      url: "/api/v1/auth/session",
      headers: { authorization: `Bearer ${token}`, "x-client-kind": "miniapp" },
    });
    expect(sessionBeforeUnbind.statusCode).toBe(200);

    const unbound = await app.inject({
      method: "PUT",
      url: `/api/v1/admin/miniapp-identities/${identity.id}/binding`,
      headers: {
        cookie: adminAuth.cookie,
        "x-csrf-token": adminAuth.csrf,
      },
      payload: { userId: null },
    });
    expect(unbound.statusCode).toBe(200);
    expect(unbound.json().userId).toBeNull();

    const sessionAfterUnbind = await app.inject({
      method: "GET",
      url: "/api/v1/auth/session",
      headers: { authorization: `Bearer ${token}`, "x-client-kind": "miniapp" },
    });
    expect(sessionAfterUnbind.statusCode).toBe(401);

    const again = await app.inject({
      method: "POST",
      url: "/api/v1/auth/miniapp/wechat",
      headers: { "x-client-kind": "miniapp" },
      payload: { code: "employee-code" },
    });
    expect(again.statusCode).toBe(202);
    expect(again.json()).toMatchObject({
      status: "unassigned",
      bindingCode: first.json().bindingCode,
    });
  });

  it("does not register the legacy miniapp password endpoint in formal mode", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/auth/miniapp/login",
      payload: { username: "front-a", password: "correct-password" },
    });
    expect(response.statusCode).toBe(404);
  });

  it("blocks non-admin users from identity administration", async () => {
    const login = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      remoteAddress: "127.0.5.2",
      payload: { username: "viewer", password: "correct-password" },
    });
    const viewerAuth = authCookies(login.headers["set-cookie"]);
    const response = await app.inject({
      method: "GET",
      url: "/api/v1/admin/miniapp-identities",
      headers: { cookie: viewerAuth.cookie },
    });
    expect(response.statusCode).toBe(403);
  });
});
