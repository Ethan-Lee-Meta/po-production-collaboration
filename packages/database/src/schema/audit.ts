import {
  foreignKey,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

import { customers } from "./customers.js";
import { users } from "./identity.js";
import { purchaseOrders } from "./purchase-orders.js";

export const auditEvents = pgTable(
  "audit_events",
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
    actorId: uuid("actor_id").references(() => users.id, {
      onDelete: "restrict",
    }),
    action: varchar("action", { length: 120 }).notNull(),
    entityType: varchar("entity_type", { length: 100 }).notNull(),
    entityId: uuid("entity_id"),
    oldValue: jsonb("old_value").$type<unknown>(),
    newValue: jsonb("new_value").$type<unknown>(),
    reason: text("reason"),
    requestId: varchar("request_id", { length: 100 }),
    sourceClient: varchar("source_client", { length: 50 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("audit_events_created_index").on(table.createdAt, table.id),
    index("audit_events_source_created_index").on(
      table.sourceClient,
      table.createdAt,
    ),
    index("audit_events_po_created_index").on(
      table.purchaseOrderId,
      table.createdAt,
    ),
    index("audit_events_customer_created_index").on(
      table.customerId,
      table.createdAt,
    ),
    index("audit_events_actor_created_index").on(
      table.actorId,
      table.createdAt,
    ),
    foreignKey({
      columns: [table.purchaseOrderId, table.customerId],
      foreignColumns: [purchaseOrders.id, purchaseOrders.customerId],
      name: "audit_events_po_customer_fk",
    }).onDelete("restrict"),
  ],
);
