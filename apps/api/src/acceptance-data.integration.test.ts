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

import { initializeAcceptanceData } from "./acceptance-data.js";
import { seedRoleMatrix } from "./auth/role-matrix.js";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

describeWithDatabase("production acceptance data initialization", () => {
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
        displayName: "Acceptance Administrator",
        passwordHash: "unused-in-test",
        username: "acceptance-admin",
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

  it("creates removable POs, activates real workflows, and is idempotent", async () => {
    const dryRun = await initializeAcceptanceData(connection.db, {
      apply: false,
      operatorUsername: "acceptance-admin",
      reason: "dry-run",
    });
    expect(dryRun.summary).toEqual({
      activate: 0,
      conflict: 0,
      create: 3,
      unchanged: 0,
    });

    await initializeAcceptanceData(connection.db, {
      apply: true,
      operatorUsername: "acceptance-admin",
      reason: "Initialize miniapp acceptance data",
    });
    const purchaseOrders = await connection.db
      .select()
      .from(schema.purchaseOrders);
    expect(purchaseOrders).toHaveLength(3);
    expect(
      purchaseOrders.every(({ extraData }) => extraData.isTest === true),
    ).toBe(true);
    expect(
      await connection.db.select().from(schema.purchaseOrderWorkflowSnapshots),
    ).toHaveLength(3);
    expect(
      await connection.db
        .select()
        .from(schema.auditEvents)
        .where(eq(schema.auditEvents.action, "acceptance_data.initialized")),
    ).toHaveLength(3);

    const repeated = await initializeAcceptanceData(connection.db, {
      apply: true,
      operatorUsername: "acceptance-admin",
      reason: "Verify idempotence",
    });
    expect(repeated.summary.unchanged).toBe(3);
    expect(
      await connection.db.select().from(schema.purchaseOrders),
    ).toHaveLength(3);
  });

  it("repairs an identical acceptance PO whose workflow is missing", async () => {
    await initializeAcceptanceData(connection.db, {
      apply: true,
      operatorUsername: "acceptance-admin",
      reason: "Initialize recovery case",
    });
    const [purchaseOrder] = await connection.db
      .select({ id: schema.purchaseOrders.id })
      .from(schema.purchaseOrders)
      .where(eq(schema.purchaseOrders.poNumber, "ACCEPTANCE-WALLIS-001"));
    if (!purchaseOrder) throw new Error("Expected acceptance PO");
    await connection.db
      .delete(schema.statusValues)
      .where(eq(schema.statusValues.purchaseOrderId, purchaseOrder.id));
    await connection.db
      .delete(schema.purchaseOrderStageTasks)
      .where(
        eq(schema.purchaseOrderStageTasks.purchaseOrderId, purchaseOrder.id),
      );
    await connection.db
      .delete(schema.purchaseOrderWorkflowSnapshots)
      .where(
        eq(
          schema.purchaseOrderWorkflowSnapshots.purchaseOrderId,
          purchaseOrder.id,
        ),
      );

    const dryRun = await initializeAcceptanceData(connection.db, {
      apply: false,
      operatorUsername: "acceptance-admin",
      reason: "dry-run",
    });
    expect(dryRun.summary.activate).toBe(1);
    await initializeAcceptanceData(connection.db, {
      apply: true,
      operatorUsername: "acceptance-admin",
      reason: "Repair missing acceptance workflow",
    });
    expect(
      await connection.db
        .select()
        .from(schema.purchaseOrderWorkflowSnapshots)
        .where(
          eq(
            schema.purchaseOrderWorkflowSnapshots.purchaseOrderId,
            purchaseOrder.id,
          ),
        ),
    ).toHaveLength(1);
  });
});
