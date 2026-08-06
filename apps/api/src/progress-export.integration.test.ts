import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import {
  createDatabase,
  type DatabaseConnection,
  DocumentRepository,
  migrateDatabase,
  schema,
  seedCustomers,
  seedDocumentTemplates,
  seedWorkflowV3,
} from "@po-flow/database";
import { LocalFileStorage } from "@po-flow/file-storage";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { buildApp } from "./app.js";
import { hashPassword } from "./auth/password.js";
import { ROLE_MATRIX, seedRoleMatrix } from "./auth/role-matrix.js";
import type { AppConfig } from "./config.js";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;
const wallisId = "10000000-0000-4000-8000-000000000001";

function authCookies(setCookie: string | string[] | undefined) {
  const pairs = (Array.isArray(setCookie) ? setCookie : [setCookie]).flatMap(
    (value) => value?.split(";", 1)[0] ?? [],
  );
  const csrf = pairs
    .find((pair) => pair.startsWith("po_csrf="))
    ?.slice("po_csrf=".length);
  if (!csrf) throw new Error("Expected authentication cookies");
  return { cookie: pairs.join("; "), csrf };
}

describeWithDatabase("filter-driven progress export API", () => {
  let app: FastifyInstance;
  let auth: { cookie: string; csrf: string };
  let connection: DatabaseConnection;
  let storageRoot: string;

  beforeAll(async () => {
    storageRoot = await mkdtemp(
      path.join(tmpdir(), "po-flow-progress-export-"),
    );
    connection = createDatabase(testDatabaseUrl as string, 4);
    await migrateDatabase(connection.db);
    const config: AppConfig = {
      nodeEnv: "test",
      logLevel: "silent",
      host: "127.0.0.1",
      port: 8080,
      databaseUrl: testDatabaseUrl ?? "postgresql://unused",
      storageRoot,
      publicOrigin: "http://127.0.0.1:4173",
      sessionCookieSecure: false,
      sessionTtlHours: 8,
      rolePreviewEnabled: false,
      uploadMaxBytes: 25 * 1024 * 1024,
    };
    const storage = new LocalFileStorage(storageRoot);
    await storage.initialize();
    app = await buildApp({
      config,
      databaseConnection: connection,
      fileStorage: storage,
    });
  });

  beforeEach(async () => {
    await connection.client.unsafe(
      'TRUNCATE TABLE "users", "roles", "customers", "audit_events", "jobs", "purchase_orders", "document_templates", "workflow_templates" CASCADE',
    );
    await seedRoleMatrix(connection.db);
    await seedCustomers(connection.db);
    await seedDocumentTemplates(connection.db);
    await seedWorkflowV3(connection.db);

    const [user] = await connection.db
      .insert(schema.users)
      .values({
        username: "admin",
        displayName: "管理员",
        passwordHash: await hashPassword("correct-password"),
      })
      .returning({ id: schema.users.id });
    const role = ROLE_MATRIX.find(({ key }) => key === "administrator");
    if (!user || !role) throw new Error("Administrator setup failed");
    await connection.db.insert(schema.userRoles).values({
      roleId: role.id,
      userId: user.id,
    });

    const login = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      remoteAddress: `127.0.7.${Math.floor(Math.random() * 200) + 1}`,
      payload: { password: "correct-password", username: "admin" },
    });
    auth = authCookies(login.headers["set-cookie"]);
  });

  afterAll(async () => {
    await app.close();
    await connection.close();
    await rm(storageRoot, { force: true, recursive: true });
  });

  async function createAndActivate(poNumber: string, exFactoryDate: string) {
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/purchase-orders",
      headers: { cookie: auth.cookie, "x-csrf-token": auth.csrf },
      payload: {
        customerId: wallisId,
        poNumber,
        customerStyle: `STYLE-${poNumber}`,
        descriptionZh: "长款开衫",
        colorZh: "藏青色",
        destinationCountry: "GB",
        freightMethodZh: "海运",
        orderedQuantity: 251,
        orderDate: "2026-07-01",
        exFactoryDate,
      },
    });
    expect(created.statusCode).toBe(201);
    const purchaseOrder = created.json() as { id: string; rowVersion: number };
    const activated = await app.inject({
      method: "POST",
      url: `/api/v1/purchase-orders/${purchaseOrder.id}/workflow/activate`,
      headers: { cookie: auth.cookie, "x-csrf-token": auth.csrf },
      payload: { expectedRowVersion: purchaseOrder.rowVersion },
    });
    expect(activated.statusCode).toBe(201);
    return purchaseOrder.id;
  }

  it("resolves all matching PO ids on the server and freezes the applied filters", async () => {
    const matchingId = await createAndActivate("MATCH-PO-100", "2026-09-01");
    await createAndActivate("OTHER-PO-200", "2026-10-01");

    const queued = await app.inject({
      method: "POST",
      url: "/api/v1/documents/progress",
      headers: { cookie: auth.cookie, "x-csrf-token": auth.csrf },
      payload: {
        filters: {
          bucket: "all",
          customerId: wallisId,
          exFactoryDateFrom: "2026-08-01",
          exFactoryDateTo: "2026-09-30",
          keyword: "MATCH",
          purchaseOrderState: "active",
        },
        templateKey: "internal-progress-v1",
      },
    });

    expect(queued.statusCode).toBe(202);
    expect(queued.json()).toMatchObject({
      filters: {
        bucket: "all",
        customerId: wallisId,
        exFactoryDateFrom: "2026-08-01",
        exFactoryDateTo: "2026-09-30",
        keyword: "MATCH",
        purchaseOrderState: "active",
        selectionMode: "server_filters",
        taskScope: "all",
      },
      state: "queued",
      templateKey: "internal-progress-v1",
      validationResult: { purchaseOrderCount: 1 },
    });

    const batchId = queued.json().id as string;
    const generation = await new DocumentRepository(
      connection.db,
    ).loadGeneration(batchId);
    expect(generation.purchaseOrders.map(({ id }) => id)).toEqual([matchingId]);
  });

  it("rejects a filter with no matching PO instead of exporting browser state", async () => {
    await createAndActivate("EXISTING-PO", "2026-09-01");
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/documents/progress",
      headers: { cookie: auth.cookie, "x-csrf-token": auth.csrf },
      payload: {
        filters: { bucket: "all", keyword: "NOT-FOUND" },
        templateKey: "internal-progress-v1",
      },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({
      code: "DOCUMENT_SELECTION_INVALID",
    });
  });
});
