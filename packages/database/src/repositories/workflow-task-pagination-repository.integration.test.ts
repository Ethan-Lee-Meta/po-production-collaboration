import { V3_RESPONSIBILITIES } from "@po-flow/contracts";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createDatabase, type DatabaseConnection } from "../client.js";
import { migrateDatabase } from "../migration.js";
import { customers, purchaseOrders, users } from "../schema/index.js";
import { seedWorkflowV3 } from "../seeds/workflow-v3.js";
import { WorkflowRepository } from "./workflow-repository.js";
import { WorkflowTaskPaginationRepository } from "./workflow-task-pagination-repository.js";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

describeWithDatabase("WorkflowTaskPaginationRepository", () => {
  let connection: DatabaseConnection;
  let workflowRepository: WorkflowRepository;
  let paginationRepository: WorkflowTaskPaginationRepository;
  let people: Map<string, string>;
  let customerId: string;

  beforeAll(async () => {
    connection = createDatabase(testDatabaseUrl as string, 4);
    await migrateDatabase(connection.db);
    workflowRepository = new WorkflowRepository(connection.db);
    paginationRepository = new WorkflowTaskPaginationRepository(connection.db);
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
    if (!customer) throw new Error("Expected test customer");
    customerId = customer.id;

    for (const responsibility of V3_RESPONSIBILITIES) {
      if (responsibility.key === "jeven") continue;
      const userId = people.get(responsibility.key);
      const updatedBy = people.get("jeven");
      if (!userId || !updatedBy) {
        throw new Error("Expected responsibility users");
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

  async function createAndActivate(
    batchNumber: string,
    poNumber: string,
    exFactoryDate: string | null,
  ) {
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
        exFactoryDate,
        state: "active",
        createdBy: people.get("jeven"),
      })
      .returning();
    const actorId = people.get("jeven");
    if (!purchaseOrder || !actorId)
      throw new Error("Expected test PO and actor");
    await workflowRepository.activatePurchaseOrder(
      purchaseOrder.id,
      purchaseOrder.rowVersion,
      { id: actorId, requestId: "pagination-test", sourceClient: "test" },
    );
  }

  it("returns stable pages, an exact total, and null shipping dates last", async () => {
    await createAndActivate("K101", "PO-001", "2026-09-15");
    await createAndActivate("K103", "PO-002", "2026-09-15");
    await createAndActivate("K105", "PO-003", null);

    const assigneeUserId = people.get("peng_jiawei");
    if (!assigneeUserId) throw new Error("Expected front-finishing assignee");

    const first = await paginationRepository.listTasksForUser(assigneeUserId, {
      bucket: "waiting",
      stageKey: "front_finishing",
      limit: 2,
    });

    expect(first.total).toBe(3);
    expect(first.items).toHaveLength(2);
    expect(first.items.map((task) => task.exFactoryDate)).toEqual([
      "2026-09-15",
      "2026-09-15",
    ]);
    expect(first.nextCursor).not.toBeNull();

    const second = await paginationRepository.listTasksForUser(assigneeUserId, {
      bucket: "waiting",
      stageKey: "front_finishing",
      limit: 2,
      cursor: first.nextCursor ?? undefined,
    });

    expect(second.total).toBe(3);
    expect(second.items).toHaveLength(1);
    expect(second.items[0]?.exFactoryDate).toBeNull();
    expect(second.nextCursor).toBeNull();
    expect(
      new Set([...first.items, ...second.items].map((task) => task.id)),
    ).toHaveSize(3);
  });
});
