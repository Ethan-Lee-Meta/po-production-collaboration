import type {
  ProgressCorrectionChange,
  ProgressCorrectionStatus,
} from "@po-flow/contracts";
import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { users } from "./identity.js";
import { purchaseOrders } from "./purchase-orders.js";
import { purchaseOrderStageTasks, statusEvents } from "./workflow.js";

export const progressCorrections = pgTable(
  "progress_corrections",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    purchaseOrderId: uuid("purchase_order_id")
      .notNull()
      .references(() => purchaseOrders.id, { onDelete: "cascade" }),
    taskId: uuid("task_id")
      .notNull()
      .references(() => purchaseOrderStageTasks.id, { onDelete: "cascade" }),
    fieldKey: varchar("field_key", { length: 100 }).notNull(),
    stageLabel: text("stage_label").notNull(),
    fieldLabel: text("field_label").notNull(),
    roleKey: varchar("role_key", { length: 80 }).notNull(),
    clientKey: varchar("client_key", { length: 100 }).notNull(),
    expectedVersion: integer("expected_version").notNull(),
    change: jsonb("change").$type<ProgressCorrectionChange>().notNull(),
    sourceEventId: uuid("source_event_id").references(() => statusEvents.id, {
      onDelete: "cascade",
    }),
    quantityDelta: integer("quantity_delta"),
    beforeValue: jsonb("before_value").$type<unknown>(),
    afterValue: jsonb("after_value").$type<unknown>(),
    status: varchar("status", { length: 16 })
      .$type<ProgressCorrectionStatus>()
      .notNull(),
    reason: text("reason").notNull(),
    reviewReason: text("review_reason"),
    decisionNote: text("decision_note"),
    requestedBy: uuid("requested_by")
      .notNull()
      .references(() => users.id),
    reviewedBy: uuid("reviewed_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("progress_corrections_actor_key_unique").on(
      t.requestedBy,
      t.clientKey,
    ),
    index("progress_corrections_po_index").on(t.purchaseOrderId, t.createdAt),
    index("progress_corrections_entry_index").on(t.sourceEventId),
    check(
      "progress_corrections_status_valid",
      sql`${t.status} in ('pending','applied','rejected')`,
    ),
  ],
);
