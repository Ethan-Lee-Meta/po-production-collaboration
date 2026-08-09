import {
  createDatabase,
  type DatabaseConnection,
  migrateDatabase,
  schema,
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

function cookieJar(setCookie: string | string[] | undefined): {
  csrf: string;
  header: string;
} {
  const cookies: string[] = [];
  for (const value of Array.isArray(setCookie) ? setCookie : [setCookie]) {
    const pair = value?.split(";", 1)[0];
    if (pair) {
      cookies.push(pair);
    }
  }
  const csrf = cookies
    .find((cookie) => cookie.startsWith("po_csrf="))
    ?.slice("po_csrf=".length);
  if (!csrf) {
    throw new Error("Expected CSRF cookie");
  }
  return { csrf, header: cookies.join("; ") };
}

describeWithDatabase("authentication API", () => {
  let connection: DatabaseConnection;
  let app: FastifyInstance;

  beforeAll(async () => {
    connection = createDatabase(testDatabaseUrl as string, 4);
    await migrateDatabase(connection.db);
    app = await buildApp({ config, databaseConnection: connection });
  });

  beforeEach(async () => {
    await connection.client.unsafe(
      'TRUNCATE TABLE "users", "roles", "audit_events", "login_throttle_buckets" CASCADE',
    );
    await seedRoleMatrix(connection.db);
  });

  afterAll(async () => {
    await app.close();
  });

  async function createUser(options?: {
    mustChangePassword?: boolean;
    role?: (typeof ROLE_MATRIX)[number]["key"];
    state?: "active" | "disabled";
    username?: string;
  }): Promise<string> {
    const username = options?.username ?? "admin";
    const [user] = await connection.db
      .insert(schema.users)
      .values({
        username,
        displayName: "测试用户",
        passwordHash: await hashPassword("correct-password"),
        mustChangePassword: options?.mustChangePassword ?? false,
        state: options?.state ?? "active",
      })
      .returning({ id: schema.users.id });
    const roleDefinition = ROLE_MATRIX.find(
      ({ key }) => key === (options?.role ?? "administrator"),
    );
    if (!user || !roleDefinition) {
      throw new Error("Test identity setup failed");
    }
    await connection.db.insert(schema.userRoles).values({
      userId: user.id,
      roleId: roleDefinition.id,
    });
    return user.id;
  }

  async function login(remoteAddress = "127.0.0.10") {
    return app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      remoteAddress,
      payload: { username: "admin", password: "correct-password" },
    });
  }

  it("creates a database session and returns the effective permissions", async () => {
    await createUser();
    const response = await login();
    const cookies = cookieJar(response.headers["set-cookie"]);

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      user: {
        username: "admin",
        roles: ["administrator"],
        permissions: expect.arrayContaining(["system.admin", "po.write"]),
      },
    });

    const sessionResponse = await app.inject({
      method: "GET",
      url: "/api/v1/auth/session",
      headers: { cookie: cookies.header },
    });
    expect(sessionResponse.statusCode).toBe(200);
    expect(sessionResponse.json().user.username).toBe("admin");
  });

  it("uses an eight-hour standard session when rememberMe is omitted", async () => {
    await createUser();
    const before = Date.now();
    const response = await login("127.0.0.18");
    const [session] = await connection.db.select().from(schema.sessions);

    expect(response.statusCode).toBe(200);
    expect(session?.kind).toBe("standard");
    expect(session?.expiresAt.getTime()).toBeGreaterThanOrEqual(
      before + 8 * 60 * 60 * 1_000,
    );
    expect(session?.expiresAt.getTime()).toBeLessThanOrEqual(
      Date.now() + 8 * 60 * 60 * 1_000,
    );
  });

  it("creates a thirty-day remembered web session with persistent cookies", async () => {
    await createUser();
    const before = Date.now();
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      remoteAddress: "127.0.0.19",
      payload: {
        username: "admin",
        password: "correct-password",
        rememberMe: true,
      },
    });
    const [session] = await connection.db.select().from(schema.sessions);

    expect(response.statusCode).toBe(200);
    expect(session?.kind).toBe("remembered");
    expect(session?.expiresAt.getTime()).toBeGreaterThanOrEqual(
      before + 30 * 24 * 60 * 60 * 1_000,
    );
    expect(session?.expiresAt.getTime()).toBeLessThanOrEqual(
      Date.now() + 30 * 24 * 60 * 60 * 1_000,
    );
    const setCookie = response.headers["set-cookie"];
    expect(JSON.stringify(setCookie)).toMatch(/Max-Age=(259199[89]|2592000)/);
  });

  it("persists username throttling across requests from different IPs", async () => {
    await createUser();
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const failed = await app.inject({
        method: "POST",
        url: "/api/v1/auth/login",
        remoteAddress: `198.51.100.${attempt + 1}`,
        payload: { username: "admin", password: "wrong-password" },
      });
      expect(failed.statusCode).toBe(401);
    }

    const blocked = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      remoteAddress: "198.51.100.100",
      payload: { username: "admin", password: "correct-password" },
    });
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json()).toMatchObject({ code: "RATE_LIMITED" });
  });

  it("uses the same generic rejection for invalid and disabled accounts", async () => {
    await createUser({ state: "disabled" });
    const disabled = await login("127.0.0.11");
    const missing = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      remoteAddress: "127.0.0.12",
      payload: { username: "unknown", password: "correct-password" },
    });

    expect(disabled.statusCode).toBe(401);
    expect(missing.statusCode).toBe(401);
    expect(disabled.json().detail).toBe(missing.json().detail);
    expect(disabled.body).not.toContain("disabled");
  });

  it("rejects expired sessions", async () => {
    await createUser();
    const loginResponse = await login("127.0.0.13");
    const cookies = cookieJar(loginResponse.headers["set-cookie"]);
    await connection.db
      .update(schema.sessions)
      .set({ expiresAt: new Date(Date.now() - 1_000) });

    const response = await app.inject({
      method: "GET",
      url: "/api/v1/auth/session",
      headers: { cookie: cookies.header },
    });
    expect(response.statusCode).toBe(401);
    expect(response.json().code).toBe("UNAUTHORIZED");
  });

  it("requires CSRF on logout and revokes the session", async () => {
    await createUser();
    const loginResponse = await login("127.0.0.14");
    const cookies = cookieJar(loginResponse.headers["set-cookie"]);

    const missingCsrf = await app.inject({
      method: "POST",
      url: "/api/v1/auth/logout",
      headers: { cookie: cookies.header },
    });
    expect(missingCsrf.statusCode).toBe(403);
    expect(missingCsrf.json().code).toBe("CSRF_INVALID");

    const logout = await app.inject({
      method: "POST",
      url: "/api/v1/auth/logout",
      headers: {
        cookie: cookies.header,
        "x-csrf-token": cookies.csrf,
      },
    });
    expect(logout.statusCode).toBe(204);

    const afterLogout = await app.inject({
      method: "GET",
      url: "/api/v1/auth/session",
      headers: { cookie: cookies.header },
    });
    expect(afterLogout.statusCode).toBe(401);
  });

  it("keeps legacy miniapp bearer login only for role-preview mode", async () => {
    await createUser({ role: "front_finishing" });
    const previewConnection = createDatabase(testDatabaseUrl as string, 4);
    const previewApp = await buildApp({
      config: { ...config, rolePreviewEnabled: true },
      databaseConnection: previewConnection,
    });

    try {
      const loginResponse = await previewApp.inject({
        method: "POST",
        url: "/api/v1/auth/miniapp/login",
        remoteAddress: "127.0.0.17",
        payload: { username: "admin", password: "correct-password" },
      });
      expect(loginResponse.statusCode).toBe(200);
      expect(loginResponse.json()).toMatchObject({
        accessToken: expect.any(String),
        user: { roles: ["front_finishing"] },
      });
      expect(loginResponse.headers["set-cookie"]).toBeUndefined();

      const authorization = `Bearer ${loginResponse.json().accessToken}`;
      const sessionResponse = await previewApp.inject({
        method: "GET",
        url: "/api/v1/auth/session",
        headers: { authorization },
      });
      expect(sessionResponse.statusCode).toBe(200);

      const logoutResponse = await previewApp.inject({
        method: "POST",
        url: "/api/v1/auth/logout",
        headers: { authorization },
      });
      expect(logoutResponse.statusCode).toBe(204);
    } finally {
      await previewApp.close();
    }
  });

  it("lets an administrator preview a forced-change workflow identity", async () => {
    await createUser();
    const targetUserId = await createUser({
      mustChangePassword: true,
      role: "front_finishing",
      username: "preview-target",
    });
    const previewConnection = createDatabase(testDatabaseUrl as string, 4);
    const previewApp = await buildApp({
      config: { ...config, rolePreviewEnabled: true },
      databaseConnection: previewConnection,
    });

    try {
      const loginResponse = await previewApp.inject({
        method: "POST",
        url: "/api/v1/auth/miniapp/login",
        payload: { username: "admin", password: "correct-password" },
      });
      expect(loginResponse.statusCode).toBe(200);

      const previewResponse = await previewApp.inject({
        method: "POST",
        url: "/api/v1/auth/miniapp/test-session",
        headers: {
          authorization: `Bearer ${loginResponse.json().accessToken}`,
        },
        payload: { userId: targetUserId },
      });
      expect(previewResponse.statusCode).toBe(200);
      expect(previewResponse.json().user).toMatchObject({
        mustChangePassword: false,
        roles: ["front_finishing"],
      });

      const tasksResponse = await previewApp.inject({
        method: "GET",
        url: "/api/v1/workflow-tasks?scope=mine&bucket=ready",
        headers: {
          authorization: `Bearer ${previewResponse.json().accessToken}`,
        },
      });
      expect(tasksResponse.statusCode).toBe(200);

      const disabledPreviewResponse = await app.inject({
        method: "GET",
        url: "/api/v1/auth/session",
        headers: {
          authorization: `Bearer ${previewResponse.json().accessToken}`,
        },
      });
      expect(disabledPreviewResponse.statusCode).toBe(401);
    } finally {
      await previewApp.close();
    }
  });

  it("rate limits the forwarded client IP only through a trusted proxy", async () => {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const response = await app.inject({
        method: "POST",
        url: "/api/v1/auth/login",
        remoteAddress: "127.0.0.1",
        headers: { "x-forwarded-for": "203.0.113.15" },
        payload: { username: "unknown", password: "wrong-password" },
      });
      expect(response.statusCode).toBe(401);
    }
    const blocked = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      remoteAddress: "127.0.0.1",
      headers: { "x-forwarded-for": "203.0.113.15" },
      payload: { username: "unknown", password: "wrong-password" },
    });
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json().code).toBe("RATE_LIMITED");

    const otherClient = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      remoteAddress: "127.0.0.1",
      headers: { "x-forwarded-for": "203.0.113.16" },
      payload: { username: "unknown", password: "wrong-password" },
    });
    expect(otherClient.statusCode).toBe(401);
  });

  it("does not accept a forwarded client IP from an untrusted direct source", async () => {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const response = await app.inject({
        method: "POST",
        url: "/api/v1/auth/login",
        remoteAddress: "198.18.0.1",
        headers: { "x-forwarded-for": `203.0.113.${20 + attempt}` },
        payload: { username: "unknown", password: "wrong-password" },
      });
      expect(response.statusCode).toBe(401);
    }
    const blocked = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      remoteAddress: "198.18.0.1",
      headers: { "x-forwarded-for": "203.0.113.99" },
      payload: { username: "unknown", password: "wrong-password" },
    });
    expect(blocked.statusCode).toBe(429);
  });

  it("records successful authentication without storing raw tokens", async () => {
    const userId = await createUser();
    const response = await login("127.0.0.16");
    const [session] = await connection.db.select().from(schema.sessions);
    const events = await connection.db
      .select({ action: schema.auditEvents.action })
      .from(schema.auditEvents)
      .where(eq(schema.auditEvents.actorId, userId));

    expect(session?.tokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(session?.csrfTokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(response.body).not.toContain(session?.tokenHash ?? "not-present");
    expect(events).toContainEqual({ action: "auth.login_succeeded" });
  });
});
