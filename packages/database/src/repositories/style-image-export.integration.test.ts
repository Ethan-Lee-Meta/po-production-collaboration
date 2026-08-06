import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createDatabase, type DatabaseConnection } from "../client.js";
import { migrateDatabase } from "../migration.js";
import {
  customers,
  purchaseOrders,
  purchaseOrderStageTasks,
  statusValues,
  users,
} from "../schema/index.js";
import { seedWorkflowV3 } from "../seeds/workflow-v3.js";
import { StyleImageRepository } from "./style-image-repository.js";
import { WorkflowRepository } from "./workflow-repository.js";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

describeWithDatabase("style image export selection", () => {
  let connection: DatabaseConnection;
  let styleImages: StyleImageRepository;
  let workflows: WorkflowRepository;
  let userId: string;
  let customerId: string;

  beforeAll(async () => {
    connection = createDatabase(testDatabaseUrl as string, 4);
    await migrateDatabase(connection.db);
    styleImages = new StyleImageRepository(connection.db);
    workflows = new WorkflowRepository(connection.db);
  });

  beforeEach(async () => {
    await connection.client.unsafe(
      'TRUNCATE TABLE "users", "customers", "workflow_templates" CASCADE',
    );
    await seedWorkflowV3(connection.db);
    const [user] = await connection.db
      .insert(users)
      .values({
        displayName: "管理员",
        passwordHash: "test-only",
        username: "admin",
      })
      .returning({ id: users.id });
    const [customer] = await connection.db
      .insert(customers)
      .values({ code: "WALLIS", name: "Wallis" })
      .returning({ id: customers.id });
    if (!user || !customer) throw new Error("Expected export image fixtures");
    userId = user.id;
    customerId = customer.id;
  });

  afterAll(async () => {
    await connection.close();
  });

  function actor() {
    return {
      id: userId,
      isAdmin: true,
      requestId: "style-image-export-test",
      sourceClient: "test",
    };
  }

  it("returns only the image referenced by the current workflow status", async () => {
    const [purchaseOrder] = await connection.db
      .insert(purchaseOrders)
      .values({
        batchNumber: "K100",
        colorZh: "藏青色",
        createdBy: userId,
        customerId,
        customerStyle: "STYLE-100",
        descriptionZh: "长款开衫",
        destinationCountry: "GB",
        freightMethodZh: "海运",
        orderedQuantity: 100,
        poNumber: "PO-100",
        state: "active",
      })
      .returning();
    if (!purchaseOrder) throw new Error("Expected purchase order");
    await workflows.activatePurchaseOrder(
      purchaseOrder.id,
      purchaseOrder.rowVersion,
      actor(),
    );

    const [task] = await connection.db
      .select({ id: purchaseOrderStageTasks.id })
      .from(purchaseOrderStageTasks)
      .where(
        and(
          eq(purchaseOrderStageTasks.purchaseOrderId, purchaseOrder.id),
          eq(purchaseOrderStageTasks.stageKey, "po_setup"),
        ),
      )
      .limit(1);
    const [status] = await connection.db
      .select({ version: statusValues.version })
      .from(statusValues)
      .where(
        and(
          eq(statusValues.purchaseOrderId, purchaseOrder.id),
          eq(statusValues.fieldKey, "image"),
        ),
      )
      .limit(1);
    if (!task || !status) throw new Error("Expected image workflow status");

    const imported = await styleImages.replace(
      task.id,
      status.version,
      {
        created: true,
        mediaType: "image/png",
        originalName: "imported.png",
        sha256: "1".repeat(64),
        sizeBytes: 1_024,
        storageKey: "style-images/imported/imported.png",
      },
      actor(),
      "import",
    );
    await styleImages.replace(
      task.id,
      imported.field.version,
      {
        created: true,
        mediaType: "image/webp",
        originalName: "manual.webp",
        sha256: "2".repeat(64),
        sizeBytes: 2_048,
        storageKey: "style-images/manual/manual.webp",
      },
      actor(),
    );

    await expect(
      styleImages.findCurrentFilesForPurchaseOrders([
        purchaseOrder.id,
        "00000000-0000-4000-8000-000000000000",
      ]),
    ).resolves.toEqual([
      expect.objectContaining({
        mediaType: "image/webp",
        originalName: "manual.webp",
        purchaseOrderId: purchaseOrder.id,
        source: "manual",
        storageKey: "style-images/manual/manual.webp",
      }),
    ]);
  });
});
