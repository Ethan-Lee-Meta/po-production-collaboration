import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

import { customers } from "./customers.js";
import { users } from "./identity.js";
import { purchaseOrders } from "./purchase-orders.js";
import {
  purchaseOrderWorkflowSnapshots,
  statusValues,
} from "./workflow.js";

export const styleImages = pgTable(
  "style_images",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    purchaseOrderId: uuid("purchase_order_id")
      .notNull()
      .references(() => purchaseOrders.id, { onDelete: "restrict" }),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "restrict" }),
    workflowSnapshotId: uuid("workflow_snapshot_id")
      .notNull()
      .references(() => purchaseOrderWorkflowSnapshots.id, {
        onDelete: "restrict",
      }),
    statusValueId: uuid("status_value_id")
      .notNull()
      .references(() => statusValues.id, { onDelete: "restrict" }),
    source: varchar("source", { length: 20 }).notNull(),
    originalName: text("original_name").notNull(),
    storageKey: text("storage_key").notNull(),
    mediaType: varchar("media_type", { length: 100 }).notNull(),
    sha256: varchar("sha256", { length: 64 }).notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    createdBy: uuid("created_by").references(() => users.id, {
      onDelete: "restrict",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check(
      "style_images_source_check",
      sql`${table.source} in ('import', 'manual')`,
    ),
    check("style_images_size_check", sql`${table.sizeBytes} > 0`),
    index("style_images_purchase_order_created_idx").on(
      table.purchaseOrderId,
      table.createdAt,
    ),
    index("style_images_snapshot_idx").on(table.workflowSnapshotId),
    index("style_images_status_value_idx").on(table.statusValueId),
    index("style_images_sha256_idx").on(table.sha256),
  ],
);
