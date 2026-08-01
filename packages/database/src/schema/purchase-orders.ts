import { sql } from "drizzle-orm";
import {
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

import { customers } from "./customers.js";
import { purchaseOrderStateEnum, sourceFileStateEnum } from "./enums.js";
import { users } from "./identity.js";

export const purchaseOrders = pgTable(
  "purchase_orders",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "restrict" }),
    poNumber: varchar("po_number", { length: 100 }).notNull(),
    batchNumber: varchar("batch_number", { length: 30 }).notNull(),
    customerStyle: varchar("customer_style", { length: 120 }).notNull(),
    descriptionOriginal: text("description_original"),
    descriptionZh: text("description_zh").notNull(),
    colorOriginal: varchar("color_original", { length: 120 }),
    colorZh: varchar("color_zh", { length: 120 }).notNull(),
    destinationCountry: varchar("destination_country", { length: 2 }).notNull(),
    destinationAddress: text("destination_address"),
    freightMethodOriginal: varchar("freight_method_original", { length: 120 }),
    freightMethodZh: varchar("freight_method_zh", { length: 120 }),
    currency: varchar("currency", { length: 3 }),
    unitPrice: numeric("unit_price", { precision: 16, scale: 4 }),
    orderedQuantity: integer("ordered_quantity").notNull(),
    orderDate: date("order_date", { mode: "string" }).notNull(),
    exFactoryDate: date("ex_factory_date", { mode: "string" }).notNull(),
    state: purchaseOrderStateEnum("state").default("draft").notNull(),
    currentVersion: integer("current_version").default(1).notNull(),
    rowVersion: integer("row_version").default(1).notNull(),
    extraData: jsonb("extra_data")
      .$type<Record<string, unknown>>()
      .default(sql`'{}'::jsonb`)
      .notNull(),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelledBy: uuid("cancelled_by").references(() => users.id, {
      onDelete: "restrict",
    }),
    cancellationReason: text("cancellation_reason"),
    createdBy: uuid("created_by").references(() => users.id, {
      onDelete: "restrict",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("purchase_orders_customer_po_unique").on(
      table.customerId,
      table.poNumber,
    ),
    uniqueIndex("purchase_orders_id_customer_unique").on(
      table.id,
      table.customerId,
    ),
    uniqueIndex("purchase_orders_batch_number_unique").on(table.batchNumber),
    index("purchase_orders_customer_state_index").on(
      table.customerId,
      table.state,
    ),
    index("purchase_orders_ex_factory_date_index").on(table.exFactoryDate),
    index("purchase_orders_updated_at_index").on(table.updatedAt),
    check(
      "purchase_orders_quantity_positive",
      sql`${table.orderedQuantity} > 0`,
    ),
    check("purchase_orders_version_positive", sql`${table.currentVersion} > 0`),
    check("purchase_orders_row_version_positive", sql`${table.rowVersion} > 0`),
    check(
      "purchase_orders_batch_format",
      sql`${table.batchNumber} ~ '^K[0-9]+$'`,
    ),
  ],
);

export const sourceFiles = pgTable(
  "source_files",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    customerId: uuid("customer_id").references(() => customers.id, {
      onDelete: "restrict",
    }),
    purchaseOrderId: uuid("purchase_order_id").references(
      () => purchaseOrders.id,
      {
        onDelete: "restrict",
      },
    ),
    sha256: varchar("sha256", { length: 64 }).notNull(),
    originalName: text("original_name").notNull(),
    storedName: text("stored_name").notNull(),
    storageKey: text("storage_key").notNull(),
    mediaType: varchar("media_type", { length: 150 }).notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    state: sourceFileStateEnum("state").default("uploaded").notNull(),
    parserKey: varchar("parser_key", { length: 100 }),
    parserVersion: varchar("parser_version", { length: 30 }),
    metadata: jsonb("metadata")
      .$type<Record<string, unknown>>()
      .default(sql`'{}'::jsonb`)
      .notNull(),
    uploadedBy: uuid("uploaded_by").references(() => users.id, {
      onDelete: "restrict",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("source_files_sha256_unique").on(table.sha256),
    uniqueIndex("source_files_storage_key_unique").on(table.storageKey),
    index("source_files_customer_created_index").on(
      table.customerId,
      table.createdAt,
    ),
    check("source_files_size_nonnegative", sql`${table.sizeBytes} >= 0`),
    foreignKey({
      columns: [table.purchaseOrderId, table.customerId],
      foreignColumns: [purchaseOrders.id, purchaseOrders.customerId],
      name: "source_files_po_customer_fk",
    }).onDelete("restrict"),
  ],
);

export const purchaseOrderVersions = pgTable(
  "purchase_order_versions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    purchaseOrderId: uuid("purchase_order_id")
      .notNull()
      .references(() => purchaseOrders.id, { onDelete: "restrict" }),
    version: integer("version").notNull(),
    sourceFileId: uuid("source_file_id").references(() => sourceFiles.id, {
      onDelete: "restrict",
    }),
    semanticFingerprint: varchar("semantic_fingerprint", {
      length: 64,
    }).notNull(),
    snapshot: jsonb("snapshot").$type<Record<string, unknown>>().notNull(),
    fieldSources: jsonb("field_sources")
      .$type<Record<string, unknown>>()
      .default(sql`'{}'::jsonb`)
      .notNull(),
    changeReason: text("change_reason"),
    createdBy: uuid("created_by").references(() => users.id, {
      onDelete: "restrict",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("purchase_order_versions_po_version_unique").on(
      table.purchaseOrderId,
      table.version,
    ),
    uniqueIndex("purchase_order_versions_source_file_unique").on(
      table.sourceFileId,
    ),
    index("purchase_order_versions_fingerprint_index").on(
      table.semanticFingerprint,
    ),
    check(
      "purchase_order_versions_version_positive",
      sql`${table.version} > 0`,
    ),
  ],
);
