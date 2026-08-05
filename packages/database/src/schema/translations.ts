import {
  boolean,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

export type TranslationKind = "color" | "style" | "style_id";
export type TranslationConfidence = "confirmed" | "review";

export const translationEntries = pgTable(
  "translation_entries",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    kind: varchar("kind", { length: 30 })
      .$type<TranslationKind>()
      .notNull(),
    scope: varchar("scope", { length: 160 }).default("global").notNull(),
    customerCode: varchar("customer_code", { length: 30 }),
    sourceText: text("source_text").notNull(),
    sourceNormalized: text("source_normalized").notNull(),
    targetText: text("target_text").notNull(),
    confidence: varchar("confidence", { length: 20 })
      .$type<TranslationConfidence>()
      .default("confirmed")
      .notNull(),
    notes: text("notes"),
    active: boolean("active").default(true).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("translation_entries_identity_unique").on(
      table.kind,
      table.scope,
      table.sourceNormalized,
    ),
    index("translation_entries_kind_active_index").on(
      table.kind,
      table.active,
    ),
    index("translation_entries_customer_index").on(table.customerCode),
  ],
);

export const missingTranslations = pgTable(
  "missing_translations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    kind: varchar("kind", { length: 30 })
      .$type<TranslationKind>()
      .notNull(),
    scope: varchar("scope", { length: 160 }).default("global").notNull(),
    customerCode: varchar("customer_code", { length: 30 }),
    sourceText: text("source_text").notNull(),
    sourceNormalized: text("source_normalized").notNull(),
    occurrenceCount: integer("occurrence_count").default(1).notNull(),
    sampleStyleId: varchar("sample_style_id", { length: 120 }),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("missing_translations_identity_unique").on(
      table.kind,
      table.scope,
      table.sourceNormalized,
    ),
    index("missing_translations_last_seen_index").on(table.lastSeenAt),
    index("missing_translations_kind_index").on(table.kind),
  ],
);
