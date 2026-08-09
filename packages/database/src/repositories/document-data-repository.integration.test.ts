import { purchaseOrderDocumentDataSchema } from "@po-flow/contracts";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createDatabase, type DatabaseConnection } from "../client.js";
import { migrateDatabase } from "../migration.js";
import {
  auditEvents,
  customers,
  purchaseOrderDocumentData,
  purchaseOrders,
  tradeProfiles,
  users,
} from "../schema/index.js";
import {
  DocumentDataConflictError,
  DocumentDataRepository,
} from "./document-data-repository.js";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

describeWithDatabase("DocumentDataRepository", () => {
  let connection: DatabaseConnection;
  let repository: DocumentDataRepository;
  let actorId: string;
  let customerId: string;
  let purchaseOrderId: string;

  beforeAll(async () => {
    connection = createDatabase(testDatabaseUrl as string, 4);
    await migrateDatabase(connection.db);
    repository = new DocumentDataRepository(connection.db);
  });

  beforeEach(async () => {
    await connection.client.unsafe(
      'TRUNCATE TABLE "users", "customers" CASCADE',
    );
    const [actor] = await connection.db
      .insert(users)
      .values({
        displayName: "Jeven",
        passwordHash: "test-only",
        username: "admin",
      })
      .returning({ id: users.id });
    const [customer] = await connection.db
      .insert(customers)
      .values({ code: "WALLIS", name: "Wallis" })
      .returning({ id: customers.id });
    if (!actor || !customer) throw new Error("Expected fixtures");
    actorId = actor.id;
    customerId = customer.id;
    const [purchaseOrder] = await connection.db
      .insert(purchaseOrders)
      .values({
        batchNumber: "K101",
        colorZh: "海军蓝",
        currency: "USD",
        customerId,
        customerStyle: "BYY15526",
        descriptionZh: "长款开衫",
        destinationCountry: "GB",
        exFactoryDate: "2026-09-15",
        orderDate: "2026-08-01",
        orderedQuantity: 100,
        poNumber: "0003446123",
        state: "active",
        unitPrice: "12.3400",
      })
      .returning({ id: purchaseOrders.id });
    if (!purchaseOrder) throw new Error("Expected PO");
    purchaseOrderId = purchaseOrder.id;
  });

  afterAll(async () => {
    await connection.close();
  });

  function actor() {
    return {
      id: actorId,
      requestId: "document-data-test",
      sourceClient: "test",
    };
  }

  it("returns PO defaults before supplemental data exists", async () => {
    await expect(
      repository.findByPurchaseOrderId(purchaseOrderId),
    ).resolves.toMatchObject({
      customerId,
      data: { currency: "USD", unitPrice: "12.3400" },
      purchaseOrderId,
      version: 0,
    });
  });

  it("suggests active customer role defaults without persisting or overriding a document choice", async () => {
    const profileData = (legalName: string) => ({
      address: `${legalName} address`,
      bankAccountName: null,
      bankAccountNumber: null,
      bankName: null,
      contactEmail: null,
      contactName: null,
      contactPhone: null,
      countryCode: "GB",
      defaultCurrency: "GBP",
      defaultIncoterm: null,
      defaultPaymentTerms: null,
      legalName,
      registrationNumber: null,
      swiftCode: null,
      taxNumber: null,
    });
    const billTo = await repository.createTradeProfile(
      {
        active: true,
        customerId,
        data: profileData("Default bill to"),
        isDefault: true,
        kind: "customer",
        reason: "建立默认账单主体",
      },
      actor(),
    );
    const consignee = await repository.createTradeProfile(
      {
        active: true,
        customerId,
        data: profileData("Default consignee"),
        isDefault: true,
        kind: "consignee",
        reason: "建立默认收货方",
      },
      actor(),
    );
    const notifyParty = await repository.createTradeProfile(
      {
        active: true,
        customerId,
        data: profileData("Default notify party"),
        isDefault: true,
        kind: "notify_party",
        reason: "建立默认通知方",
      },
      actor(),
    );

    const suggested = await repository.findByPurchaseOrderId(purchaseOrderId);
    expect(suggested).toMatchObject({
      data: {
        consigneeProfileId: consignee.id,
        customerProfileId: billTo.id,
        notifyPartyProfileId: notifyParty.id,
      },
      version: 0,
    });
    await expect(
      connection.db.select().from(purchaseOrderDocumentData),
    ).resolves.toEqual([]);

    const [temporaryConsignee] = await connection.db
      .insert(tradeProfiles)
      .values({
        active: true,
        customerId,
        data: profileData("Temporary consignee"),
        isDefault: false,
        kind: "consignee",
      })
      .returning();
    if (!temporaryConsignee) throw new Error("Expected temporary profile");
    const saved = await repository.updatePurchaseOrderData(
      purchaseOrderId,
      {
        data: purchaseOrderDocumentDataSchema.parse({
          ...suggested?.data,
          consigneeProfileId: temporaryConsignee.id,
        }),
        expectedVersion: 0,
        reason: "当前文件临时使用其他收货方",
      },
      actor(),
    );
    expect(saved.data.consigneeProfileId).toBe(temporaryConsignee.id);
  });

  it("creates versioned data, audits it, and rejects stale updates", async () => {
    const data = purchaseOrderDocumentDataSchema.parse({
      countryOfOrigin: "CN",
      currency: "USD",
      hsCode: "61102000",
      incoterm: "FOB",
      unitPrice: "12.34",
    });
    const updated = await repository.updatePurchaseOrderData(
      purchaseOrderId,
      { data, expectedVersion: 0, reason: "补充发票资料" },
      actor(),
    );
    expect(updated).toMatchObject({ data, version: 1 });
    await expect(
      repository.updatePurchaseOrderData(
        purchaseOrderId,
        { data, expectedVersion: 0, reason: "过期更新" },
        actor(),
      ),
    ).rejects.toBeInstanceOf(DocumentDataConflictError);
    await expect(
      connection.db
        .select({ action: auditEvents.action, reason: auditEvents.reason })
        .from(auditEvents)
        .where(eq(auditEvents.purchaseOrderId, purchaseOrderId)),
    ).resolves.toEqual([
      {
        action: "purchase_order.document_data_updated",
        reason: "补充发票资料",
      },
    ]);
  });

  it("applies common defaults to multiple POs atomically", async () => {
    const [second] = await connection.db
      .insert(purchaseOrders)
      .values({
        batchNumber: "K102",
        colorZh: "黑色",
        customerId,
        customerStyle: "BYY15527",
        descriptionZh: "针织衫",
        destinationCountry: "GB",
        exFactoryDate: "2026-09-16",
        orderDate: "2026-08-02",
        orderedQuantity: 200,
        poNumber: "0003446124",
        state: "active",
      })
      .returning({ id: purchaseOrders.id });
    if (!second) throw new Error("Expected second PO");

    const records = await repository.applyBulkDefaults(
      {
        defaults: { countryOfOrigin: "CN", currency: "GBP", incoterm: "FOB" },
        purchaseOrderIds: [purchaseOrderId, second.id],
        reason: "批量设置贸易资料",
      },
      actor(),
    );
    expect(records).toHaveLength(2);
    expect(records.every(({ data }) => data.currency === "GBP")).toBe(true);
    await expect(
      connection.db.select().from(purchaseOrderDocumentData),
    ).resolves.toHaveLength(2);
  });

  it("redacts bank data from profile audit events", async () => {
    const profile = await repository.createTradeProfile(
      {
        active: true,
        customerId: null,
        data: {
          address: "Dongguan, China",
          bankAccountName: "Factory Ltd",
          bankAccountNumber: "1234567890",
          bankName: "Example Bank",
          contactEmail: null,
          contactName: null,
          contactPhone: null,
          countryCode: "CN",
          defaultCurrency: "USD",
          defaultIncoterm: "FOB",
          defaultPaymentTerms: "30 days",
          legalName: "Factory Ltd",
          registrationNumber: null,
          swiftCode: "EXAMPLE",
          taxNumber: null,
        },
        isDefault: false,
        kind: "company",
        reason: "建立我方开票主体",
      },
      actor(),
    );
    const [event] = await connection.db
      .select({ newValue: auditEvents.newValue })
      .from(auditEvents)
      .where(eq(auditEvents.entityId, profile.id));
    expect(event?.newValue).toMatchObject({
      data: {
        bankAccountNumber: "[REDACTED]",
        bankName: "[REDACTED]",
        swiftCode: "[REDACTED]",
      },
    });
  });
});
