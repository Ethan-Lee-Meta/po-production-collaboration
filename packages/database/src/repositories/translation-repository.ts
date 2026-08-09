import { createHash } from "node:crypto";

import type {
  TranslationEntryInput,
  TranslationKind,
} from "@po-flow/contracts";
import { and, desc, eq, ilike, inArray, or, sql } from "drizzle-orm";

import type { Database } from "../client.js";
import {
  missingTranslations,
  translationEntries,
} from "../schema/translations.js";
import { OperationsRepository } from "./operations-repository.js";

export class TranslationScopeError extends Error {}
export class TranslationEntryNotFoundError extends Error {}

export function normalizeTranslationSource(value: string): string {
  return value
    .normalize("NFKC")
    .trim()
    .replace(/\s+/g, " ")
    .toLocaleLowerCase("en");
}

function normalizedCustomerCode(
  value: string | null | undefined,
): string | null {
  const normalized = value?.trim().toUpperCase();
  return normalized ? normalized : null;
}

function translationScope(customerCode: string | null | undefined): string {
  const customer = normalizedCustomerCode(customerCode);
  return customer ? `customer:${customer}` : "global";
}

export function translationReferenceKey(input: {
  kind: string;
  scope: string;
  sourceNormalized: string;
}): string {
  return createHash("sha256")
    .update(`${input.kind}\0${input.scope}\0${input.sourceNormalized}`)
    .digest("hex");
}

const TRANSLATION_OWNED_FIELDS = [
  "active",
  "confidence",
  "customerCode",
  "notes",
  "sourceText",
  "targetText",
] as const;

async function markTranslationAdministratorOwned(
  database: Database,
  record: Pick<
    typeof translationEntries.$inferSelect,
    "kind" | "scope" | "sourceNormalized"
  >,
): Promise<void> {
  const ownership = new OperationsRepository(database);
  const recordKey = translationReferenceKey(record);
  for (const fieldName of TRANSLATION_OWNED_FIELDS) {
    await ownership.setReferenceFieldOwnership({
      fieldName,
      owner: "administrator",
      recordKey,
      recordType: "translation",
    });
  }
}

function postgresErrorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  if ("code" in error && typeof error.code === "string") return error.code;
  return "cause" in error ? postgresErrorCode(error.cause) : undefined;
}

function nonEmpty(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

interface TranslatablePurchaseOrderDraft {
  customerCode?: string | null | undefined;
  descriptionOriginal?: string | null | undefined;
  descriptionZh?: string | null | undefined;
  colorOriginal?: string | null | undefined;
  colorZh?: string | null | undefined;
}

type TranslatedDraft<T extends TranslatablePurchaseOrderDraft> = T & {
  colorZh: string;
  descriptionZh: string;
};

export class TranslationRepository {
  constructor(private readonly database: Database) {}

  async list(options: {
    kind?: TranslationKind | undefined;
    customerCode?: string | undefined;
    query?: string | undefined;
    active?: boolean | undefined;
    limit: number;
  }) {
    const conditions = [];
    if (options.kind) {
      conditions.push(eq(translationEntries.kind, options.kind));
    }
    if (options.active !== undefined) {
      conditions.push(eq(translationEntries.active, options.active));
    }
    if (options.customerCode) {
      conditions.push(
        eq(
          translationEntries.customerCode,
          options.customerCode.trim().toUpperCase(),
        ),
      );
    }
    const query = options.query?.trim();
    if (query) {
      const queryCondition = or(
        ilike(translationEntries.sourceText, `%${query}%`),
        ilike(translationEntries.targetText, `%${query}%`),
        ilike(translationEntries.notes, `%${query}%`),
      );
      if (queryCondition) conditions.push(queryCondition);
    }
    return this.database
      .select()
      .from(translationEntries)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(
        sql<number>`case ${translationEntries.kind}
          when 'color' then 0
          when 'style' then 1
          else 9
        end`,
        sql<number>`case when ${translationEntries.customerCode} is null then 0 else 1 end`,
        translationEntries.customerCode,
        translationEntries.sourceText,
      )
      .limit(options.limit);
  }

  async listMissing(options: {
    kind?: TranslationKind | undefined;
    customerCode?: string | undefined;
    limit: number;
  }) {
    const conditions = [];
    if (options.kind) {
      conditions.push(eq(missingTranslations.kind, options.kind));
    }
    if (options.customerCode) {
      conditions.push(
        eq(
          missingTranslations.customerCode,
          options.customerCode.trim().toUpperCase(),
        ),
      );
    }
    return this.database
      .select()
      .from(missingTranslations)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(
        sql<number>`case ${missingTranslations.kind}
          when 'color' then 0
          when 'style' then 1
          else 9
        end`,
        desc(missingTranslations.lastSeenAt),
        desc(missingTranslations.occurrenceCount),
      )
      .limit(options.limit);
  }

  async save(input: TranslationEntryInput) {
    const customerCode = normalizedCustomerCode(input.customerCode);
    const scope = translationScope(customerCode);
    const sourceNormalized = normalizeTranslationSource(input.sourceText);
    const [record] = await this.database
      .insert(translationEntries)
      .values({
        active: input.active,
        confidence: input.confidence,
        customerCode,
        kind: input.kind,
        notes: nonEmpty(input.notes),
        scope,
        sourceNormalized,
        sourceText: input.sourceText.trim(),
        targetText: input.targetText.trim(),
      })
      .onConflictDoUpdate({
        target: [
          translationEntries.kind,
          translationEntries.scope,
          translationEntries.sourceNormalized,
        ],
        set: {
          active: input.active,
          confidence: input.confidence,
          customerCode,
          notes: nonEmpty(input.notes),
          sourceText: input.sourceText.trim(),
          targetText: input.targetText.trim(),
          updatedAt: new Date(),
        },
      })
      .returning();
    if (!record) throw new Error("Translation upsert did not return a record");
    await markTranslationAdministratorOwned(this.database, record);
    const resolvedMissingConditions = [
      eq(missingTranslations.kind, input.kind),
      eq(missingTranslations.sourceNormalized, sourceNormalized),
    ];
    if (customerCode) {
      resolvedMissingConditions.push(eq(missingTranslations.scope, scope));
    }
    await this.database
      .delete(missingTranslations)
      .where(and(...resolvedMissingConditions));
    return record;
  }

  async update(id: string, input: TranslationEntryInput) {
    const customerCode = normalizedCustomerCode(input.customerCode);
    const scope = translationScope(customerCode);
    const sourceNormalized = normalizeTranslationSource(input.sourceText);
    let record: typeof translationEntries.$inferSelect | undefined;
    try {
      [record] = await this.database
        .update(translationEntries)
        .set({
          active: input.active,
          confidence: input.confidence,
          customerCode,
          kind: input.kind,
          notes: nonEmpty(input.notes),
          scope,
          sourceNormalized,
          sourceText: input.sourceText.trim(),
          targetText: input.targetText.trim(),
          updatedAt: new Date(),
        })
        .where(eq(translationEntries.id, id))
        .returning();
    } catch (error) {
      if (postgresErrorCode(error) === "23505") {
        throw new TranslationScopeError("相同范围内已经存在该英文词条。");
      }
      throw error;
    }
    if (!record) throw new TranslationEntryNotFoundError();
    await markTranslationAdministratorOwned(this.database, record);
    const resolvedMissingConditions = [
      eq(missingTranslations.kind, input.kind),
      eq(missingTranslations.sourceNormalized, sourceNormalized),
    ];
    if (customerCode) {
      resolvedMissingConditions.push(eq(missingTranslations.scope, scope));
    }
    await this.database
      .delete(missingTranslations)
      .where(and(...resolvedMissingConditions));
    return record;
  }

  async remove(id: string): Promise<void> {
    await this.database.transaction(async (transaction) => {
      const [current] = await transaction
        .select({
          id: translationEntries.id,
          kind: translationEntries.kind,
          scope: translationEntries.scope,
          sourceNormalized: translationEntries.sourceNormalized,
        })
        .from(translationEntries)
        .where(eq(translationEntries.id, id))
        .for("update")
        .limit(1);
      if (!current) throw new TranslationEntryNotFoundError();
      await transaction
        .delete(translationEntries)
        .where(eq(translationEntries.id, id));
      await new OperationsRepository(transaction).setReferenceFieldOwnership({
        fieldName: "__record__",
        owner: "administrator",
        recordKey: translationReferenceKey(current),
        recordType: "translation",
      });
    });
  }

  private async lookup(
    kind: TranslationKind,
    sourceText: string,
    customerCode?: string | null,
  ): Promise<string | null> {
    const sourceNormalized = normalizeTranslationSource(sourceText);
    const customer = normalizedCustomerCode(customerCode);
    const scopes = customer ? [`customer:${customer}`, "global"] : ["global"];
    const rows = await this.database
      .select({
        scope: translationEntries.scope,
        targetText: translationEntries.targetText,
      })
      .from(translationEntries)
      .where(
        and(
          eq(translationEntries.kind, kind),
          eq(translationEntries.sourceNormalized, sourceNormalized),
          eq(translationEntries.active, true),
          inArray(translationEntries.scope, scopes),
        ),
      );
    if (customer) {
      const scoped = rows.find(({ scope }) => scope === `customer:${customer}`);
      if (scoped) return scoped.targetText;
    }
    return rows.find(({ scope }) => scope === "global")?.targetText ?? null;
  }

  private async recordMissing(input: {
    kind: TranslationKind;
    sourceText: string;
    customerCode?: string | null | undefined;
  }): Promise<void> {
    const customerCode = normalizedCustomerCode(input.customerCode);
    const scope = translationScope(customerCode);
    const sourceText = input.sourceText.trim();
    if (!sourceText) return;
    const sourceNormalized = normalizeTranslationSource(sourceText);
    await this.database
      .insert(missingTranslations)
      .values({
        customerCode,
        kind: input.kind,
        scope,
        sourceNormalized,
        sourceText,
      })
      .onConflictDoUpdate({
        target: [
          missingTranslations.kind,
          missingTranslations.scope,
          missingTranslations.sourceNormalized,
        ],
        set: {
          lastSeenAt: new Date(),
          occurrenceCount: sql`${missingTranslations.occurrenceCount} + 1`,
          sourceText,
        },
      });
  }

  private async translateColor(
    sourceText: string,
    customerCode: string | null | undefined,
  ): Promise<string | null> {
    const exact = await this.lookup("color", sourceText, customerCode);
    if (exact) return exact;
    const components = sourceText
      .split(/\s*(?:\/|\+|&|,|\band\b)\s*/iu)
      .map((part) => part.trim())
      .filter(Boolean);
    if (components.length < 2) return null;
    const translated: string[] = [];
    for (const component of components) {
      const value = await this.lookup("color", component, customerCode);
      if (!value) return null;
      translated.push(value);
    }
    return translated.join("/");
  }

  async translateDraft<T extends TranslatablePurchaseOrderDraft>(
    draft: T,
    options: { recordMissing?: boolean } = {},
  ): Promise<TranslatedDraft<T>> {
    const recordMissing = options.recordMissing ?? true;
    const customerCode = normalizedCustomerCode(draft.customerCode);
    let descriptionZh = nonEmpty(draft.descriptionZh);
    let colorZh = nonEmpty(draft.colorZh);

    if (!descriptionZh && draft.descriptionOriginal) {
      descriptionZh = await this.lookup(
        "style",
        draft.descriptionOriginal,
        customerCode,
      );
      if (!descriptionZh && recordMissing) {
        await this.recordMissing({
          kind: "style",
          sourceText: draft.descriptionOriginal,
          customerCode,
        });
      }
    }

    if (!colorZh && draft.colorOriginal) {
      colorZh = await this.translateColor(draft.colorOriginal, customerCode);
      if (!colorZh && recordMissing) {
        await this.recordMissing({
          kind: "color",
          sourceText: draft.colorOriginal,
          customerCode,
        });
      }
    }

    return {
      ...draft,
      colorZh: colorZh ?? "",
      descriptionZh: descriptionZh ?? "",
    };
  }

  async translateDrafts<T extends TranslatablePurchaseOrderDraft>(
    drafts: readonly T[],
    options: { recordMissing?: boolean } = {},
  ): Promise<TranslatedDraft<T>[]> {
    const translated: TranslatedDraft<T>[] = [];
    for (const draft of drafts) {
      translated.push(await this.translateDraft(draft, options));
    }
    return translated;
  }
}
