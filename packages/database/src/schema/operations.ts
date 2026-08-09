import { sql } from "drizzle-orm";
import {
  check,
  index,
  pgTable,
  primaryKey,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

import { users } from "./identity.js";

export const environmentInstances = pgTable(
  "environment_instances",
  {
    key: varchar("key", { length: 32 }).primaryKey(),
    instanceId: uuid("instance_id").notNull(),
    environment: varchar("environment", { length: 64 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    adoptedAt: timestamp("adopted_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("environment_instances_instance_unique").on(table.instanceId),
    check("environment_instances_singleton", sql`${table.key} = 'primary'`),
    check(
      "environment_instances_environment_valid",
      sql`${table.environment} ~ '^[a-z][a-z0-9-]*$'`,
    ),
  ],
);

export const referenceFieldOwnership = pgTable(
  "reference_field_ownership",
  {
    recordType: varchar("record_type", { length: 80 }).notNull(),
    recordKey: varchar("record_key", { length: 160 }).notNull(),
    fieldName: varchar("field_name", { length: 100 }).notNull(),
    owner: varchar("owner", { length: 30 }).default("seed").notNull(),
    seedValueHash: varchar("seed_value_hash", { length: 64 }),
    updatedBy: uuid("updated_by").references(() => users.id, {
      onDelete: "restrict",
    }),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.recordType, table.recordKey, table.fieldName],
    }),
    index("reference_field_ownership_owner_index").on(
      table.owner,
      table.updatedAt,
    ),
    check(
      "reference_field_ownership_owner_valid",
      sql`${table.owner} in ('seed', 'administrator')`,
    ),
    check(
      "reference_field_ownership_hash_valid",
      sql`${table.seedValueHash} is null or ${table.seedValueHash} ~ '^[0-9a-f]{64}$'`,
    ),
  ],
);
