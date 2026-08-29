import {
  CustomerRepository,
  createDatabase,
  type DatabaseConnection,
  migrateDatabase,
  OperationsRepository,
  referenceValueHash,
  schema,
  TRANSLATION_SEEDS,
  TranslationRepository,
} from "@po-flow/database";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  buildReferenceDataPlan,
  synchronizeReferenceData,
} from "./reference-data-sync.js";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

describeWithDatabase("explicit reference data synchronization", () => {
  let connection: DatabaseConnection;

  beforeAll(async () => {
    connection = createDatabase(testDatabaseUrl as string, 4);
    await migrateDatabase(connection.db);
  });

  beforeEach(async () => {
    await connection.client.unsafe(
      'TRUNCATE TABLE "users", "customers", "translation_entries", "missing_translations", "document_templates", "workflow_templates", "roles", "reference_field_ownership", "audit_events" CASCADE',
    );
  });

  afterAll(async () => connection.close());

  it("dry-runs by default, applies with a reason, and preserves administrator ownership", async () => {
    const dryRun = await buildReferenceDataPlan(connection.db);
    expect(dryRun.summary.create).toBeGreaterThan(10);
    expect(dryRun.changes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          action: "create",
          recordKey: "WALLIS",
          recordType: "customer",
        }),
      ]),
    );
    expect(await connection.db.select().from(schema.customers)).toEqual([]);
    await expect(
      synchronizeReferenceData(connection.db, { apply: true }),
    ).rejects.toThrow("requires a valid operator");

    await synchronizeReferenceData(connection.db, {
      apply: true,
      operator: "integration-test",
      reason: "Initialize deterministic reference data for an isolated test.",
    });
    const [wallis] = await connection.db
      .select()
      .from(schema.customers)
      .where(eq(schema.customers.code, "WALLIS"));
    expect(wallis).toMatchObject({ name: "Wallis" });
    const stablePlan = await buildReferenceDataPlan(connection.db);
    expect(stablePlan.summary.create).toBe(0);
    expect(stablePlan.summary.update).toBe(0);
    expect(stablePlan.summary.conflict).toBe(0);

    const ownership = new OperationsRepository(connection.db);
    await connection.db
      .update(schema.customers)
      .set({ name: "Legacy seed value" })
      .where(eq(schema.customers.code, "WALLIS"));
    await ownership.setReferenceFieldOwnership({
      fieldName: "name",
      owner: "seed",
      recordKey: "WALLIS",
      recordType: "customer",
      seedValueHash: referenceValueHash("Legacy seed value"),
    });
    expect(await buildReferenceDataPlan(connection.db)).toMatchObject({
      changes: expect.arrayContaining([
        expect.objectContaining({
          action: "update",
          fieldName: "name",
          recordKey: "WALLIS",
        }),
      ]),
    });
    await synchronizeReferenceData(connection.db, {
      apply: true,
      operator: "integration-test",
      reason: "Advance a field that is still demonstrably owned by the seed.",
    });
    expect(
      (
        await connection.db
          .select({ name: schema.customers.name })
          .from(schema.customers)
          .where(eq(schema.customers.code, "WALLIS"))
      )[0]?.name,
    ).toBe("Wallis");

    const [actor] = await connection.db
      .insert(schema.users)
      .values({
        displayName: "Reference Admin",
        passwordHash: "unused",
        username: "reference-admin",
      })
      .returning({ id: schema.users.id });
    if (!actor || !wallis) throw new Error("Expected reference test records");
    const current = await new CustomerRepository(connection.db).findById(
      wallis.id,
    );
    if (!current) throw new Error("Expected Wallis customer");
    await new CustomerRepository(connection.db).update(
      wallis.id,
      {
        active: current.active,
        aliases: ["wallis", "administrator alias"],
        defaultCurrency: current.defaultCurrency,
        expectedVersion: current.version,
        name: "Administrator Wallis",
        reason: "Administrator owns this customer presentation",
      },
      {
        id: actor.id,
        requestId: "reference-sync-test",
        sourceClient: "test",
      },
    );
    const administratorPlan = await buildReferenceDataPlan(connection.db);
    expect(administratorPlan.changes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          action: "preserve",
          fieldName: "name",
          recordKey: "WALLIS",
        }),
      ]),
    );
    await synchronizeReferenceData(connection.db, {
      apply: true,
      operator: "integration-test",
      reason:
        "Apply other reference changes while preserving administrator fields.",
    });
    expect(
      (
        await connection.db
          .select({
            aliases: schema.customers.aliases,
            name: schema.customers.name,
          })
          .from(schema.customers)
          .where(eq(schema.customers.code, "WALLIS"))
      )[0],
    ).toEqual({
      aliases: ["wallis", "administrator alias"],
      name: "Administrator Wallis",
    });
  }, 30_000);

  it("preserves administrator translation edits and deletion tombstones", async () => {
    await synchronizeReferenceData(connection.db, {
      apply: true,
      operator: "integration-test",
      reason: "Initialize translations before testing administrator ownership.",
    });
    const seed = TRANSLATION_SEEDS[0];
    if (!seed) throw new Error("Expected a translation seed");
    const translations = new TranslationRepository(connection.db);
    const edited = await translations.save({
      ...seed,
      targetText: "管理员翻译",
    });
    expect(await buildReferenceDataPlan(connection.db)).toMatchObject({
      changes: expect.arrayContaining([
        expect.objectContaining({
          action: "preserve",
          fieldName: "targetText",
          recordType: "translation",
        }),
      ]),
    });
    await synchronizeReferenceData(connection.db, {
      apply: true,
      operator: "integration-test",
      reason: "Synchronize without replacing the administrator translation.",
    });
    expect(
      (
        await connection.db
          .select({ targetText: schema.translationEntries.targetText })
          .from(schema.translationEntries)
          .where(eq(schema.translationEntries.id, edited.id))
      )[0]?.targetText,
    ).toBe("管理员翻译");

    await translations.remove(edited.id);
    const tombstonePlan = await buildReferenceDataPlan(connection.db);
    expect(tombstonePlan.changes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          action: "preserve",
          fieldName: "__record__",
          recordType: "translation",
        }),
      ]),
    );
    await synchronizeReferenceData(connection.db, {
      apply: true,
      operator: "integration-test",
      reason:
        "Respect the administrator deletion tombstone during synchronization.",
    });
    expect(
      await connection.db
        .select()
        .from(schema.translationEntries)
        .where(eq(schema.translationEntries.id, edited.id)),
    ).toEqual([]);
  }, 30_000);
});
