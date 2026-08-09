import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

import { customers } from "./customers.js";
import { generationStateEnum } from "./enums.js";
import { users } from "./identity.js";
import { purchaseOrders, sourceFiles } from "./purchase-orders.js";

export const documentTemplates = pgTable(
  "document_templates",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    key: varchar("key", { length: 100 }).notNull(),
    version: integer("version").notNull(),
    title: varchar("title", { length: 160 }).notNull(),
    category: varchar("category", { length: 80 }).notNull(),
    availability: varchar("availability", { length: 30 })
      .default("reserved")
      .notNull(),
    rules: jsonb("rules").$type<Record<string, unknown>>().notNull(),
    active: boolean("active").default(false).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("document_templates_key_version_unique").on(
      table.key,
      table.version,
    ),
    check("document_templates_version_positive", sql`${table.version} > 0`),
  ],
);

export const generationBatches = pgTable(
  "generation_batches",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    templateId: uuid("template_id")
      .notNull()
      .references(() => documentTemplates.id, { onDelete: "restrict" }),
    customerId: uuid("customer_id").references(() => customers.id, {
      onDelete: "restrict",
    }),
    customerScope: jsonb("customer_scope").$type<string[]>().notNull(),
    filterSnapshot: jsonb("filter_snapshot")
      .$type<Record<string, unknown>>()
      .notNull(),
    validationResult: jsonb("validation_result")
      .$type<Record<string, unknown>>()
      .notNull(),
    dataCutoffAt: timestamp("data_cutoff_at", { withTimezone: true }).notNull(),
    state: generationStateEnum("state").default("validating").notNull(),
    requestedBy: uuid("requested_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    failureMessage: text("failure_message"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (table) => [
    index("generation_batches_state_created_index").on(
      table.state,
      table.createdAt,
    ),
    index("generation_batches_customer_created_index").on(
      table.customerId,
      table.createdAt,
    ),
  ],
);

export const generationPurchaseOrders = pgTable(
  "generation_purchase_orders",
  {
    generationBatchId: uuid("generation_batch_id")
      .notNull()
      .references(() => generationBatches.id, { onDelete: "cascade" }),
    purchaseOrderId: uuid("purchase_order_id")
      .notNull()
      .references(() => purchaseOrders.id, { onDelete: "restrict" }),
    purchaseOrderVersion: integer("purchase_order_version").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.generationBatchId, table.purchaseOrderId] }),
    check(
      "generation_purchase_orders_version_positive",
      sql`${table.purchaseOrderVersion} > 0`,
    ),
  ],
);

export const generatedFiles = pgTable(
  "generated_files",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    generationBatchId: uuid("generation_batch_id")
      .notNull()
      .references(() => generationBatches.id, { onDelete: "restrict" }),
    customerId: uuid("customer_id").references(() => customers.id, {
      onDelete: "restrict",
    }),
    filename: text("filename").notNull(),
    storageKey: text("storage_key").notNull(),
    mediaType: varchar("media_type", { length: 150 }).notNull(),
    sha256: varchar("sha256", { length: 64 }).notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("generated_files_storage_key_unique").on(table.storageKey),
    uniqueIndex("generated_files_batch_unique").on(table.generationBatchId),
    index("generated_files_batch_index").on(table.generationBatchId),
    check("generated_files_size_nonnegative", sql`${table.sizeBytes} >= 0`),
  ],
);

export const commentImportBatches = pgTable(
  "comment_import_batches",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    generationBatchId: uuid("generation_batch_id").references(
      () => generationBatches.id,
      { onDelete: "restrict" },
    ),
    sha256: varchar("sha256", { length: 64 }).notNull(),
    originalName: text("original_name").notNull(),
    storageKey: text("storage_key").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    result: jsonb("result")
      .$type<Record<string, unknown>>()
      .default(sql`'{}'::jsonb`)
      .notNull(),
    state: varchar("state", { length: 30 }).default("completed").notNull(),
    failureMessage: text("failure_message"),
    importedBy: uuid("imported_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("comment_import_batches_sha256_unique").on(table.sha256),
    uniqueIndex("comment_import_batches_storage_key_unique").on(
      table.storageKey,
    ),
    index("comment_import_batches_generation_index").on(
      table.generationBatchId,
      table.createdAt,
    ),
    index("comment_import_batches_state_created_index").on(
      table.state,
      table.createdAt,
    ),
    check("comment_import_batches_size_positive", sql`${table.sizeBytes} > 0`),
    check(
      "comment_import_batches_state_valid",
      sql`${table.state} in ('queued', 'processing', 'completed', 'failed')`,
    ),
  ],
);

export const comments = pgTable(
  "comments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    generationBatchId: uuid("generation_batch_id")
      .notNull()
      .references(() => generationBatches.id, { onDelete: "restrict" }),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "restrict" }),
    purchaseOrderId: uuid("purchase_order_id")
      .notNull()
      .references(() => purchaseOrders.id, { onDelete: "restrict" }),
    round: integer("round").notNull(),
    content: text("content").notNull(),
    sourceFileId: uuid("source_file_id").references(() => sourceFiles.id, {
      onDelete: "restrict",
    }),
    commentImportBatchId: uuid("comment_import_batch_id").references(
      () => commentImportBatches.id,
      { onDelete: "restrict" },
    ),
    importedBy: uuid("imported_by").references(() => users.id, {
      onDelete: "restrict",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("comments_batch_customer_po_round_unique").on(
      table.generationBatchId,
      table.customerId,
      table.purchaseOrderId,
      table.round,
    ),
    index("comments_po_created_index").on(
      table.purchaseOrderId,
      table.createdAt,
    ),
    check("comments_round_positive", sql`${table.round} > 0`),
    foreignKey({
      columns: [table.purchaseOrderId, table.customerId],
      foreignColumns: [purchaseOrders.id, purchaseOrders.customerId],
      name: "comments_po_customer_fk",
    }).onDelete("restrict"),
  ],
);
