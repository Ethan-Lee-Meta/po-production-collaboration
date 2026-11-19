import {
  SPECIAL_PROCESS_DECISION_RESPONSIBILITY_KEY,
  V3_RESPONSIBILITIES,
} from "@po-flow/contracts";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createDatabase, type DatabaseConnection } from "../client.js";
import { migrateDatabase } from "../migration.js";
import {
  customers,
  purchaseOrderStageTasks,
  purchaseOrders,
  statusValues,
  users,
} from "../schema/index.js";
import { seedWorkflowV3 } from "../seeds/workflow-v3.js";
import {
  ProgressOverproductionConfirmationError,
  ProgressPermissionError,
  ProgressRepository,
} from "./progress-repository.js";
import { WorkflowRepository } from "./workflow-repository.js";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

describeWithDatabase("ProgressRepository", () => {
  let connection: DatabaseConnection;
  let workflows: WorkflowRepository;
  let progress: ProgressRepository;
  let people: Map<string, string>;
  let purchaseOrderId: string;

  beforeAll(async () => {
    connection = createDatabase(testDatabaseUrl as string, 4);
    await migrateDatabase(connection.db);
    workflows = new WorkflowRepository(connection.db);
    progress = new ProgressRepository(connection.db);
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
      throw new Error("Expected a customer");
    }
    for (const responsibility of V3_RESPONSIBILITIES) {
      if (responsibility.key === "jeven") {
        continue;
      }
      await workflows.assignResponsibility({
        responsibilityKey: responsibility.key,
        variant: responsibility.variant,
        roleKey: responsibility.roleKey,
        userId: requiredPerson(responsibility.key),
        updatedBy: requiredPerson("jeven"),
      });
    }
    await workflows.assignResponsibility({
      responsibilityKey: SPECIAL_PROCESS_DECISION_RESPONSIBILITY_KEY,
      variant: "default",
      roleKey: "sales",
      userId: requiredPerson("liu_liang"),
      updatedBy: requiredPerson("jeven"),
    });
    const [purchaseOrder] = await connection.db
      .insert(purchaseOrders)
      .values({
        customerId: customer.id,
        poNumber: "PO-3079722",
        batchNumber: "K101",
        customerStyle: "JMKW6915",
        descriptionZh: "长袖亨利领针织衫",
        colorZh: "黑色",
        destinationCountry: "GB",
        freightMethodZh: "海运",
        orderedQuantity: 1_000,
        orderDate: "2026-08-01",
        exFactoryDate: "2026-09-15",
        state: "active",
        createdBy: requiredPerson("jeven"),
      })
      .returning();
    if (!purchaseOrder) {
      throw new Error("Expected a PO");
    }
    purchaseOrderId = purchaseOrder.id;
    await workflows.activatePurchaseOrder(
      purchaseOrder.id,
      purchaseOrder.rowVersion,
      baseActor("jeven"),
    );
  });

  afterAll(async () => {
    await connection.close();
  });

  function requiredPerson(key: string): string {
    const id = people.get(key);
    if (!id) {
      throw new Error(`Expected ${key}`);
    }
    return id;
  }

  function baseActor(key: string) {
    return {
      id: requiredPerson(key),
      requestId: `test-${key}`,
      sourceClient: "test",
    };
  }

  function progressActor(key: string, isAdmin = false) {
    const roleKey = V3_RESPONSIBILITIES.find(
      (item) => item.key === key,
    )?.roleKey;
    if (!roleKey) throw new Error(`Missing test role for ${key}`);
    return {
      ...baseActor(key),
      roleKeys: [isAdmin ? "administrator" : roleKey],
      canWrite: true,
      isAdmin,
    };
  }

  async function task(stageKey: string) {
    const [record] = await connection.db
      .select()
      .from(purchaseOrderStageTasks)
      .where(
        and(
          eq(purchaseOrderStageTasks.purchaseOrderId, purchaseOrderId),
          eq(purchaseOrderStageTasks.stageKey, stageKey),
        ),
      );
    if (!record) {
      throw new Error(`Expected task ${stageKey}`);
    }
    return record;
  }

  async function updateText(
    stageKey: string,
    fieldKey: string,
    personKey: string,
    value = "2026-08-01 10:00",
  ) {
    const currentTask = await task(stageKey);
    return progress.updateField(
      currentTask.id,
      fieldKey,
      { kind: "value", value, expectedVersion: 0 },
      progressActor(personKey),
    );
  }

  async function openFrontFinishing() {
    await updateText(
      "production_order",
      "production_order_opened_at",
      "liu_liang",
    );
    await updateText("yarn_arrival", "yarn_arrived_at", "xue_wangge");
  }

  it("unlocks only the direct downstream task after completion", async () => {
    const productionTask = await task("production_order");
    await expect(
      progress.updateField(
        productionTask.id,
        "production_order_opened_at",
        { kind: "value", value: "2026-08-01", expectedVersion: 0 },
        progressActor("xue_wangge"),
      ),
    ).rejects.toBeInstanceOf(ProgressPermissionError);

    const result = await updateText(
      "production_order",
      "production_order_opened_at",
      "liu_liang",
    );
    expect(result).toMatchObject({
      taskState: "complete",
      releasedQuantity: 1_000,
    });
    await expect(task("yarn_arrival")).resolves.toMatchObject({
      state: "ready",
    });
    await expect(task("front_finishing")).resolves.toMatchObject({
      state: "locked",
    });
  });

  it("releases the minimum completed quantity and requires every prerequisite", async () => {
    await openFrontFinishing();
    const frontTask = await task("front_finishing");
    await progress.updateField(
      frontTask.id,
      "front_odd_knitting_order_at",
      { kind: "value", value: "2026-08-02", expectedVersion: 0 },
      progressActor("peng_jiawei"),
    );
    await progress.updateField(
      frontTask.id,
      "front_odd_machine_sample_at",
      { kind: "value", value: "2026-08-03", expectedVersion: 0 },
      progressActor("peng_jiawei"),
    );
    await progress.updateField(
      frontTask.id,
      "front_odd_knitting_quantity",
      {
        kind: "quantity",
        addition: 600,
        expectedVersion: 0,
        overproductionConfirmed: false,
      },
      progressActor("peng_jiawei"),
    );
    await expect(task("back_preparation")).resolves.toMatchObject({
      state: "locked",
    });

    const partial = await progress.updateField(
      frontTask.id,
      "front_odd_linking_quantity",
      {
        kind: "quantity",
        addition: 400,
        expectedVersion: 0,
        overproductionConfirmed: false,
      },
      progressActor("peng_jiawei"),
    );
    expect(partial).toMatchObject({
      taskState: "partial",
      releasedQuantity: 400,
    });
    await expect(task("back_preparation")).resolves.toMatchObject({
      state: "ready",
    });
  });

  it("requires explicit confirmation before recording overproduction", async () => {
    await openFrontFinishing();
    const frontTask = await task("front_finishing");
    await expect(
      progress.updateField(
        frontTask.id,
        "front_odd_knitting_quantity",
        {
          kind: "quantity",
          addition: 1_001,
          expectedVersion: 0,
          overproductionConfirmed: false,
        },
        progressActor("peng_jiawei"),
      ),
    ).rejects.toBeInstanceOf(ProgressOverproductionConfirmationError);

    await expect(
      progress.updateField(
        frontTask.id,
        "front_odd_knitting_quantity",
        {
          kind: "quantity",
          addition: 1_001,
          expectedVersion: 0,
          overproductionConfirmed: true,
        },
        progressActor("peng_jiawei"),
      ),
    ).resolves.toMatchObject({ field: { numericValue: 1_001 } });
  });

  it("normalizes one special-process choice and opens the three-stage chain", async () => {
    const backFinishing = await task("back_finishing");
    await connection.db
      .update(purchaseOrderStageTasks)
      .set({ state: "partial", releasedQuantity: 500 })
      .where(eq(purchaseOrderStageTasks.id, backFinishing.id));

    const decision = await progress.decideSpecialProcess(
      purchaseOrderId,
      {
        expectedVersion: 0,
        frontRequired: true,
        backRequired: false,
      },
      progressActor("liu_liang"),
    );

    expect(decision).toMatchObject({
      required: true,
      frontRequired: true,
      backRequired: true,
    });
    await expect(task("special_back")).resolves.toMatchObject({
      state: "ready",
    });
    await expect(task("special_front")).resolves.toMatchObject({
      state: "locked",
    });
    await expect(task("special_back_post")).resolves.toMatchObject({
      state: "locked",
    });
  });

  it("skips the complete special-process chain and continues when none are needed", async () => {
    const backFinishing = await task("back_finishing");
    await connection.db
      .update(purchaseOrderStageTasks)
      .set({ state: "partial", releasedQuantity: 500 })
      .where(eq(purchaseOrderStageTasks.id, backFinishing.id));

    await progress.decideSpecialProcess(
      purchaseOrderId,
      {
        expectedVersion: 0,
        frontRequired: false,
        backRequired: false,
        reason: "此款不需要特殊工序",
      },
      progressActor("liu_liang"),
    );

    for (const stageKey of [
      "special_back",
      "special_front",
      "special_back_post",
    ]) {
      await expect(task(stageKey)).resolves.toMatchObject({
        state: "skipped",
        releasedQuantity: 500,
      });
    }
    await expect(task("sales_samples")).resolves.toMatchObject({
      state: "ready",
    });
    const skippedValues = await connection.db
      .select()
      .from(statusValues)
      .where(eq(statusValues.purchaseOrderId, purchaseOrderId));
    expect(
      skippedValues
        .filter((value) =>
          ["special_back", "special_front", "special_back_post"].includes(
            value.stageKey,
          ),
        )
        .every((value) => value.state === "skipped"),
    ).toBe(true);
  });
});
