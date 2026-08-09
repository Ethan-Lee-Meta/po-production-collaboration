import type {
  PurchaseOrderDocumentData,
  TradeProfileData,
} from "@po-flow/contracts";
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

import { customers } from "./customers.js";
import { users } from "./identity.js";
import { purchaseOrders } from "./purchase-orders.js";

export const tradeProfiles = pgTable(
  "trade_profiles",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    kind: varchar("kind", { length: 30 }).notNull(),
    customerId: uuid("customer_id").references(() => customers.id, {
      onDelete: "restrict",
    }),
    version: integer("version").default(1).notNull(),
    active: boolean("active").default(true).notNull(),
    isDefault: boolean("is_default").default(false).notNull(),
    data: jsonb("data").$type<TradeProfileData>().notNull(),
    createdBy: uuid("created_by").references(() => users.id, {
      onDelete: "restrict",
    }),
    updatedBy: uuid("updated_by").references(() => users.id, {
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
    index("trade_profiles_kind_customer_index").on(
      table.kind,
      table.customerId,
      table.active,
    ),
    uniqueIndex("trade_profiles_active_default_unique")
      .on(table.customerId, table.kind)
      .where(
        sql`${table.active} = true and ${table.isDefault} = true and ${table.customerId} is not null`,
      ),
    check(
      "trade_profiles_kind_valid",
      sql`${table.kind} in ('company', 'customer', 'consignee', 'notify_party')`,
    ),
    check("trade_profiles_version_positive", sql`${table.version} > 0`),
    check(
      "trade_profiles_customer_scope_valid",
      sql`(${table.kind} = 'company' and ${table.customerId} is null) or (${table.kind} <> 'company' and ${table.customerId} is not null)`,
    ),
    check(
      "trade_profiles_default_scope_valid",
      sql`${table.isDefault} = false or (${table.active} = true and ${table.kind} <> 'company' and ${table.customerId} is not null)`,
    ),
  ],
);

export const purchaseOrderDocumentData = pgTable(
  "purchase_order_document_data",
  {
    purchaseOrderId: uuid("purchase_order_id")
      .primaryKey()
      .references(() => purchaseOrders.id, { onDelete: "restrict" }),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "restrict" }),
    version: integer("version").default(1).notNull(),
    data: jsonb("data").$type<PurchaseOrderDocumentData>().notNull(),
    updatedBy: uuid("updated_by").references(() => users.id, {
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
    uniqueIndex("purchase_order_document_data_po_customer_unique").on(
      table.purchaseOrderId,
      table.customerId,
    ),
    index("purchase_order_document_data_customer_updated_index").on(
      table.customerId,
      table.updatedAt,
    ),
    check(
      "purchase_order_document_data_version_positive",
      sql`${table.version} > 0`,
    ),
    foreignKey({
      columns: [table.purchaseOrderId, table.customerId],
      foreignColumns: [purchaseOrders.id, purchaseOrders.customerId],
      name: "purchase_order_document_data_po_customer_fk",
    }).onDelete("restrict"),
  ],
);
