import { randomUUID } from "node:crypto";

import { describe, expect, it, beforeAll, beforeEach, afterAll } from "vitest";

import { createDatabase, type DatabaseConnection } from "../client.js";
import { migrateDatabase } from "../migration.js";
import {
  customerProfileCandidates,
  customers,
  purchaseOrderStageTasks,
  purchaseOrders,
  purchaseOrderWorkflowSnapshots,
  sourceFiles,
  statusEvents,
  statusValues,
  tradeProfiles,
  workflowTemplates,
  workflowTemplateVersions,
} from "./index.js";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

function requiredRow<T>(rows: readonly T[]): T {
  const row = rows[0];
  if (!row) {
    throw new Error("Expected the insert to return a row");
  }
  return row;
}

async function expectPostgresError(
  operation: PromiseLike<unknown>,
  expectedCode: string,
): Promise<void> {
  try {
    await operation;
    throw new Error(`Expected PostgreSQL error ${expectedCode}`);
  } catch (error) {
    function postgresCode(candidate: unknown): string | undefined {
      if (typeof candidate !== "object" || candidate === null) return undefined;
      if ("code" in candidate && typeof candidate.code === "string") {
        return candidate.code;
      }
      return "cause" in candidate ? postgresCode(candidate.cause) : undefined;
    }

    expect(postgresCode(error)).toBe(expectedCode);
  }
}

describeWithDatabase("PostgreSQL schema", () => {
  let connection: DatabaseConnection;

  beforeAll(async () => {
    connection = createDatabase(testDatabaseUrl as string, 2);
    await migrateDatabase(connection.db);
  });

  beforeEach(async () => {
    await connection.client.unsafe(
      'TRUNCATE TABLE "customers", "users", "workflow_templates", "document_templates", "jobs", "idempotency_records", "environment_instances", "reference_field_ownership" CASCADE',
    );
  });

  afterAll(async () => {
    await connection.close();
  });

  async function insertCustomer(code: string): Promise<string> {
    const rows = await connection.db
      .insert(customers)
      .values({ code, name: `Customer ${code}` })
      .returning({ id: customers.id });
    return requiredRow(rows).id;
  }

  async function insertPurchaseOrder(options: {
    batchNumber: string;
    customerId: string;
    poNumber: string;
  }): Promise<string> {
    const rows = await connection.db
      .insert(purchaseOrders)
      .values({
        ...options,
        customerStyle: "STYLE-1",
        descriptionZh: "针织开衫",
        colorZh: "黑色",
        destinationCountry: "GB",
        orderedQuantity: 1_000,
        orderDate: "2026-08-01",
        exFactoryDate: "2026-09-01",
      })
      .returning({ id: purchaseOrders.id });
    return requiredRow(rows).id;
  }

  it("can apply the migration repeatedly and exposes all core tables", async () => {
    await migrateDatabase(connection.db);

    const rows = await connection.client<{ table_name: string }[]>`
      select table_name
      from information_schema.tables
      where table_schema = 'public'
      order by table_name
    `;

    expect(rows.map(({ table_name }) => table_name)).toEqual(
      expect.arrayContaining([
        "customers",
        "customer_profile_candidates",
        "purchase_orders",
        "purchase_order_versions",
        "purchase_order_stage_tasks",
        "source_files",
        "special_process_decisions",
        "status_values",
        "status_events",
        "workflow_responsibility_assignments",
        "generation_batches",
        "comment_import_batches",
        "comments",
        "jobs",
        "worker_heartbeats",
        "environment_instances",
        "reference_field_ownership",
        "login_throttle_buckets",
        "audit_events",
        "trade_profiles",
      ]),
    );
  });

  it("enforces production environment and maintenance control metadata", async () => {
    await connection.client.unsafe(
      `insert into environment_instances (key, instance_id, environment)
       values ('primary', '90000000-0000-4000-8000-000000000001', 'production')`,
    );
    await expectPostgresError(
      connection.client.unsafe(
        `insert into environment_instances (key, instance_id, environment)
         values ('secondary', '90000000-0000-4000-8000-000000000002', 'production')`,
      ),
      "23514",
    );
    await expectPostgresError(
      connection.client.unsafe(
        `insert into reference_field_ownership
           (record_type, record_key, field_name, owner, seed_value_hash)
         values ('customer', 'BURTON', 'name', 'unknown', '${"a".repeat(64)}')`,
      ),
      "23514",
    );
    await expectPostgresError(
      connection.client.unsafe(
        `insert into worker_heartbeats
           (worker_id, process_started_at, maintenance_operation_id)
         values
           ('invalid-maintenance-worker', now(), '90000000-0000-4000-8000-000000000003')`,
      ),
      "23514",
    );
  });

  it("enforces customer profile roles, defaults, and pending candidate deduplication", async () => {
    const customerId = await insertCustomer("MASTER");
    const profileData = {
      legalName: "Example Buyer Ltd",
      address: "1 Example Street",
      countryCode: "GB",
      contactName: null,
      contactEmail: null,
      contactPhone: null,
      registrationNumber: null,
      taxNumber: null,
      defaultCurrency: "GBP",
      defaultIncoterm: null,
      defaultPaymentTerms: null,
      bankName: null,
      bankAccountName: null,
      bankAccountNumber: null,
      swiftCode: null,
    };
    await connection.db.insert(tradeProfiles).values({
      customerId,
      data: profileData,
      isDefault: true,
      kind: "customer",
    });
    await expectPostgresError(
      connection.db.insert(tradeProfiles).values({
        customerId,
        data: { ...profileData, address: "2 Example Street" },
        isDefault: true,
        kind: "customer",
      }),
      "23505",
    );
    await expect(
      connection.db.insert(tradeProfiles).values({
        customerId,
        data: { ...profileData, legalName: "Example Notify Ltd" },
        isDefault: true,
        kind: "notify_party",
      }),
    ).resolves.toBeDefined();
    await expectPostgresError(
      connection.db.insert(tradeProfiles).values({
        customerId: null,
        data: profileData,
        isDefault: true,
        kind: "company",
      }),
      "23514",
    );

    const candidate = {
      confidence: 0.95,
      customerCode: "MASTER",
      customerId,
      deduplicationKey: "a".repeat(64),
      proposedData: { address: "3 Example Street", countryCode: "GB" },
      role: "consignee",
    };
    await connection.db.insert(customerProfileCandidates).values(candidate);
    await expectPostgresError(
      connection.db.insert(customerProfileCandidates).values(candidate),
      "23505",
    );
    await expectPostgresError(
      connection.db.insert(customerProfileCandidates).values({
        ...candidate,
        deduplicationKey: "b".repeat(64),
        proposedData: {},
      }),
      "23514",
    );
  });

  it("supports V3 field controls and snapshot-scoped stage tasks", async () => {
    const enumRows = await connection.client<
      { enumlabel: string; typname: string }[]
    >`
      select type.typname, enum.enumlabel
      from pg_type type
      join pg_enum enum on enum.enumtypid = type.oid
      where type.typname in ('workflow_field_type', 'progress_node_state')
      order by type.typname, enum.enumsortorder
    `;
    expect(
      enumRows
        .filter(({ typname }) => typname === "workflow_field_type")
        .map(({ enumlabel }) => enumlabel),
    ).toEqual(["text", "number", "boolean", "date", "datetime", "image"]);
    expect(
      enumRows
        .filter(({ typname }) => typname === "progress_node_state")
        .map(({ enumlabel }) => enumlabel),
    ).toEqual(["locked", "ready", "partial", "complete", "closed", "skipped"]);

    const customerId = await insertCustomer("V3");
    const purchaseOrderId = await insertPurchaseOrder({
      batchNumber: "K101",
      customerId,
      poNumber: "PO-V3-1",
    });
    const otherPurchaseOrderId = await insertPurchaseOrder({
      batchNumber: "K102",
      customerId,
      poNumber: "PO-V3-2",
    });
    const template = requiredRow(
      await connection.db
        .insert(workflowTemplates)
        .values({ code: "V3-TASK", name: "V3 task test" })
        .returning({ id: workflowTemplates.id }),
    );
    const workflowVersion = requiredRow(
      await connection.db
        .insert(workflowTemplateVersions)
        .values({ templateId: template.id, version: 1, state: "published" })
        .returning({ id: workflowTemplateVersions.id }),
    );
    const snapshot = requiredRow(
      await connection.db
        .insert(purchaseOrderWorkflowSnapshots)
        .values({
          purchaseOrderId,
          workflowVersionId: workflowVersion.id,
          definition: { stages: [] },
        })
        .returning({ id: purchaseOrderWorkflowSnapshots.id }),
    );

    await expect(
      connection.db.insert(purchaseOrderStageTasks).values({
        purchaseOrderId,
        workflowSnapshotId: snapshot.id,
        stageKey: "special_front",
        stageLabel: "埋夹 02",
        sequence: 8,
        roleKey: "front_finishing",
        state: "skipped",
        skipReason: "不需要特殊工序",
      }),
    ).resolves.toBeDefined();
    await expectPostgresError(
      connection.db.insert(purchaseOrderStageTasks).values({
        purchaseOrderId: otherPurchaseOrderId,
        workflowSnapshotId: snapshot.id,
        stageKey: "special_back",
        stageLabel: "其他特殊工序",
        sequence: 9,
        roleKey: "back_finishing",
      }),
      "23503",
    );
  });

  it("enforces PO number uniqueness within a customer", async () => {
    const customerId = await insertCustomer("WALLIS");
    await insertPurchaseOrder({
      batchNumber: "K1",
      customerId,
      poNumber: "PO-100",
    });

    await expectPostgresError(
      insertPurchaseOrder({
        batchNumber: "K2",
        customerId,
        poNumber: "PO-100",
      }),
      "23505",
    );
  });

  it("allows the same PO number for different customers", async () => {
    const wallisId = await insertCustomer("WALLIS");
    const jadedId = await insertCustomer("JADED");

    await insertPurchaseOrder({
      batchNumber: "K1",
      customerId: wallisId,
      poNumber: "PO-100",
    });
    await expect(
      insertPurchaseOrder({
        batchNumber: "K2",
        customerId: jadedId,
        poNumber: "PO-100",
      }),
    ).resolves.toEqual(expect.any(String));
  });

  it("rejects importing an identical source-file hash twice", async () => {
    await connection.db.insert(sourceFiles).values({
      sha256: "a".repeat(64),
      originalName: "first.pdf",
      storedName: "WALLIS_PO-100_V1.pdf",
      storageKey: "source/wallis/first.pdf",
      mediaType: "application/pdf",
      sizeBytes: 100,
    });

    await expectPostgresError(
      connection.db.insert(sourceFiles).values({
        sha256: "a".repeat(64),
        originalName: "renamed.pdf",
        storedName: "renamed.pdf",
        storageKey: "source/wallis/renamed.pdf",
        mediaType: "application/pdf",
        sizeBytes: 100,
      }),
      "23505",
    );
  });

  it("rejects linking a customer-scoped record to another customer's PO", async () => {
    const wallisId = await insertCustomer("WALLIS");
    const jadedId = await insertCustomer("JADED");
    const wallisPurchaseOrderId = await insertPurchaseOrder({
      batchNumber: "K1",
      customerId: wallisId,
      poNumber: "PO-100",
    });

    await expectPostgresError(
      connection.db.insert(sourceFiles).values({
        customerId: jadedId,
        purchaseOrderId: wallisPurchaseOrderId,
        sha256: "b".repeat(64),
        originalName: "wrong-customer.pdf",
        storedName: "wrong-customer.pdf",
        storageKey: "source/jaded/wrong-customer.pdf",
        mediaType: "application/pdf",
        sizeBytes: 100,
      }),
      "23503",
    );
  });

  it("requires every status event to reference a persisted status value", async () => {
    const customerId = await insertCustomer("WALLIS");
    const purchaseOrderId = await insertPurchaseOrder({
      batchNumber: "K1",
      customerId,
      poNumber: "PO-100",
    });

    const template = requiredRow(
      await connection.db
        .insert(workflowTemplates)
        .values({ code: "V3", name: "Production V3" })
        .returning({ id: workflowTemplates.id }),
    );
    const workflowVersion = requiredRow(
      await connection.db
        .insert(workflowTemplateVersions)
        .values({ templateId: template.id, version: 1, state: "published" })
        .returning({ id: workflowTemplateVersions.id }),
    );
    const snapshot = requiredRow(
      await connection.db
        .insert(purchaseOrderWorkflowSnapshots)
        .values({
          purchaseOrderId,
          workflowVersionId: workflowVersion.id,
          definition: { stages: [] },
        })
        .returning({ id: purchaseOrderWorkflowSnapshots.id }),
    );
    const statusValue = requiredRow(
      await connection.db
        .insert(statusValues)
        .values({
          purchaseOrderId,
          workflowSnapshotId: snapshot.id,
          stageKey: "front-finishing",
          fieldKey: "front-finished-quantity",
          numericValue: 300,
          value: 300,
          state: "partial",
        })
        .returning({ id: statusValues.id }),
    );

    await expect(
      connection.db.insert(statusEvents).values({
        customerId,
        purchaseOrderId,
        statusValueId: statusValue.id,
        stageKey: "front-finishing",
        fieldKey: "front-finished-quantity",
        eventType: "quantity_added",
        newValue: 300,
        quantityDelta: 300,
        cumulativeQuantity: 300,
        releasedQuantity: 300,
        sourceClient: "web",
      }),
    ).resolves.toBeDefined();

    await expectPostgresError(
      connection.db.insert(statusEvents).values({
        customerId,
        purchaseOrderId,
        statusValueId: randomUUID(),
        stageKey: "front-finishing",
        fieldKey: "front-finished-quantity",
        eventType: "quantity_added",
        newValue: 400,
        sourceClient: "web",
      }),
      "23503",
    );
  });
});
