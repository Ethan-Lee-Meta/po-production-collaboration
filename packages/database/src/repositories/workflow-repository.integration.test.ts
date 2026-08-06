import { V3_FACTORY_FIELD_KEYS, V3_RESPONSIBILITIES } from "@po-flow/contracts";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createDatabase, type DatabaseConnection } from "../client.js";
import { migrateDatabase } from "../migration.js";
import {
  customers,
  purchaseOrderStageTasks,
  purchaseOrders,
  purchaseOrderWorkflowSnapshots,
  statusValues,
  users,
} from "../schema/index.js";
import { seedWorkflowV3 } from "../seeds/workflow-v3.js";
import {
  WorkflowActivationConflictError,
  WorkflowAlreadyActivatedError,
  WorkflowRepository,
} from "./workflow-repository.js";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

describeWithDatabase("WorkflowRepository", () => {
  let connection: DatabaseConnection;
  let repository: WorkflowRepository;
  let people: Map<string, string>;
  let customerId: string;

  beforeAll(async () => {
    connection = createDatabase(testDatabaseUrl as string, 4);
    await migrateDatabase(connection.db);
    repository = new WorkflowRepository(connection.db);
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

    const [customer] = await connection.db
      .insert(customers)
      .values({ code: "WALLIS", name: "Wallis" })
      .returning({ id: customers.id });
    if (!customer) {
      throw new Error("Expected test customer");
    }
    customerId = customer.id;

    for (const responsibility of V3_RESPONSIBILITIES) {
      if (responsibility.key === "jeven") {
        continue;
      }
      const userId = people.get(responsibility.key);
      const updatedBy = people.get("jeven");
      if (!userId || !updatedBy) {
        throw new Error("Expected responsibility users");
      }
      await repository.assignResponsibility({
        responsibilityKey: responsibility.key,
        variant: responsibility.variant,
        roleKey: responsibility.roleKey,
        userId,
        updatedBy,
      });
    }
  });

  afterAll(async () => {
    await connection.close();
  });

  async function createPurchaseOrder(batchNumber: string, poNumber: string) {
    const [purchaseOrder] = await connection.db
      .insert(purchaseOrders)
      .values({
        customerId,
        poNumber,
        batchNumber,
        customerStyle: `STYLE-${batchNumber}`,
        descriptionZh: "长款接缝开衫",
        colorZh: "黑色",
        destinationCountry: "GB",
        freightMethodZh: "海运",
        orderedQuantity: 1_000,
        orderDate: "2026-08-01",
        exFactoryDate: "2026-09-15",
        state: "active",
        createdBy: people.get("jeven"),
      })
      .returning();
    if (!purchaseOrder) {
      throw new Error("Expected test PO");
    }
    return purchaseOrder;
  }

  function actor() {
    const id = people.get("jeven");
    if (!id) {
      throw new Error("Expected Jeven test user");
    }
    return { id, requestId: "test-request", sourceClient: "test" };
  }

  it("activates the complete V3 snapshot and releases the first real task", async () => {
    const purchaseOrder = await createPurchaseOrder("K101", "PO-ODD");

    const result = await repository.activatePurchaseOrder(
      purchaseOrder.id,
      purchaseOrder.rowVersion,
      actor(),
    );

    expect(result).toMatchObject({
      batchVariant: "odd",
      taskCount: 13,
      fieldCount: 58,
      rowVersion: 2,
    });
    const snapshots = await connection.db
      .select()
      .from(purchaseOrderWorkflowSnapshots)
      .where(
        eq(purchaseOrderWorkflowSnapshots.purchaseOrderId, purchaseOrder.id),
      );
    const tasks = await connection.db
      .select()
      .from(purchaseOrderStageTasks)
      .where(eq(purchaseOrderStageTasks.purchaseOrderId, purchaseOrder.id));
    const fields = await connection.db
      .select()
      .from(statusValues)
      .where(eq(statusValues.purchaseOrderId, purchaseOrder.id));

    expect(snapshots).toHaveLength(1);
    expect(tasks).toHaveLength(13);
    expect(fields).toHaveLength(58);
    expect(tasks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          stageKey: "po_setup",
          state: "complete",
          releasedQuantity: 1_000,
          assigneeUserId: people.get("jeven"),
        }),
        expect.objectContaining({
          stageKey: "production_order",
          state: "ready",
          assigneeUserId: people.get("liu_liang"),
        }),
        expect.objectContaining({
          stageKey: "front_finishing",
          assignmentVariant: "odd",
          assigneeUserId: people.get("peng_jiawei"),
        }),
      ]),
    );
    expect(fields).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          fieldKey: "factory_number",
          value: "K101",
          state: "complete",
        }),
        expect.objectContaining({
          fieldKey: "production_order_opened_at",
          state: "ready",
        }),
      ]),
    );
  });

  it("uses batch parity and exposes only the active branch fields", async () => {
    const odd = await createPurchaseOrder("K101", "PO-ODD");
    const even = await createPurchaseOrder("K102", "PO-EVEN");
    await repository.activatePurchaseOrder(odd.id, odd.rowVersion, actor());
    await repository.activatePurchaseOrder(even.id, even.rowVersion, actor());

    const [oddTask] = await connection.db
      .select({ id: purchaseOrderStageTasks.id })
      .from(purchaseOrderStageTasks)
      .where(
        and(
          eq(purchaseOrderStageTasks.purchaseOrderId, odd.id),
          eq(purchaseOrderStageTasks.stageKey, "front_finishing"),
        ),
      );
    const [evenTask] = await connection.db
      .select({ id: purchaseOrderStageTasks.id })
      .from(purchaseOrderStageTasks)
      .where(
        and(
          eq(purchaseOrderStageTasks.purchaseOrderId, even.id),
          eq(purchaseOrderStageTasks.stageKey, "front_finishing"),
        ),
      );
    if (!oddTask || !evenTask) {
      throw new Error("Expected front-finishing tasks");
    }

    const oddDetail = await repository.findTaskById(
      oddTask.id,
      people.get("peng_jiawei") ?? "",
    );
    const evenDetail = await repository.findTaskById(
      evenTask.id,
      people.get("ke_xiaojun") ?? "",
    );
    expect(oddDetail?.fields.map((field) => field.column)).toEqual([
      "L",
      "M",
      "N",
      "O",
      "BB",
      "BC",
    ]);
    expect(evenDetail?.fields.map((field) => field.column)).toEqual([
      "P",
      "Q",
      "R",
      "S",
      "BD",
      "BE",
    ]);

    const pengWaiting = await repository.listTasksForUser(
      people.get("peng_jiawei") ?? "",
      { bucket: "waiting", limit: 100 },
    );
    expect(pengWaiting).toHaveLength(2);
    expect(pengWaiting.every((task) => task.poNumber === "PO-ODD")).toBe(true);
  });

  it("repairs legacy snapshots without changing recorded quantities", async () => {
    const purchaseOrder = await createPurchaseOrder("K101", "PO-LEGACY");
    await repository.activatePurchaseOrder(
      purchaseOrder.id,
      purchaseOrder.rowVersion,
      actor(),
    );
    const [snapshot] = await connection.db
      .select()
      .from(purchaseOrderWorkflowSnapshots)
      .where(
        eq(purchaseOrderWorkflowSnapshots.purchaseOrderId, purchaseOrder.id),
      );
    if (!snapshot) throw new Error("Expected workflow snapshot");
    const definition = snapshot.definition as {
      fields: Array<{ key: string }>;
      [key: string]: unknown;
    };
    await connection.db
      .update(purchaseOrderWorkflowSnapshots)
      .set({
        definition: {
          ...definition,
          fields: definition.fields.filter(
            (field) =>
              !V3_FACTORY_FIELD_KEYS.includes(
                field.key as (typeof V3_FACTORY_FIELD_KEYS)[number],
              ),
          ),
        },
      })
      .where(eq(purchaseOrderWorkflowSnapshots.id, snapshot.id));
    await connection.db
      .delete(statusValues)
      .where(
        and(
          eq(statusValues.workflowSnapshotId, snapshot.id),
          inArray(statusValues.fieldKey, [...V3_FACTORY_FIELD_KEYS]),
        ),
      );
    await connection.db
      .update(statusValues)
      .set({ numericValue: 480, value: 480, state: "partial" })
      .where(
        and(
          eq(statusValues.workflowSnapshotId, snapshot.id),
          eq(statusValues.fieldKey, "front_odd_knitting_quantity"),
        ),
      );

    await seedWorkflowV3(connection.db);

    const [repairedSnapshot] = await connection.db
      .select()
      .from(purchaseOrderWorkflowSnapshots)
      .where(eq(purchaseOrderWorkflowSnapshots.id, snapshot.id));
    const repairedDefinition = repairedSnapshot?.definition as
      | { fields: Array<{ key: string; label: string }> }
      | undefined;
    expect(
      V3_FACTORY_FIELD_KEYS.every((key) =>
        repairedDefinition?.fields.some((field) => field.key === key),
      ),
    ).toBe(true);
    expect(
      repairedDefinition?.fields.find(
        (field) => field.key === "front_odd_knitting_quantity",
      )?.label,
    ).toBe("织片数量");
    const repairedFactories = await connection.db
      .select()
      .from(statusValues)
      .where(
        and(
          eq(statusValues.workflowSnapshotId, snapshot.id),
          inArray(statusValues.fieldKey, [...V3_FACTORY_FIELD_KEYS]),
        ),
      );
    expect(repairedFactories).toHaveLength(V3_FACTORY_FIELD_KEYS.length);
    expect(repairedFactories.every((field) => field.value === null)).toBe(true);
    const [quantity] = await connection.db
      .select()
      .from(statusValues)
      .where(
        and(
          eq(statusValues.workflowSnapshotId, snapshot.id),
          eq(statusValues.fieldKey, "front_odd_knitting_quantity"),
        ),
      );
    expect(quantity).toMatchObject({ numericValue: 480, value: 480 });
  });

  it("rejects stale and repeated activation", async () => {
    const purchaseOrder = await createPurchaseOrder("K101", "PO-ODD");

    await expect(
      repository.activatePurchaseOrder(
        purchaseOrder.id,
        purchaseOrder.rowVersion + 1,
        actor(),
      ),
    ).rejects.toBeInstanceOf(WorkflowActivationConflictError);

    await repository.activatePurchaseOrder(
      purchaseOrder.id,
      purchaseOrder.rowVersion,
      actor(),
    );
    await expect(
      repository.activatePurchaseOrder(
        purchaseOrder.id,
        purchaseOrder.rowVersion + 1,
        actor(),
      ),
    ).rejects.toBeInstanceOf(WorkflowAlreadyActivatedError);
  });
});
