import {
  CustomerMasterDataRepository,
  createDatabase,
  type DatabaseConnection,
  migrateDatabase,
  schema,
  seedCustomers,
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
  const pairs = (Array.isArray(setCookie) ? setCookie : [setCookie])
    .map((value) => value?.split(";", 1)[0])
    .filter((value): value is string => Boolean(value));
  const csrf = pairs
    .find((pair) => pair.startsWith("po_csrf="))
    ?.slice("po_csrf=".length);
  if (!csrf) throw new Error("Expected authentication cookies");
  return { cookie: pairs.join("; "), csrf };
}

describeWithDatabase("customer master data API", () => {
  let app: FastifyInstance;
  let connection: DatabaseConnection;
  let admin: { cookie: string; csrf: string };
  let viewer: { cookie: string; csrf: string };
  let administratorId: string;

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
    const inserted = await connection.db
      .insert(schema.users)
      .values([
        {
          displayName: "Local Administrator",
          passwordHash,
          username: "admin",
        },
        { displayName: "Read Only", passwordHash, username: "viewer" },
      ])
      .returning({ id: schema.users.id, username: schema.users.username });
    const adminUser = inserted.find(({ username }) => username === "admin");
    const viewerUser = inserted.find(({ username }) => username === "viewer");
    const adminRole = ROLE_MATRIX.find(({ key }) => key === "administrator");
    const viewerRole = ROLE_MATRIX.find(({ key }) => key === "viewer");
    if (!adminUser || !viewerUser || !adminRole || !viewerRole) {
      throw new Error("Expected customer master users and roles");
    }
    administratorId = adminUser.id;
    await connection.db.insert(schema.userRoles).values([
      { roleId: adminRole.id, userId: adminUser.id },
      { roleId: viewerRole.id, userId: viewerUser.id },
    ]);
    admin = await login("admin", 31);
    viewer = await login("viewer", 32);
  });

  afterAll(async () => {
    await app.close();
  });

  async function login(username: string, address: number) {
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      remoteAddress: `127.0.7.${address}`,
      payload: { password: "correct-password", username },
    });
    expect(response.statusCode).toBe(200);
    return authCookies(response.headers["set-cookie"]);
  }

  function profilePayload(overrides: Record<string, unknown> = {}) {
    return {
      active: true,
      customerId: wallisId,
      data: {
        legalName: "Wallis Retail Ltd",
        address: "49-51 Dale Street\nManchester",
        countryCode: "GB",
      },
      isDefault: true,
      kind: "customer",
      reason: "建立客户开票资料",
      ...overrides,
    };
  }

  it("serves summaries and a complete administrator workspace", async () => {
    const created = await app.inject({
      method: "POST",
      url: `/api/v1/customers/${wallisId}/profiles`,
      headers: { cookie: admin.cookie, "x-csrf-token": admin.csrf },
      payload: profilePayload(),
    });
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({
      active: true,
      isDefault: true,
      kind: "customer",
      version: 1,
    });

    const customerList = await app.inject({
      method: "GET",
      url: "/api/v1/customers",
      headers: { cookie: admin.cookie },
    });
    expect(customerList.statusCode).toBe(200);
    expect(
      customerList
        .json()
        .items.find(({ id }: { id: string }) => id === wallisId),
    ).toMatchObject({
      pendingCandidateCount: 0,
      profileCount: 1,
    });

    const workspace = await app.inject({
      method: "GET",
      url: `/api/v1/customers/${wallisId}/workspace`,
      headers: { cookie: viewer.cookie },
    });
    expect(workspace.statusCode).toBe(200);
    expect(workspace.json()).toMatchObject({
      candidates: [],
      customer: { id: wallisId, profileCount: 1 },
      profiles: [{ id: created.json().id }],
    });
    expect(workspace.json().history[0]).toMatchObject({
      action: "trade_profile.created",
      actorName: "Local Administrator",
    });
  });

  it("blocks non-admin writes and returns useful optimistic conflicts", async () => {
    const forbidden = await app.inject({
      method: "POST",
      url: `/api/v1/customers/${wallisId}/profiles`,
      headers: { cookie: viewer.cookie, "x-csrf-token": viewer.csrf },
      payload: profilePayload(),
    });
    expect(forbidden.statusCode).toBe(403);
    expect(forbidden.json().code).toBe("FORBIDDEN");

    const missingCsrf = await app.inject({
      method: "POST",
      url: `/api/v1/customers/${wallisId}/profiles`,
      headers: { cookie: admin.cookie },
      payload: profilePayload(),
    });
    expect(missingCsrf.statusCode).toBe(403);
    expect(missingCsrf.json().code).toBe("CSRF_INVALID");

    const bankData = await app.inject({
      method: "POST",
      url: `/api/v1/customers/${wallisId}/profiles`,
      headers: { cookie: admin.cookie, "x-csrf-token": admin.csrf },
      payload: profilePayload({
        data: {
          address: "Manchester",
          bankAccountNumber: "not-customer-data",
          countryCode: "GB",
          legalName: "Wallis Retail Ltd",
        },
      }),
    });
    expect(bankData.statusCode).toBe(400);

    const created = await app.inject({
      method: "POST",
      url: `/api/v1/customers/${wallisId}/profiles`,
      headers: { cookie: admin.cookie, "x-csrf-token": admin.csrf },
      payload: profilePayload(),
    });
    expect(created.statusCode).toBe(201);
    const updatePayload = {
      active: true,
      data: created.json().data,
      expectedVersion: 1,
      isDefault: true,
      reason: "更新开票联系人",
    };
    const updated = await app.inject({
      method: "PUT",
      url: `/api/v1/customers/${wallisId}/profiles/${created.json().id}`,
      headers: { cookie: admin.cookie, "x-csrf-token": admin.csrf },
      payload: updatePayload,
    });
    expect(updated.statusCode).toBe(200);
    const conflict = await app.inject({
      method: "PUT",
      url: `/api/v1/customers/${wallisId}/profiles/${created.json().id}`,
      headers: { cookie: admin.cookie, "x-csrf-token": admin.csrf },
      payload: updatePayload,
    });
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json()).toMatchObject({
      code: "CONFLICT",
      meta: { currentVersion: 2 },
    });
  });

  it("assigns and accepts source-backed candidates only after admin review", async () => {
    const repository = new CustomerMasterDataRepository(connection.db);
    const candidate = await repository.recordCandidate({
      confidence: 0.98,
      customerCode: "WALLIS",
      fieldSources: [
        {
          confidence: 0.98,
          key: "legalName",
          page: 1,
          sourceText: "Wallis Retail Ltd",
        },
      ],
      proposedData: {
        address: "49-51 Dale Street, Manchester",
        countryCode: "GB",
        legalName: "Wallis Retail Ltd",
      },
      role: "customer",
    });

    const viewerList = await app.inject({
      method: "GET",
      url: "/api/v1/customer-profile-candidates/unassigned",
      headers: { cookie: viewer.cookie },
    });
    expect(viewerList.statusCode).toBe(403);
    const adminList = await app.inject({
      method: "GET",
      url: "/api/v1/customer-profile-candidates/unassigned",
      headers: { cookie: admin.cookie },
    });
    expect(adminList.statusCode).toBe(200);
    expect(adminList.json().items).toMatchObject([{ id: candidate.id }]);

    const assigned = await app.inject({
      method: "POST",
      url: `/api/v1/customer-profile-candidates/${candidate.id}/decision`,
      headers: { cookie: admin.cookie, "x-csrf-token": admin.csrf },
      payload: {
        action: "assign",
        customerId: wallisId,
        expectedCandidateVersion: 1,
        reason: "确认候选归属 Wallis",
      },
    });
    expect(assigned.statusCode).toBe(200);
    expect(assigned.json().candidate).toMatchObject({
      customerId: wallisId,
      status: "pending",
      version: 2,
    });

    const accepted = await app.inject({
      method: "POST",
      url: `/api/v1/customer-profile-candidates/${candidate.id}/decision`,
      headers: { cookie: admin.cookie, "x-csrf-token": admin.csrf },
      payload: {
        action: "accept",
        customerId: wallisId,
        expectedCandidateVersion: 2,
        isDefault: true,
        reason: "来源与客户资料核对无误",
      },
    });
    expect(accepted.statusCode).toBe(200);
    expect(accepted.json()).toMatchObject({
      candidate: { status: "accepted" },
      profile: { isDefault: true, kind: "customer" },
    });

    const audit = await connection.db
      .select({ actorId: schema.auditEvents.actorId })
      .from(schema.auditEvents)
      .where(eq(schema.auditEvents.entityId, candidate.id));
    expect(audit.every(({ actorId }) => actorId === administratorId)).toBe(
      true,
    );
  });
});
