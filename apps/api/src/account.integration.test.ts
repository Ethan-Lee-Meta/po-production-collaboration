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

describeWithDatabase("account lifecycle API", () => {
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

  async function createUser(options: {
    mustChangePassword?: boolean;
    role: (typeof ROLE_MATRIX)[number]["key"];
    state?: "active" | "disabled";
    username: string;
  }): Promise<string> {
    const [user] = await connection.db
      .insert(schema.users)
      .values({
        username: options.username,
        displayName: options.username,
        passwordHash: await hashPassword("correct-password9"),
        mustChangePassword: options.mustChangePassword ?? false,
        state: options.state ?? "active",
      })
      .returning({ id: schema.users.id });
    const role = ROLE_MATRIX.find(({ key }) => key === options.role);
    if (!user || !role) throw new Error("Test identity setup failed");
    await connection.db
      .insert(schema.userRoles)
      .values({ userId: user.id, roleId: role.id });
    return user.id;
  }

  async function login(
    username: string,
    address: number,
    password = "correct-password9",
  ) {
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      remoteAddress: `127.0.4.${address}`,
      payload: { username, password },
    });
    return {
      response,
      ...(response.statusCode === 200
        ? authCookies(response.headers["set-cookie"])
        : {}),
    };
  }

  it("changes the current password, audits it, and revokes every session", async () => {
    const userId = await createUser({ role: "viewer", username: "viewer" });
    const signedIn = await login("viewer", 10);
    expect(signedIn.response.statusCode).toBe(200);

    const changed = await app.inject({
      method: "PUT",
      url: "/api/v1/account/password",
      headers: {
        cookie: signedIn.cookie,
        "x-csrf-token": signedIn.csrf,
      },
      payload: {
        currentPassword: "correct-password9",
        newPassword: "new-secure-password8",
      },
    });
    expect(changed.statusCode).toBe(204);

    const oldSession = await app.inject({
      method: "GET",
      url: "/api/v1/auth/session",
      headers: { cookie: signedIn.cookie },
    });
    expect(oldSession.statusCode).toBe(401);
    expect((await login("viewer", 11)).response.statusCode).toBe(401);
    expect(
      (await login("viewer", 12, "new-secure-password8")).response.statusCode,
    ).toBe(200);

    const events = await connection.db
      .select({ action: schema.auditEvents.action })
      .from(schema.auditEvents)
      .where(eq(schema.auditEvents.actorId, userId));
    expect(events).toContainEqual({ action: "identity.password_changed" });
  });

  it("allows only session, logout, and password change until a forced change is complete", async () => {
    await createUser({
      mustChangePassword: true,
      role: "viewer",
      username: "first-login",
    });
    const signedIn = await login("first-login", 20);
    expect(signedIn.response.json().user.mustChangePassword).toBe(true);

    const session = await app.inject({
      method: "GET",
      url: "/api/v1/auth/session",
      headers: { cookie: signedIn.cookie },
    });
    expect(session.statusCode).toBe(200);

    const blocked = await app.inject({
      method: "GET",
      url: "/api/v1/customers",
      headers: { cookie: signedIn.cookie },
    });
    expect(blocked.statusCode).toBe(403);
    expect(blocked.json().code).toBe("PASSWORD_CHANGE_REQUIRED");
  });

  it("requires password reconfirmation for administrator account actions", async () => {
    await createUser({ role: "administrator", username: "admin" });
    const viewerId = await createUser({ role: "viewer", username: "viewer" });
    const admin = await login("admin", 30);

    const rejected = await app.inject({
      method: "PUT",
      url: `/api/v1/admin/users/${viewerId}/state`,
      headers: { cookie: admin.cookie, "x-csrf-token": admin.csrf },
      payload: {
        currentPassword: "wrong-password",
        reason: "测试管理员确认",
        state: "disabled",
      },
    });
    expect(rejected.statusCode).toBe(401);

    const disabled = await app.inject({
      method: "PUT",
      url: `/api/v1/admin/users/${viewerId}/state`,
      headers: { cookie: admin.cookie, "x-csrf-token": admin.csrf },
      payload: {
        currentPassword: "correct-password9",
        reason: "人员暂时离岗",
        state: "disabled",
      },
    });
    expect(disabled.statusCode).toBe(200);
    expect(disabled.json().state).toBe("disabled");

    const enabled = await app.inject({
      method: "PUT",
      url: `/api/v1/admin/users/${viewerId}/state`,
      headers: { cookie: admin.cookie, "x-csrf-token": admin.csrf },
      payload: {
        currentPassword: "correct-password9",
        reason: "人员重新返岗",
        state: "active",
      },
    });
    expect(enabled.statusCode).toBe(200);
    expect(enabled.json().state).toBe("active");

    const viewer = await login("viewer", 31);
    expect(viewer.response.statusCode).toBe(200);
    const revoked = await app.inject({
      method: "POST",
      url: `/api/v1/admin/users/${viewerId}/revoke-sessions`,
      headers: { cookie: admin.cookie, "x-csrf-token": admin.csrf },
      payload: {
        currentPassword: "correct-password9",
        reason: "终止遗留登录设备",
      },
    });
    expect(revoked.statusCode).toBe(204);
    expect(
      (
        await app.inject({
          method: "GET",
          url: "/api/v1/auth/session",
          headers: { cookie: viewer.cookie },
        })
      ).statusCode,
    ).toBe(401);
  });

  it("resets a password once and marks the target for a forced change", async () => {
    await createUser({ role: "administrator", username: "admin" });
    const viewerId = await createUser({ role: "viewer", username: "viewer" });
    const admin = await login("admin", 40);

    const reset = await app.inject({
      method: "POST",
      url: `/api/v1/admin/users/${viewerId}/reset-password`,
      headers: { cookie: admin.cookie, "x-csrf-token": admin.csrf },
      payload: {
        currentPassword: "correct-password9",
        reason: "用户忘记密码",
      },
    });
    expect(reset.statusCode).toBe(200);
    const temporaryPassword = reset.json().temporaryPassword as string;
    expect(temporaryPassword).toMatch(/^Tmp9-/);

    const target = await login("viewer", 41, temporaryPassword);
    expect(target.response.statusCode).toBe(200);
    expect(target.response.json().user.mustChangePassword).toBe(true);
    const audits = await connection.db
      .select({ newValue: schema.auditEvents.newValue })
      .from(schema.auditEvents)
      .where(eq(schema.auditEvents.action, "identity.password_reset"));
    expect(JSON.stringify(audits)).not.toContain(temporaryPassword);
  });

  it("prevents disabling the last active administrator", async () => {
    const adminId = await createUser({
      role: "administrator",
      username: "admin",
    });
    const admin = await login("admin", 50);
    const response = await app.inject({
      method: "PUT",
      url: `/api/v1/admin/users/${adminId}/state`,
      headers: { cookie: admin.cookie, "x-csrf-token": admin.csrf },
      payload: {
        currentPassword: "correct-password9",
        reason: "测试最后管理员保护",
        state: "disabled",
      },
    });

    expect(response.statusCode).toBe(409);
    expect(response.json().code).toBe("CONFLICT");
  });
});
