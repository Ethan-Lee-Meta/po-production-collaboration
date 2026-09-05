import {
  createDatabase,
  type DatabaseConnection,
  migrateDatabase,
  schema,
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
  let loginAttempt = 0;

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
      'TRUNCATE TABLE "users", "roles", "audit_events", "wechat_miniapp_invitations", "wechat_miniapp_identities" CASCADE',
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

    loginAttempt += 1;
    const login = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      remoteAddress: `127.0.5.${loginAttempt}`,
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
    const nicknameUpdated = await app.inject({
      method: "PUT",
      url: "/api/v1/account/miniapp-profile",
      headers: {
        authorization: `Bearer ${token}`,
        "x-client-kind": "miniapp",
      },
      payload: { wechatNickname: "  阿甲  " },
    });
    expect(nicknameUpdated.statusCode).toBe(200);
    expect(nicknameUpdated.json()).toEqual({ wechatNickname: "阿甲" });

    const profile = await app.inject({
      method: "GET",
      url: "/api/v1/account/miniapp-profile",
      headers: {
        authorization: `Bearer ${token}`,
        "x-client-kind": "miniapp",
      },
    });
    expect(profile.statusCode).toBe(200);
    expect(profile.json()).toMatchObject({
      bindingCode: first.json().bindingCode,
      wechatNickname: "阿甲",
    });

    const listWithNickname = await app.inject({
      method: "GET",
      url: "/api/v1/admin/miniapp-identities",
      headers: { cookie: adminAuth.cookie },
    });
    expect(
      listWithNickname
        .json()
        .identities.find(
          (candidate: { id: string }) => candidate.id === identity.id,
        ),
    ).toMatchObject({ wechatNickname: "阿甲" });

    const assignedArchiveAttempt = await app.inject({
      method: "DELETE",
      url: `/api/v1/admin/miniapp-identities/${identity.id}`,
      headers: {
        cookie: adminAuth.cookie,
        "x-csrf-token": adminAuth.csrf,
      },
    });
    expect(assignedArchiveAttempt.statusCode).toBe(409);
    expect(assignedArchiveAttempt.json()).toMatchObject({
      code: "CONFLICT",
    });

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

    const archived = await app.inject({
      method: "DELETE",
      url: `/api/v1/admin/miniapp-identities/${identity.id}`,
      headers: {
        cookie: adminAuth.cookie,
        "x-csrf-token": adminAuth.csrf,
      },
    });
    expect(archived.statusCode).toBe(204);

    const afterArchive = await app.inject({
      method: "GET",
      url: "/api/v1/admin/miniapp-identities",
      headers: { cookie: adminAuth.cookie },
    });
    expect(
      afterArchive
        .json()
        .identities.some(
          (candidate: { id: string }) => candidate.id === identity.id,
        ),
    ).toBe(false);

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
    const restoredList = await app.inject({
      method: "GET",
      url: "/api/v1/admin/miniapp-identities",
      headers: { cookie: adminAuth.cookie },
    });
    expect(
      restoredList
        .json()
        .identities.find(
          (candidate: { id: string }) => candidate.id === identity.id,
        ),
    ).toMatchObject({ wechatNickname: "阿甲", userId: null });

    const auditActions = await connection.db
      .select({ action: schema.auditEvents.action })
      .from(schema.auditEvents);
    expect(auditActions.map(({ action }) => action)).toEqual(
      expect.arrayContaining([
        "miniapp_identity.nickname_updated",
        "miniapp_identity.archived",
        "miniapp_identity.restored",
      ]),
    );
  });

  it("lets web admins assign roles directly and miniapp admins continue assigning without system escalation", async () => {
    const managerPending = await app.inject({
      method: "POST",
      url: "/api/v1/auth/miniapp/wechat",
      headers: { "x-client-kind": "miniapp" },
      payload: { code: "manager-code" },
    });
    const workerPending = await app.inject({
      method: "POST",
      url: "/api/v1/auth/miniapp/wechat",
      headers: { "x-client-kind": "miniapp" },
      payload: { code: "worker-code" },
    });
    expect(managerPending.statusCode).toBe(202);
    expect(workerPending.statusCode).toBe(202);

    const pendingList = await app.inject({
      method: "GET",
      url: "/api/v1/admin/miniapp-identities",
      headers: { cookie: adminAuth.cookie },
    });
    const managerIdentity = pendingList
      .json()
      .identities.find(
        (identity: { bindingCode: string }) =>
          identity.bindingCode === managerPending.json().bindingCode,
      );
    const workerIdentity = pendingList
      .json()
      .identities.find(
        (identity: { bindingCode: string }) =>
          identity.bindingCode === workerPending.json().bindingCode,
      );
    expect(managerIdentity).toBeTruthy();
    expect(workerIdentity).toBeTruthy();
    expect(pendingList.json().roles).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: "miniapp_administrator" }),
      ]),
    );
    expect(pendingList.json().roles).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: "administrator" }),
      ]),
    );
    const webAdminSystemRoleAttempt = await app.inject({
      method: "PUT",
      url: `/api/v1/admin/miniapp-identities/${workerIdentity.id}/assignment`,
      headers: {
        cookie: adminAuth.cookie,
        "x-csrf-token": adminAuth.csrf,
      },
      payload: {
        displayName: "微信系统管理员",
        roleKeys: ["administrator"],
      },
    });
    expect(webAdminSystemRoleAttempt.statusCode).toBe(403);

    const managerAssigned = await app.inject({
      method: "PUT",
      url: `/api/v1/admin/miniapp-identities/${managerIdentity.id}/assignment`,
      headers: {
        cookie: adminAuth.cookie,
        "x-csrf-token": adminAuth.csrf,
      },
      payload: {
        displayName: "小程序管理员甲",
        roleKeys: ["miniapp_administrator"],
      },
    });
    expect(managerAssigned.statusCode).toBe(200);
    expect(managerAssigned.json()).toMatchObject({
      roleKeys: ["miniapp_administrator"],
      userDisplayName: "小程序管理员甲",
      username: expect.stringMatching(/^wxid_[0-9a-f]{32}$/),
    });

    const managerLogin = await app.inject({
      method: "POST",
      url: "/api/v1/auth/miniapp/wechat",
      headers: { "x-client-kind": "miniapp" },
      payload: { code: "manager-code" },
    });
    expect(managerLogin.statusCode).toBe(200);
    expect(managerLogin.json().user).toMatchObject({
      displayName: "小程序管理员甲",
      roles: ["miniapp_administrator"],
      permissions: expect.arrayContaining(["miniapp.identity.manage"]),
    });
    const managerToken = managerLogin.json().accessToken as string;

    const managerList = await app.inject({
      method: "GET",
      url: "/api/v1/admin/miniapp-identities",
      headers: {
        authorization: `Bearer ${managerToken}`,
        "x-client-kind": "miniapp",
      },
    });
    expect(managerList.statusCode).toBe(200);
    expect(managerList.json().users).toEqual([]);
    expect(managerList.json().roles).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: "administrator" }),
      ]),
    );

    const managerInvitation = await app.inject({
      method: "POST",
      url: "/api/v1/admin/miniapp-identities/invitations",
      headers: {
        authorization: `Bearer ${managerToken}`,
        "x-client-kind": "miniapp",
      },
      payload: {
        displayName: "小程序邀请用户",
        roleKeys: ["viewer"],
      },
    });
    expect(managerInvitation.statusCode).toBe(200);
    expect(managerInvitation.json().invitation).not.toHaveProperty("expiresAt");

    const managerRevokedInvitation = await app.inject({
      method: "DELETE",
      url: `/api/v1/admin/miniapp-identities/invitations/${managerInvitation.json().invitation.id}`,
      headers: {
        authorization: `Bearer ${managerToken}`,
        "x-client-kind": "miniapp",
      },
    });
    expect(managerRevokedInvitation.statusCode).toBe(200);
    expect(managerRevokedInvitation.json().revokedAt).toEqual(
      expect.any(String),
    );

    const forbiddenEscalation = await app.inject({
      method: "PUT",
      url: `/api/v1/admin/miniapp-identities/${workerIdentity.id}/assignment`,
      headers: {
        authorization: `Bearer ${managerToken}`,
        "x-client-kind": "miniapp",
      },
      payload: {
        displayName: "越权用户",
        roleKeys: ["administrator"],
      },
    });
    expect(forbiddenEscalation.statusCode).toBe(403);

    const workerAssigned = await app.inject({
      method: "PUT",
      url: `/api/v1/admin/miniapp-identities/${workerIdentity.id}/assignment`,
      headers: {
        authorization: `Bearer ${managerToken}`,
        "x-client-kind": "miniapp",
      },
      payload: {
        displayName: "前整微信用户",
        roleKeys: ["front_finishing"],
      },
    });
    expect(workerAssigned.statusCode).toBe(200);
    expect(workerAssigned.json()).toMatchObject({
      roleKeys: ["front_finishing"],
      userDisplayName: "前整微信用户",
    });

    const workerLogin = await app.inject({
      method: "POST",
      url: "/api/v1/auth/miniapp/wechat",
      headers: { "x-client-kind": "miniapp" },
      payload: { code: "worker-code" },
    });
    expect(workerLogin.statusCode).toBe(200);
    expect(workerLogin.json().user).toMatchObject({
      displayName: "前整微信用户",
      roles: ["front_finishing"],
    });

    const workerToken = workerLogin.json().accessToken as string;
    const workerUnassigned = await app.inject({
      method: "PUT",
      url: `/api/v1/admin/miniapp-identities/${workerIdentity.id}/assignment`,
      headers: {
        authorization: `Bearer ${managerToken}`,
        "x-client-kind": "miniapp",
      },
      payload: { displayName: null, roleKeys: [] },
    });
    expect(workerUnassigned.statusCode).toBe(200);
    expect(workerUnassigned.json()).toMatchObject({
      roleKeys: [],
      userId: null,
    });

    const revokedWorkerSession = await app.inject({
      method: "GET",
      url: "/api/v1/auth/session",
      headers: {
        authorization: `Bearer ${workerToken}`,
        "x-client-kind": "miniapp",
      },
    });
    expect(revokedWorkerSession.statusCode).toBe(401);

    const workerAfterUnassign = await app.inject({
      method: "POST",
      url: "/api/v1/auth/miniapp/wechat",
      headers: { "x-client-kind": "miniapp" },
      payload: { code: "worker-code" },
    });
    expect(workerAfterUnassign.statusCode).toBe(202);

    const legacyBinding = await app.inject({
      method: "PUT",
      url: `/api/v1/admin/miniapp-identities/${workerIdentity.id}/binding`,
      headers: {
        authorization: `Bearer ${managerToken}`,
        "x-client-kind": "miniapp",
      },
      payload: { userId: employeeId },
    });
    expect(legacyBinding.statusCode).toBe(403);
  });

  it("creates one-time invitations that assign roles and rejects reuse or revocation", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/admin/miniapp-identities/invitations",
      headers: {
        cookie: adminAuth.cookie,
        "x-csrf-token": adminAuth.csrf,
      },
      payload: {
        displayName: "受邀前整",
        roleKeys: ["front_finishing"],
      },
    });
    expect(created.statusCode).toBe(200);
    expect(created.json().invitation).not.toHaveProperty("expiresAt");
    expect(created.json()).toMatchObject({
      invitation: {
        claimedAt: null,
        displayName: "受邀前整",
        roleKeys: ["front_finishing"],
      },
      invitationToken: expect.stringMatching(/^[A-Za-z0-9_-]{24}$/),
      fallbackUrl: expect.stringMatching(
        /^http:\/\/127\.0\.0\.1:4173\/invite\//,
      ),
      miniappPath: expect.stringMatching(/^pages\/login\/index\?invite=/),
      miniProgramCodeDataUrl: null,
      urlLink: null,
      warnings: expect.arrayContaining([expect.any(String)]),
    });
    const invitationToken = created.json().invitationToken as string;

    const claimed = await app.inject({
      method: "POST",
      url: "/api/v1/auth/miniapp/wechat",
      headers: { "x-client-kind": "miniapp" },
      payload: { code: "invited-worker", invitationToken },
    });
    expect(claimed.statusCode).toBe(200);
    expect(claimed.json()).toMatchObject({
      status: "authenticated",
      user: {
        displayName: "受邀前整",
        roles: ["front_finishing"],
      },
    });

    const reused = await app.inject({
      method: "POST",
      url: "/api/v1/auth/miniapp/wechat",
      headers: { "x-client-kind": "miniapp" },
      payload: { code: "other-worker", invitationToken },
    });
    expect(reused.statusCode).toBe(410);
    expect(reused.json()).toMatchObject({
      code: "MINIAPP_INVITATION_INVALID",
    });

    const second = await app.inject({
      method: "POST",
      url: "/api/v1/admin/miniapp-identities/invitations",
      headers: {
        cookie: adminAuth.cookie,
        "x-csrf-token": adminAuth.csrf,
      },
      payload: {
        displayName: "撤销邀请",
        roleKeys: ["viewer"],
      },
    });
    expect(second.statusCode).toBe(200);
    const revoked = await app.inject({
      method: "DELETE",
      url: `/api/v1/admin/miniapp-identities/invitations/${second.json().invitation.id}`,
      headers: {
        cookie: adminAuth.cookie,
        "x-csrf-token": adminAuth.csrf,
      },
    });
    expect(revoked.statusCode).toBe(200);
    expect(revoked.json().revokedAt).toEqual(expect.any(String));

    const revokedClaim = await app.inject({
      method: "POST",
      url: "/api/v1/auth/miniapp/wechat",
      headers: { "x-client-kind": "miniapp" },
      payload: {
        code: "revoked-worker",
        invitationToken: second.json().invitationToken,
      },
    });
    expect(revokedClaim.statusCode).toBe(410);

    const list = await app.inject({
      method: "GET",
      url: "/api/v1/admin/miniapp-identities",
      headers: { cookie: adminAuth.cookie },
    });
    expect(list.statusCode).toBe(200);
    expect(list.json().invitations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: created.json().invitation.id,
          claimedAt: expect.any(String),
          claimedByIdentityId: expect.any(String),
        }),
        expect.objectContaining({
          id: second.json().invitation.id,
          revokedAt: expect.any(String),
        }),
      ]),
    );
  });

  it("rotates an active invitation so only the newly generated link can be claimed", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/admin/miniapp-identities/invitations",
      headers: {
        cookie: adminAuth.cookie,
        "x-csrf-token": adminAuth.csrf,
      },
      payload: {
        displayName: "轮换邀请",
        roleKeys: ["viewer"],
      },
    });
    expect(created.statusCode).toBe(200);
    const oldToken = created.json().invitationToken as string;

    const regenerated = await app.inject({
      method: "POST",
      url: `/api/v1/admin/miniapp-identities/invitations/${created.json().invitation.id}/regenerate`,
      headers: {
        cookie: adminAuth.cookie,
        "x-csrf-token": adminAuth.csrf,
      },
    });
    expect(regenerated.statusCode).toBe(200);
    expect(regenerated.json()).toMatchObject({
      invitation: { id: created.json().invitation.id },
      invitationToken: expect.stringMatching(/^[A-Za-z0-9_-]{24}$/),
      fallbackUrl: expect.stringContaining("/invite/"),
    });
    const newToken = regenerated.json().invitationToken as string;
    expect(newToken).not.toBe(oldToken);

    const oldClaim = await app.inject({
      method: "POST",
      url: "/api/v1/auth/miniapp/wechat",
      headers: { "x-client-kind": "miniapp" },
      payload: { code: "old-link-user", invitationToken: oldToken },
    });
    expect(oldClaim.statusCode).toBe(410);

    const newClaim = await app.inject({
      method: "POST",
      url: "/api/v1/auth/miniapp/wechat",
      headers: { "x-client-kind": "miniapp" },
      payload: { code: "new-link-user", invitationToken: newToken },
    });
    expect(newClaim.statusCode).toBe(200);
    expect(newClaim.json().user).toMatchObject({
      displayName: "轮换邀请",
      roles: ["viewer"],
    });

    const claimedRegeneration = await app.inject({
      method: "POST",
      url: `/api/v1/admin/miniapp-identities/invitations/${created.json().invitation.id}/regenerate`,
      headers: {
        cookie: adminAuth.cookie,
        "x-csrf-token": adminAuth.csrf,
      },
    });
    expect(claimedRegeneration.statusCode).toBe(409);
    expect(claimedRegeneration.json()).toMatchObject({
      code: "CONFLICT",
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
      remoteAddress: "127.0.6.1",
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
