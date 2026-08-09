import {
  CUSTOMER_SEEDS,
  type Database,
  DOCUMENT_TEMPLATE_SEEDS,
  OperationsRepository,
  referenceValueHash,
  schema,
  seedDocumentTemplates,
  TRANSLATION_SEEDS,
  translationReferenceKey,
  normalizeTranslationSource,
} from "@po-flow/database";
import { and, eq, sql } from "drizzle-orm";

import { synchronizeSystemReferenceData } from "./bootstrap.js";

type ReferenceAction =
  | "claim-administrator"
  | "claim-seed"
  | "conflict"
  | "create"
  | "preserve"
  | "system-sync"
  | "update";

export interface ReferenceDataChange {
  action: ReferenceAction;
  current?: unknown;
  fieldName: string;
  proposed?: unknown;
  recordKey: string;
  recordType: "customer" | "system" | "translation";
}

export interface ReferenceDataPlan {
  changes: readonly ReferenceDataChange[];
  summary: Readonly<Record<ReferenceAction, number>>;
  version: 1;
}

const CUSTOMER_FIELDS = [
  "active",
  "aliases",
  "defaultCurrency",
  "name",
  "parserKey",
] as const;
const TRANSLATION_FIELDS = [
  "active",
  "confidence",
  "customerCode",
  "notes",
  "sourceText",
  "targetText",
] as const;

type Ownership = Awaited<
  ReturnType<OperationsRepository["listReferenceFieldOwnershipByType"]>
>[number];

function ownershipMap(records: readonly Ownership[]): Map<string, Ownership> {
  return new Map(
    records.map((record) => [
      `${record.recordKey}\0${record.fieldName}`,
      record,
    ]),
  );
}

function fieldChange(input: {
  current: unknown;
  fieldName: string;
  ownership: Ownership | undefined;
  proposed: unknown;
  recordKey: string;
  recordType: "customer" | "translation";
}): ReferenceDataChange | null {
  const currentHash = referenceValueHash(input.current);
  const proposedHash = referenceValueHash(input.proposed);
  if (input.ownership?.owner === "administrator") {
    return currentHash === proposedHash
      ? null
      : {
          action: "preserve",
          current: input.current,
          fieldName: input.fieldName,
          proposed: input.proposed,
          recordKey: input.recordKey,
          recordType: input.recordType,
        };
  }
  if (currentHash === proposedHash) {
    if (
      input.ownership?.owner === "seed" &&
      input.ownership.seedValueHash === proposedHash
    ) {
      return null;
    }
    return {
      action: "claim-seed",
      fieldName: input.fieldName,
      proposed: input.proposed,
      recordKey: input.recordKey,
      recordType: input.recordType,
    };
  }
  if (
    input.ownership?.owner === "seed" &&
    input.ownership.seedValueHash === currentHash
  ) {
    return {
      action: "update",
      current: input.current,
      fieldName: input.fieldName,
      proposed: input.proposed,
      recordKey: input.recordKey,
      recordType: input.recordType,
    };
  }
  return {
    action: "conflict",
    current: input.current,
    fieldName: input.fieldName,
    proposed: input.proposed,
    recordKey: input.recordKey,
    recordType: input.recordType,
  };
}

function summarize(changes: readonly ReferenceDataChange[]) {
  const summary: Record<ReferenceAction, number> = {
    "claim-administrator": 0,
    "claim-seed": 0,
    conflict: 0,
    create: 0,
    preserve: 0,
    "system-sync": 0,
    update: 0,
  };
  for (const change of changes) summary[change.action] += 1;
  return summary;
}

function normalizedTranslationSeed(seed: (typeof TRANSLATION_SEEDS)[number]) {
  const customerCode = seed.customerCode?.trim().toUpperCase() || null;
  const scope = customerCode ? `customer:${customerCode}` : "global";
  const sourceText = seed.sourceText.trim();
  const sourceNormalized = normalizeTranslationSource(sourceText);
  return {
    active: seed.active,
    confidence: seed.confidence,
    customerCode,
    kind: seed.kind,
    notes: seed.notes?.trim() || null,
    recordKey: translationReferenceKey({
      kind: seed.kind,
      scope,
      sourceNormalized,
    }),
    scope,
    sourceNormalized,
    sourceText,
    targetText: seed.targetText.trim(),
  };
}

export async function buildReferenceDataPlan(
  database: Database,
): Promise<ReferenceDataPlan> {
  const operations = new OperationsRepository(database);
  const [customers, translations, customerOwnership, translationOwnership] =
    await Promise.all([
      database.select().from(schema.customers),
      database.select().from(schema.translationEntries),
      operations.listReferenceFieldOwnershipByType("customer"),
      operations.listReferenceFieldOwnershipByType("translation"),
    ]);
  const customerByCode = new Map(
    customers.map((customer) => [customer.code, customer]),
  );
  const translationByKey = new Map(
    translations.map((translation) => [
      translationReferenceKey(translation),
      translation,
    ]),
  );
  const customerOwners = ownershipMap(customerOwnership);
  const translationOwners = ownershipMap(translationOwnership);
  const changes: ReferenceDataChange[] = [];

  for (const seed of [...CUSTOMER_SEEDS].sort((left, right) =>
    left.code.localeCompare(right.code),
  )) {
    const current = customerByCode.get(seed.code);
    if (!current) {
      changes.push({
        action: "create",
        fieldName: "__record__",
        proposed: seed,
        recordKey: seed.code,
        recordType: "customer",
      });
      continue;
    }
    const proposed = { ...seed, active: true };
    for (const fieldName of CUSTOMER_FIELDS) {
      const change = fieldChange({
        current: current[fieldName],
        fieldName,
        ownership: customerOwners.get(`${seed.code}\0${fieldName}`),
        proposed: proposed[fieldName],
        recordKey: seed.code,
        recordType: "customer",
      });
      if (change) changes.push(change);
    }
  }

  for (const seed of TRANSLATION_SEEDS.map(normalizedTranslationSeed).sort(
    (left, right) => left.recordKey.localeCompare(right.recordKey),
  )) {
    const current = translationByKey.get(seed.recordKey);
    const tombstone = translationOwners.get(`${seed.recordKey}\0__record__`);
    if (!current) {
      changes.push(
        tombstone?.owner === "administrator"
          ? {
              action: "preserve",
              fieldName: "__record__",
              proposed: seed.sourceText,
              recordKey: seed.recordKey,
              recordType: "translation",
            }
          : {
              action: "create",
              fieldName: "__record__",
              proposed: seed,
              recordKey: seed.recordKey,
              recordType: "translation",
            },
      );
      continue;
    }
    for (const fieldName of TRANSLATION_FIELDS) {
      const change = fieldChange({
        current: current[fieldName],
        fieldName,
        ownership: translationOwners.get(`${seed.recordKey}\0${fieldName}`),
        proposed: seed[fieldName],
        recordKey: seed.recordKey,
        recordType: "translation",
      });
      if (change) changes.push(change);
    }
  }

  changes.push(
    {
      action: "system-sync",
      fieldName: "definitions",
      proposed: { count: DOCUMENT_TEMPLATE_SEEDS.length },
      recordKey: "document-templates",
      recordType: "system",
    },
    {
      action: "system-sync",
      fieldName: "definitions",
      recordKey: "role-matrix",
      recordType: "system",
    },
    {
      action: "system-sync",
      fieldName: "definitions",
      recordKey: "workflow-v3",
      recordType: "system",
    },
  );

  return { changes, summary: summarize(changes), version: 1 };
}

async function applyReferenceDataPlan(
  database: Database,
  plan: ReferenceDataPlan,
  input: { operator: string; reason: string },
): Promise<void> {
  const operations = new OperationsRepository(database);
  const customerSeeds = new Map<string, (typeof CUSTOMER_SEEDS)[number]>(
    CUSTOMER_SEEDS.map((seed) => [seed.code, seed]),
  );
  const translationSeeds = new Map(
    TRANSLATION_SEEDS.map(normalizedTranslationSeed).map((seed) => [
      seed.recordKey,
      seed,
    ]),
  );

  for (const change of plan.changes) {
    if (change.recordType === "system" || change.action === "preserve") {
      continue;
    }
    if (change.recordType === "customer") {
      const seed = customerSeeds.get(change.recordKey);
      if (!seed) throw new Error("Customer reference plan is inconsistent.");
      if (change.action === "create") {
        await database
          .insert(schema.customers)
          .values({ ...seed, aliases: [...seed.aliases] })
          .onConflictDoNothing();
        for (const fieldName of CUSTOMER_FIELDS) {
          await operations.setReferenceFieldOwnership({
            fieldName,
            owner: "seed",
            recordKey: seed.code,
            recordType: "customer",
            seedValueHash: referenceValueHash(
              fieldName === "active" ? true : seed[fieldName],
            ),
          });
        }
        continue;
      }
      if (change.action === "update") {
        await database
          .update(schema.customers)
          .set({
            [change.fieldName]: change.proposed,
            updatedAt: new Date(),
            version: sql`${schema.customers.version} + 1`,
          })
          .where(eq(schema.customers.code, seed.code));
      }
      await operations.setReferenceFieldOwnership({
        fieldName: change.fieldName,
        owner:
          change.action === "conflict" ||
          change.action === "claim-administrator"
            ? "administrator"
            : "seed",
        recordKey: seed.code,
        recordType: "customer",
        seedValueHash: referenceValueHash(change.proposed),
      });
      continue;
    }

    const seed = translationSeeds.get(change.recordKey);
    if (!seed) throw new Error("Translation reference plan is inconsistent.");
    if (change.action === "create") {
      const { recordKey: _recordKey, ...values } = seed;
      await database
        .insert(schema.translationEntries)
        .values(values)
        .onConflictDoNothing();
      for (const fieldName of TRANSLATION_FIELDS) {
        await operations.setReferenceFieldOwnership({
          fieldName,
          owner: "seed",
          recordKey: seed.recordKey,
          recordType: "translation",
          seedValueHash: referenceValueHash(seed[fieldName]),
        });
      }
      continue;
    }
    if (change.action === "update") {
      await database
        .update(schema.translationEntries)
        .set({ [change.fieldName]: change.proposed, updatedAt: new Date() })
        .where(
          and(
            eq(schema.translationEntries.kind, seed.kind),
            eq(schema.translationEntries.scope, seed.scope),
            eq(
              schema.translationEntries.sourceNormalized,
              seed.sourceNormalized,
            ),
          ),
        );
    }
    await operations.setReferenceFieldOwnership({
      fieldName: change.fieldName,
      owner:
        change.action === "conflict" || change.action === "claim-administrator"
          ? "administrator"
          : "seed",
      recordKey: seed.recordKey,
      recordType: "translation",
      seedValueHash: referenceValueHash(change.proposed),
    });
  }

  await seedDocumentTemplates(database);
  await synchronizeSystemReferenceData(database);
  await database.insert(schema.auditEvents).values({
    action: "system.reference_data_synchronized",
    entityType: "system_operation",
    newValue: { operator: input.operator, summary: plan.summary },
    reason: input.reason,
    sourceClient: "ops",
  });
}

export async function synchronizeReferenceData(
  database: Database,
  input: { apply: boolean; operator?: string; reason?: string },
): Promise<ReferenceDataPlan> {
  if (!input.apply) return buildReferenceDataPlan(database);
  const operator = input.operator?.trim();
  const reason = input.reason?.trim();
  if (!operator || operator.length < 3 || operator.length > 120) {
    throw new Error("Applying reference data requires a valid operator.");
  }
  if (!reason || reason.length < 12 || reason.length > 500) {
    throw new Error("Applying reference data requires a reason.");
  }
  return database.transaction(
    async (transaction) => {
      const plan = await buildReferenceDataPlan(transaction);
      await applyReferenceDataPlan(transaction, plan, { operator, reason });
      return plan;
    },
    { isolationLevel: "serializable" },
  );
}
