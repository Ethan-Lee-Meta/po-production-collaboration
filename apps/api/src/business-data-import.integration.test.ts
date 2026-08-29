import {
  createDatabase,
  type DatabaseConnection,
  migrateDatabase,
  schema,
  seedCustomers,
  seedWorkflowV3,
} from "@po-flow/database";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { seedRoleMatrix } from "./auth/role-matrix.js";
import { importBusinessData } from "./business-data-import.js";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

const document = {
  version: 1,
  purchaseOrders: [
    {
      customerCode: "WALLIS",
      poNumber: "FORMAL-PO-001",
      customerStyle: "STYLE-001",
      descriptionZh: "针织上衣",
      colorZh: "藏青",
      destinationCountry: "GB",
      currency: "USD",
      unitPrice: 12.34,
      orderedQuantity: 1_000,
      orderDate: "2026-08-29",
      exFactoryDate: "2026-10-15",
    },
  ],
} as const;

describeWithDatabase("formal business data import", () => {
  let connection: DatabaseConnection;

  beforeAll(async () => {
    connection = createDatabase(testDatabaseUrl as string, 4);
    await migrateDatabase(connection.db);
  });

  beforeEach(async () => {
    await connection.client.unsafe(
      'TRUNCATE TABLE "users", "customers", "roles", "workflow_templates", "audit_events" CASCADE',
    );
    await seedRoleMatrix(connection.db);
    await seedCustomers(connection.db);
    await seedWorkflowV3(connection.db);
    const [administrator] = await connection.db
      .insert(schema.users)
      .values({
        displayName: "Formal Import Administrator",
        passwordHash: "unused-in-test",
        username: "formal-import-admin",
      })
      .returning({ id: schema.users.id });
    const [role] = await connection.db
      .select({ id: schema.roles.id })
      .from(schema.roles)
      .where(eq(schema.roles.key, "administrator"));
    if (!administrator || !role) throw new Error("Expected administrator role");
    await connection.db
      .insert(schema.userRoles)
      .values({ userId: administrator.id, roleId: role.id });
  });

  afterAll(async () => connection.close());

  it("dry-runs, creates formal records, activates workflow, and is idempotent", async () => {
    const dryRun = await importBusinessData(connection.db, document, {
      apply: false,
      operatorUsername: "formal-import-admin",
      reason: "dry-run",
    });
    expect(dryRun.summary).toEqual({
      activate: 0,
      conflict: 0,
      create: 1,
      unchanged: 0,
    });
    expect(await connection.db.select().from(schema.purchaseOrders)).toEqual(
      [],
    );

    await importBusinessData(connection.db, document, {
      apply: true,
      operatorUsername: "formal-import-admin",
      reason: "Approved formal order initialization",
    });
    const [purchaseOrder] = await connection.db
      .select()
      .from(schema.purchaseOrders);
    expect(purchaseOrder).toMatchObject({
      poNumber: "FORMAL-PO-001",
      state: "active",
    });
    expect(
      await connection.db.select().from(schema.purchaseOrderWorkflowSnapshots),
    ).toHaveLength(1);
    expect(
      await connection.db
        .select()
        .from(schema.auditEvents)
        .where(eq(schema.auditEvents.action, "business_data.imported")),
    ).toHaveLength(1);

    const repeated = await importBusinessData(connection.db, document, {
      apply: true,
      operatorUsername: "formal-import-admin",
      reason: "Idempotence verification",
    });
    expect(repeated.summary.unchanged).toBe(1);
    expect(
      await connection.db.select().from(schema.purchaseOrders),
    ).toHaveLength(1);
  });

  it("fails closed when a formal record conflicts", async () => {
    await importBusinessData(connection.db, document, {
      apply: true,
      operatorUsername: "formal-import-admin",
      reason: "Initial approved import",
    });
    await expect(
      importBusinessData(
        connection.db,
        {
          ...document,
          purchaseOrders: [
            { ...document.purchaseOrders[0], orderedQuantity: 2_000 },
          ],
        },
        {
          apply: true,
          operatorUsername: "formal-import-admin",
          reason: "Conflicting import must not overwrite",
        },
      ),
    ).rejects.toThrow("no changes were applied");
    expect(
      (await connection.db.select().from(schema.purchaseOrders))[0]
        ?.orderedQuantity,
    ).toBe(1_000);
  });
});
