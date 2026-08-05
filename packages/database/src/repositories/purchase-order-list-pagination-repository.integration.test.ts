import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createDatabase, type DatabaseConnection } from "../client.js";
import { migrateDatabase } from "../migration.js";
import { customers, purchaseOrders, users } from "../schema/index.js";
import { PurchaseOrderListPaginationRepository } from "./purchase-order-list-pagination-repository.js";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

const ids = {
  purchaseOrder1: "00000000-0000-4000-8000-000000000301",
  purchaseOrder2: "00000000-0000-4000-8000-000000000302",
  purchaseOrder3: "00000000-0000-4000-8000-000000000303",
  purchaseOrder4: "00000000-0000-4000-8000-000000000304",
} as const;

describeWithDatabase("PurchaseOrderListPaginationRepository", () => {
  let connection: DatabaseConnection;
  let repository: PurchaseOrderListPaginationRepository;
  let customerAId: string;
  let customerBId: string;
  let userId: string;

  beforeAll(async () => {
    connection = createDatabase(testDatabaseUrl as string, 4);
    await migrateDatabase(connection.db);
    repository = new PurchaseOrderListPaginationRepository(connection.db);
  });

  beforeEach(async () => {
    await connection.client.unsafe(
      'TRUNCATE TABLE "users", "customers" CASCADE',
    );

    const [user] = await connection.db
      .insert(users)
      .values({
        username: "po-pagination-admin",
        displayName: "PO 分页测试管理员",
        passwordHash: "test-only",
      })
      .returning({ id: users.id });
    if (!user) throw new Error("Expected PO pagination test user");
    userId = user.id;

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
      throw new Error("Expected PO pagination test customers");
    }
    customerAId = customerA.id;
    customerBId = customerB.id;
  });

  afterAll(async () => {
    await connection.close();
  });

  it("returns exact filtered totals across stable cursor pages", async () => {
    const recent = new Date("2026-08-05T14:00:00.000Z");
    const older = new Date("2026-08-04T14:00:00.000Z");
    await connection.db.insert(purchaseOrders).values([
      {
        id: ids.purchaseOrder1,
        customerId: customerBId,
        poNumber: "NEXT-001",
        batchNumber: "K301",
        customerStyle: "NEXT-STYLE",
        descriptionZh: "普通开衫",
        colorZh: "黑色",
        destinationCountry: "GB",
        orderedQuantity: 800,
        orderDate: "2026-08-01",
        exFactoryDate: "2026-09-20",
        state: "active",
        createdBy: userId,
        createdAt: recent,
        updatedAt: recent,
      },
      {
        id: ids.purchaseOrder2,
        customerId: customerAId,
        poNumber: "WALLIS-OLD",
        batchNumber: "K302",
        customerStyle: "NEEDLE-OLD",
        descriptionZh: "针织长款开衫",
        colorZh: "米色",
        destinationCountry: "GB",
        orderedQuantity: 900,
        orderDate: "2026-08-01",
        exFactoryDate: "2026-09-18",
        state: "active",
        createdBy: userId,
        createdAt: older,
        updatedAt: older,
      },
      {
        id: ids.purchaseOrder3,
        customerId: customerAId,
        poNumber: "WALLIS-002",
        batchNumber: "K303",
        customerStyle: "NEEDLE-002",
        descriptionZh: "针织短款开衫",
        colorZh: "灰色",
        destinationCountry: "GB",
        orderedQuantity: 1_000,
        orderDate: "2026-08-02",
        exFactoryDate: "2026-09-19",
        state: "active",
        createdBy: userId,
        createdAt: recent,
        updatedAt: recent,
      },
      {
        id: ids.purchaseOrder4,
        customerId: customerAId,
        poNumber: "WALLIS-001",
        batchNumber: "K304",
        customerStyle: "NEEDLE-001",
        descriptionZh: "针织接缝开衫",
        colorZh: "蓝色",
        destinationCountry: "GB",
        orderedQuantity: 1_100,
        orderDate: "2026-08-03",
        exFactoryDate: "2026-09-17",
        state: "active",
        createdBy: userId,
        createdAt: recent,
        updatedAt: recent,
      },
    ]);

    const first = await repository.list({
      customerId: customerAId,
      state: "active",
      keyword: "needle",
      limit: 2,
    });
    expect(first.total).toBe(3);
    expect(first.items.map(({ id }) => id)).toEqual([
      ids.purchaseOrder4,
      ids.purchaseOrder3,
    ]);
    expect(first.nextCursor).not.toBeNull();

    const second = await repository.list({
      customerId: customerAId,
      state: "active",
      keyword: "needle",
      cursor: first.nextCursor ?? undefined,
      limit: 2,
    });
    expect(second.total).toBe(3);
    expect(second.items.map(({ id }) => id)).toEqual([
      ids.purchaseOrder2,
    ]);
    expect(second.nextCursor).toBeNull();
    expect(
      new Set([...first.items, ...second.items].map(({ id }) => id)).size,
    ).toBe(3);
  });
});
