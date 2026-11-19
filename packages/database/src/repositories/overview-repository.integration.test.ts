import { V3_RESPONSIBILITIES } from "@po-flow/contracts";
import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createDatabase, type DatabaseConnection } from "../client.js";
import { migrateDatabase } from "../migration.js";
import {
  customers,
  purchaseOrders,
  purchaseOrderStageTasks,
  users,
} from "../schema/index.js";
import { seedWorkflowV3 } from "../seeds/workflow-v3.js";
import { OverviewRepository } from "./overview-repository.js";
import { WorkflowRepository } from "./workflow-repository.js";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

describeWithDatabase("OverviewRepository", () => {
  let connection: DatabaseConnection;
  let overviewRepository: OverviewRepository;
  let workflowRepository: WorkflowRepository;
  let people: Map<string, string>;
  let customerAId: string;
  let customerBId: string;

  beforeAll(async () => {
    connection = createDatabase(testDatabaseUrl as string, 4);
    await migrateDatabase(connection.db);
    overviewRepository = new OverviewRepository(connection.db);
    workflowRepository = new WorkflowRepository(connection.db);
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

    const insertedCustomers = await connection.db
      .insert(customers)
      .values([
        { code: "WALLIS", name: "Wallis" },
        { code: "NEXT", name: "Next" },
      ])
      .returning({ code: customers.code, id: customers.id });
    const customerA = insertedCustomers.find(({ code }) => code === "WALLIS");
    const customerB = insertedCustomers.find(({ code }) => code === "NEXT");
    if (!customerA || !customerB) {
      throw new Error("Expected overview test customers");
    }
    customerAId = customerA.id;
    customerBId = customerB.id;

    for (const responsibility of V3_RESPONSIBILITIES) {
      if (responsibility.key === "jeven") continue;
      const userId = people.get(responsibility.key);
      const updatedBy = people.get("jeven");
      if (!userId || !updatedBy) {
        throw new Error("Expected overview responsibility users");
      }
      await workflowRepository.assignResponsibility({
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

  async function createPurchaseOrder(input: {
    batchNumber: string;
    customerId: string;
    exFactoryDate: string | null;
    poNumber: string;
    state?: "active" | "completed";
  }) {
    const actorId = people.get("jeven");
    if (!actorId) throw new Error("Expected overview actor");
    const [purchaseOrder] = await connection.db
      .insert(purchaseOrders)
      .values({
        customerId: input.customerId,
        poNumber: input.poNumber,
        batchNumber: input.batchNumber,
        customerStyle: `STYLE-${input.batchNumber}`,
        descriptionZh: "针织开衫",
        colorZh: "黑色",
        destinationCountry: "GB",
        orderedQuantity: 1_000,
        orderDate: "2026-08-01",
        exFactoryDate: input.exFactoryDate,
        state: input.state ?? "active",
        createdBy: actorId,
      })
      .returning();
    if (!purchaseOrder) throw new Error("Expected overview purchase order");
    return purchaseOrder;
  }

  async function activatePurchaseOrder(purchaseOrder: {
    id: string;
    rowVersion: number;
  }) {
    const actorId = people.get("jeven");
    if (!actorId) throw new Error("Expected overview actor");
    await workflowRepository.activatePurchaseOrder(
      purchaseOrder.id,
      purchaseOrder.rowVersion,
      { id: actorId, requestId: "overview-test", sourceClient: "test" },
    );
  }

  it("aggregates business-date boundaries, customers, and task scope", async () => {
    const overdue = await createPurchaseOrder({
      batchNumber: "K401",
      customerId: customerAId,
      exFactoryDate: "2026-08-05",
      poNumber: "WALLIS-OVERDUE",
    });
    const boundary = await createPurchaseOrder({
      batchNumber: "K402",
      customerId: customerAId,
      exFactoryDate: "2026-08-20",
      poNumber: "WALLIS-BOUNDARY",
    });
    await createPurchaseOrder({
      batchNumber: "K403",
      customerId: customerBId,
      exFactoryDate: "2026-08-21",
      poNumber: "NEXT-FUTURE",
    });
    await createPurchaseOrder({
      batchNumber: "K404",
      customerId: customerAId,
      exFactoryDate: null,
      poNumber: "WALLIS-NO-DATE",
    });
    await createPurchaseOrder({
      batchNumber: "K405",
      customerId: customerBId,
      exFactoryDate: "2026-08-05",
      poNumber: "NEXT-COMPLETED",
      state: "completed",
    });

    await activatePurchaseOrder(overdue);
    await activatePurchaseOrder(boundary);

    const tasks = await connection.db
      .select({ id: purchaseOrderStageTasks.id })
      .from(purchaseOrderStageTasks)
      .orderBy(asc(purchaseOrderStageTasks.id));
    if (tasks.length < 4) throw new Error("Expected overview workflow tasks");
    const workerA = people.get("peng_jiawei");
    const workerB = people.get("hong");
    if (!workerA || !workerB) throw new Error("Expected overview workers");

    await connection.db
      .update(purchaseOrderStageTasks)
      .set({ state: "complete" })
      .where(eq(purchaseOrderStageTasks.purchaseOrderId, overdue.id));
    await connection.db
      .update(purchaseOrderStageTasks)
      .set({ state: "complete" })
      .where(eq(purchaseOrderStageTasks.purchaseOrderId, boundary.id));
    await connection.db
      .update(purchaseOrderStageTasks)
      .set({
        assigneeUserId: workerB,
        roleKey: "front_finishing",
        state: "ready",
      })
      .where(eq(purchaseOrderStageTasks.id, tasks[0]?.id ?? ""));
    await connection.db
      .update(purchaseOrderStageTasks)
      .set({
        assigneeUserId: workerB,
        roleKey: "front_finishing",
        state: "locked",
      })
      .where(eq(purchaseOrderStageTasks.id, tasks[1]?.id ?? ""));
    await connection.db
      .update(purchaseOrderStageTasks)
      .set({
        assigneeUserId: workerA,
        roleKey: "back_finishing",
        state: "partial",
      })
      .where(eq(purchaseOrderStageTasks.id, tasks[2]?.id ?? ""));
    await connection.db
      .update(purchaseOrderStageTasks)
      .set({
        assigneeUserId: workerA,
        roleKey: "back_finishing",
        state: "locked",
      })
      .where(eq(purchaseOrderStageTasks.id, tasks[3]?.id ?? ""));

    const adminSummary = await overviewRepository.summary({
      asOfDate: "2026-08-06",
      includeAllTasks: true,
      roleKeys: ["administrator"],
    });
    expect(adminSummary.asOfDate).toBe("2026-08-06");
    expect(adminSummary.metrics).toEqual({
      activePurchaseOrders: 4,
      overduePurchaseOrders: 1,
      readyTasks: 2,
      urgentPurchaseOrders: 2,
      waitingTasks: 2,
    });
    expect(
      adminSummary.customerDistribution.map(
        ({ customerCode, purchaseOrderCount }) => [
          customerCode,
          purchaseOrderCount,
        ],
      ),
    ).toEqual([
      ["WALLIS", 3],
      ["NEXT", 1],
    ]);
    expect(
      adminSummary.upcomingPurchaseOrders.map(({ poNumber }) => poNumber),
    ).toEqual(["WALLIS-OVERDUE", "WALLIS-BOUNDARY"]);

    const workerSummary = await overviewRepository.summary({
      asOfDate: "2026-08-06",
      includeAllTasks: false,
      roleKeys: ["front_finishing"],
    });
    expect(workerSummary.metrics.readyTasks).toBe(1);
    expect(workerSummary.metrics.waitingTasks).toBe(1);
    expect(workerSummary.metrics.activePurchaseOrders).toBe(4);
  });
});
