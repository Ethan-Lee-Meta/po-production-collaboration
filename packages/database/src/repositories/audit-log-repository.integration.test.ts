import {
  SPECIAL_PROCESS_DECISION_RESPONSIBILITY_KEY,
  V3_RESPONSIBILITIES,
} from "@po-flow/contracts";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createDatabase, type DatabaseConnection } from "../client.js";
import { migrateDatabase } from "../migration.js";
import { customers, purchaseOrders, users } from "../schema/index.js";
import { seedWorkflowV3 } from "../seeds/workflow-v3.js";
import { AuditLogRepository } from "./audit-log-repository.js";
import { ProgressRepository } from "./progress-repository.js";
import { WorkflowRepository } from "./workflow-repository.js";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

describeWithDatabase("AuditLogRepository", () => {
  let connection: DatabaseConnection;
  let repository: AuditLogRepository;
  let progress: ProgressRepository;
  let workflows: WorkflowRepository;
  let people: Map<string, string>;
  let purchaseOrderId: string;

  beforeAll(async () => {
    connection = createDatabase(testDatabaseUrl as string, 4);
    await migrateDatabase(connection.db);
    repository = new AuditLogRepository(connection.db);
    progress = new ProgressRepository(connection.db);
    workflows = new WorkflowRepository(connection.db);
  });

  beforeEach(async () => {
    await connection.client.unsafe(
      'TRUNCATE TABLE "users", "customers", "workflow_templates" CASCADE',
    );
    await seedWorkflowV3(connection.db);
    const insertedUsers = await connection.db
      .insert(users)
      .values(
        V3_RESPONSIBILITIES.map((responsibility) => ({
          username: responsibility.key,
          displayName: responsibility.person,
          passwordHash: "test-only",
        })),
      )
      .returning({ id: users.id, username: users.username });
    people = new Map(insertedUsers.map((user) => [user.username, user.id]));

    for (const responsibility of V3_RESPONSIBILITIES) {
      if (responsibility.key === "jeven") continue;
      await workflows.assignResponsibility({
        responsibilityKey: responsibility.key,
        variant: responsibility.variant,
        roleKey: responsibility.roleKey,
        userId: personId(responsibility.key),
        updatedBy: personId("jeven"),
      });
    }
    await workflows.assignResponsibility({
      responsibilityKey: SPECIAL_PROCESS_DECISION_RESPONSIBILITY_KEY,
      variant: "default",
      roleKey: "sales",
      userId: personId("liu_liang"),
      updatedBy: personId("jeven"),
    });

    const [customer] = await connection.db
      .insert(customers)
      .values({ code: "AUDIT_TEST", name: "审计测试客户" })
      .returning({ id: customers.id });
    if (!customer) throw new Error("Expected audit test customer");
    const [purchaseOrder] = await connection.db
      .insert(purchaseOrders)
      .values({
        customerId: customer.id,
        poNumber: "AUDIT-PO-001",
        batchNumber: "K101",
        customerStyle: "AUDIT-STYLE",
        descriptionZh: "审计测试款",
        colorZh: "测试色",
        destinationCountry: "GB",
        freightMethodZh: "海运",
        orderedQuantity: 100,
        orderDate: "2026-08-09",
        exFactoryDate: "2026-10-01",
        state: "active",
        createdBy: personId("jeven"),
      })
      .returning();
    if (!purchaseOrder) throw new Error("Expected audit test PO");
    purchaseOrderId = purchaseOrder.id;
    await workflows.activatePurchaseOrder(
      purchaseOrder.id,
      purchaseOrder.rowVersion,
      actor("jeven", "web"),
    );
    const productionTask = await workflows.findPurchaseOrderProgress(
      purchaseOrder.id,
    );
    const task = productionTask?.tasks.find(
      ({ stageKey }) => stageKey === "production_order",
    );
    if (!task) throw new Error("Expected production order task");
    await progress.updateField(
      task.id,
      "production_order_opened_at",
      {
        expectedVersion: 0,
        kind: "value",
        value: "2026-08-09 09:30",
      },
      actor("liu_liang", "miniapp"),
    );
  });

  afterAll(async () => {
    await connection.close();
  });

  function personId(key: string): string {
    const id = people.get(key);
    if (!id) throw new Error(`Expected person ${key}`);
    return id;
  }

  function actor(key: string, sourceClient: string) {
    const roleKey = V3_RESPONSIBILITIES.find(
      (entry) => entry.key === key,
    )?.roleKey;
    if (!roleKey) throw new Error(`Missing audit test role for ${key}`);
    return {
      id: personId(key),
      roleKeys: [roleKey],
      canWrite: true,
      isAdmin: roleKey === "administrator",
      requestId: `audit-test-${key}`,
      sourceClient,
    };
  }

  it("merges high-level audit events with node status updates", async () => {
    const page = await repository.listPurchaseOrderTimeline(purchaseOrderId);
    expect(page.items.map(({ action }) => action)).toEqual(
      expect.arrayContaining(["workflow.activated", "status.value_updated"]),
    );
    expect(
      page.items.find(({ action }) => action === "status.value_updated"),
    ).toMatchObject({
      actorName: "刘良",
      eventSource: "status",
      fieldKey: "production_order_opened_at",
      purchaseOrderId,
      sourceClient: "miniapp",
      stageKey: "production_order",
    });
    expect(JSON.stringify(page.items)).not.toContain("oldValue");
    expect(JSON.stringify(page.items)).not.toContain("newValue");
  });

  it("filters across both sources and paginates without duplicates", async () => {
    const miniapp = await repository.list({
      keyword: "AUDIT-PO-001",
      limit: 10,
      sourceClient: "miniapp",
    });
    expect(miniapp.total).toBe(1);
    expect(miniapp.items[0]).toMatchObject({
      action: "status.value_updated",
      actorName: "刘良",
    });

    const first = await repository.list({ limit: 1, purchaseOrderId });
    expect(first.items).toHaveLength(1);
    expect(first.nextCursor).not.toBeNull();
    const second = await repository.list({
      cursor: first.nextCursor ?? undefined,
      limit: 10,
      purchaseOrderId,
    });
    expect(
      new Set([...first.items, ...second.items].map(({ id }) => id)).size,
    ).toBe(first.items.length + second.items.length);
    expect(
      [...first.items, ...second.items].map(({ action }) => action),
    ).toEqual(
      expect.arrayContaining(["workflow.activated", "status.value_updated"]),
    );
  });
});
