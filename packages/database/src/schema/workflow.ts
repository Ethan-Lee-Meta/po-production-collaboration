import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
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

import { customers } from "./customers.js";
import {
  progressNodeStateEnum,
  workflowFieldTypeEnum,
  workflowVersionStateEnum,
} from "./enums.js";
import { users } from "./identity.js";
import { purchaseOrders } from "./purchase-orders.js";

export const workflowTemplates = pgTable(
  "workflow_templates",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    code: varchar("code", { length: 80 }).notNull(),
    name: varchar("name", { length: 120 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [uniqueIndex("workflow_templates_code_unique").on(table.code)],
);

export const workflowTemplateVersions = pgTable(
  "workflow_template_versions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    templateId: uuid("template_id")
      .notNull()
      .references(() => workflowTemplates.id, { onDelete: "restrict" }),
    version: integer("version").notNull(),
    state: workflowVersionStateEnum("state").default("draft").notNull(),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => users.id, {
      onDelete: "restrict",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("workflow_template_versions_template_version_unique").on(
      table.templateId,
      table.version,
    ),
    check(
      "workflow_template_versions_version_positive",
      sql`${table.version} > 0`,
    ),
  ],
);

export const workflowStages = pgTable(
  "workflow_stages",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workflowVersionId: uuid("workflow_version_id")
      .notNull()
      .references(() => workflowTemplateVersions.id, { onDelete: "cascade" }),
    key: varchar("key", { length: 100 }).notNull(),
    label: varchar("label", { length: 120 }).notNull(),
    roleKey: varchar("role_key", { length: 80 }).notNull(),
    sequence: integer("sequence").notNull(),
    assignmentStrategy: varchar("assignment_strategy", { length: 80 })
      .default("role")
      .notNull(),
    settings: jsonb("settings")
      .$type<Record<string, unknown>>()
      .default(sql`'{}'::jsonb`)
      .notNull(),
  },
  (table) => [
    uniqueIndex("workflow_stages_version_key_unique").on(
      table.workflowVersionId,
      table.key,
    ),
    uniqueIndex("workflow_stages_version_sequence_unique").on(
      table.workflowVersionId,
      table.sequence,
    ),
    check("workflow_stages_sequence_nonnegative", sql`${table.sequence} >= 0`),
  ],
);

export const workflowFields = pgTable(
  "workflow_fields",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    stageId: uuid("stage_id")
      .notNull()
      .references(() => workflowStages.id, { onDelete: "cascade" }),
    key: varchar("key", { length: 100 }).notNull(),
    label: varchar("label", { length: 160 }).notNull(),
    type: workflowFieldTypeEnum("type").notNull(),
    sequence: integer("sequence").notNull(),
    required: boolean("required").default(true).notNull(),
    controlsRelease: boolean("controls_release").default(false).notNull(),
    unit: varchar("unit", { length: 30 }),
    settings: jsonb("settings")
      .$type<Record<string, unknown>>()
      .default(sql`'{}'::jsonb`)
      .notNull(),
  },
  (table) => [
    uniqueIndex("workflow_fields_stage_key_unique").on(
      table.stageId,
      table.key,
    ),
    uniqueIndex("workflow_fields_stage_sequence_unique").on(
      table.stageId,
      table.sequence,
    ),
    check("workflow_fields_sequence_nonnegative", sql`${table.sequence} >= 0`),
  ],
);

export const purchaseOrderWorkflowSnapshots = pgTable(
  "purchase_order_workflow_snapshots",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    purchaseOrderId: uuid("purchase_order_id")
      .notNull()
      .references(() => purchaseOrders.id, { onDelete: "restrict" }),
    workflowVersionId: uuid("workflow_version_id")
      .notNull()
      .references(() => workflowTemplateVersions.id, { onDelete: "restrict" }),
    definition: jsonb("definition").$type<Record<string, unknown>>().notNull(),
    activatedBy: uuid("activated_by").references(() => users.id, {
      onDelete: "restrict",
    }),
    activatedAt: timestamp("activated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("purchase_order_workflow_snapshots_po_unique").on(
      table.purchaseOrderId,
    ),
  ],
);

export const statusValues = pgTable(
  "status_values",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    purchaseOrderId: uuid("purchase_order_id")
      .notNull()
      .references(() => purchaseOrders.id, { onDelete: "restrict" }),
    workflowSnapshotId: uuid("workflow_snapshot_id")
      .notNull()
      .references(() => purchaseOrderWorkflowSnapshots.id, {
        onDelete: "restrict",
      }),
    stageKey: varchar("stage_key", { length: 100 }).notNull(),
    fieldKey: varchar("field_key", { length: 100 }).notNull(),
    value: jsonb("value").$type<unknown>(),
    numericValue: integer("numeric_value"),
    state: progressNodeStateEnum("state").default("locked").notNull(),
    manuallyCompleted: boolean("manually_completed").default(false).notNull(),
    version: integer("version").default(0).notNull(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    updatedBy: uuid("updated_by").references(() => users.id, {
      onDelete: "restrict",
    }),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("status_values_snapshot_field_unique").on(
      table.workflowSnapshotId,
      table.fieldKey,
    ),
    index("status_values_po_stage_index").on(
      table.purchaseOrderId,
      table.stageKey,
    ),
    check(
      "status_values_numeric_value_nonnegative",
      sql`${table.numericValue} is null or ${table.numericValue} >= 0`,
    ),
    check("status_values_version_nonnegative", sql`${table.version} >= 0`),
  ],
);

export const statusEvents = pgTable(
  "status_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "restrict" }),
    purchaseOrderId: uuid("purchase_order_id")
      .notNull()
      .references(() => purchaseOrders.id, { onDelete: "restrict" }),
    statusValueId: uuid("status_value_id")
      .notNull()
      .references(() => statusValues.id, { onDelete: "restrict" }),
    stageKey: varchar("stage_key", { length: 100 }).notNull(),
    fieldKey: varchar("field_key", { length: 100 }).notNull(),
    eventType: varchar("event_type", { length: 80 }).notNull(),
    oldValue: jsonb("old_value").$type<unknown>(),
    newValue: jsonb("new_value").$type<unknown>(),
    quantityDelta: integer("quantity_delta"),
    cumulativeQuantity: integer("cumulative_quantity"),
    releasedQuantity: integer("released_quantity"),
    actorId: uuid("actor_id").references(() => users.id, {
      onDelete: "restrict",
    }),
    sourceClient: varchar("source_client", { length: 50 }).notNull(),
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("status_events_po_created_index").on(
      table.purchaseOrderId,
      table.createdAt,
    ),
    index("status_events_customer_created_index").on(
      table.customerId,
      table.createdAt,
    ),
    check(
      "status_events_cumulative_nonnegative",
      sql`${table.cumulativeQuantity} is null or ${table.cumulativeQuantity} >= 0`,
    ),
    check(
      "status_events_released_nonnegative",
      sql`${table.releasedQuantity} is null or ${table.releasedQuantity} >= 0`,
    ),
    foreignKey({
      columns: [table.purchaseOrderId, table.customerId],
      foreignColumns: [purchaseOrders.id, purchaseOrders.customerId],
      name: "status_events_po_customer_fk",
    }).onDelete("restrict"),
  ],
);
