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

import { jobStateEnum } from "./enums.js";
import { users } from "./identity.js";

export const jobs = pgTable(
  "jobs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    type: varchar("type", { length: 100 }).notNull(),
    state: jobStateEnum("state").default("queued").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    result: jsonb("result").$type<Record<string, unknown>>(),
    attempts: integer("attempts").default(0).notNull(),
    maxAttempts: integer("max_attempts").default(3).notNull(),
    availableAt: timestamp("available_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    lockedAt: timestamp("locked_at", { withTimezone: true }),
    lockedBy: varchar("locked_by", { length: 120 }),
    heartbeatAt: timestamp("heartbeat_at", { withTimezone: true }),
    leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
    executionToken: uuid("execution_token"),
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (table) => [
    index("jobs_claim_index").on(
      table.state,
      table.availableAt,
      table.createdAt,
    ),
    index("jobs_lease_expiry_index").on(table.state, table.leaseExpiresAt),
    check("jobs_attempts_nonnegative", sql`${table.attempts} >= 0`),
    check("jobs_max_attempts_positive", sql`${table.maxAttempts} > 0`),
  ],
);

export const workerHeartbeats = pgTable(
  "worker_heartbeats",
  {
    workerId: varchar("worker_id", { length: 120 }).primaryKey(),
    processStartedAt: timestamp("process_started_at", {
      withTimezone: true,
    }).notNull(),
    heartbeatAt: timestamp("heartbeat_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    currentJobId: uuid("current_job_id").references(() => jobs.id, {
      onDelete: "cascade",
    }),
    currentExecutionToken: uuid("current_execution_token"),
    maintenanceOperationId: uuid("maintenance_operation_id"),
    maintenanceObservedAt: timestamp("maintenance_observed_at", {
      withTimezone: true,
    }),
  },
  (table) => [
    index("worker_heartbeats_heartbeat_index").on(table.heartbeatAt),
    index("worker_heartbeats_maintenance_index").on(
      table.maintenanceOperationId,
      table.maintenanceObservedAt,
    ),
    check(
      "worker_heartbeats_current_job_token_pair",
      sql`(${table.currentJobId} is null and ${table.currentExecutionToken} is null) or (${table.currentJobId} is not null and ${table.currentExecutionToken} is not null)`,
    ),
    check(
      "worker_heartbeats_maintenance_pair",
      sql`(${table.maintenanceOperationId} is null and ${table.maintenanceObservedAt} is null) or (${table.maintenanceOperationId} is not null and ${table.maintenanceObservedAt} is not null)`,
    ),
  ],
);

export const idempotencyRecords = pgTable(
  "idempotency_records",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    actorId: uuid("actor_id").references(() => users.id, {
      onDelete: "restrict",
    }),
    principalKey: varchar("principal_key", { length: 120 }).notNull(),
    scope: varchar("scope", { length: 120 }).notNull(),
    key: varchar("key", { length: 160 }).notNull(),
    requestHash: varchar("request_hash", { length: 64 }).notNull(),
    responseStatus: integer("response_status"),
    responseBody: jsonb("response_body").$type<unknown>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    uniqueIndex("idempotency_records_principal_scope_key_unique").on(
      table.principalKey,
      table.scope,
      table.key,
    ),
    index("idempotency_records_expires_index").on(table.expiresAt),
    check(
      "idempotency_records_response_status_valid",
      sql`${table.responseStatus} is null or (${table.responseStatus} >= 100 and ${table.responseStatus} <= 599)`,
    ),
  ],
);
