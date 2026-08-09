import type {
  CustomerCandidateData,
  CustomerProfileCandidate,
} from "@po-flow/contracts";
import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  jsonb,
  pgTable,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

import { tradeProfiles } from "./business-documents.js";
import { customers } from "./customers.js";
import { users } from "./identity.js";
import { sourceFiles } from "./purchase-orders.js";

type CandidateFieldSources = CustomerProfileCandidate["fieldSources"];

export const customerProfileCandidates = pgTable(
  "customer_profile_candidates",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    customerId: uuid("customer_id").references(() => customers.id, {
      onDelete: "restrict",
    }),
    customerCode: varchar("customer_code", { length: 30 }),
    role: varchar("role", { length: 30 }).notNull(),
    proposedData: jsonb("proposed_data")
      .$type<CustomerCandidateData>()
      .notNull(),
    deduplicationKey: varchar("deduplication_key", { length: 64 }).notNull(),
    confidence: real("confidence").notNull(),
    status: varchar("status", { length: 30 }).default("pending").notNull(),
    sourceFileId: uuid("source_file_id").references(() => sourceFiles.id, {
      onDelete: "set null",
    }),
    sourceOriginalName: text("source_original_name"),
    parserKey: varchar("parser_key", { length: 100 }),
    parserVersion: varchar("parser_version", { length: 50 }),
    fieldSources: jsonb("field_sources")
      .$type<CandidateFieldSources>()
      .default(sql`'[]'::jsonb`)
      .notNull(),
    matchEvidence: jsonb("match_evidence")
      .$type<Record<string, unknown>>()
      .default(sql`'{}'::jsonb`)
      .notNull(),
    targetProfileId: uuid("target_profile_id").references(
      () => tradeProfiles.id,
      { onDelete: "set null" },
    ),
    decisionReason: text("decision_reason"),
    decidedBy: uuid("decided_by").references(() => users.id, {
      onDelete: "restrict",
    }),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    version: integer("version").default(1).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("customer_profile_candidates_customer_status_index").on(
      table.customerId,
      table.status,
      table.createdAt,
    ),
    index("customer_profile_candidates_source_index").on(table.sourceFileId),
    index("customer_profile_candidates_status_created_index").on(
      table.status,
      table.createdAt,
    ),
    uniqueIndex("customer_profile_candidates_pending_dedupe_unique")
      .on(table.deduplicationKey)
      .where(sql`${table.status} = 'pending'`),
    check(
      "customer_profile_candidates_role_valid",
      sql`${table.role} in ('customer', 'consignee', 'notify_party')`,
    ),
    check(
      "customer_profile_candidates_status_valid",
      sql`${table.status} in ('pending', 'accepted', 'merged', 'rejected')`,
    ),
    check(
      "customer_profile_candidates_confidence_valid",
      sql`${table.confidence} >= 0 and ${table.confidence} <= 1`,
    ),
    check(
      "customer_profile_candidates_version_positive",
      sql`${table.version} > 0`,
    ),
    check(
      "customer_profile_candidates_data_nonempty",
      sql`jsonb_typeof(${table.proposedData}) = 'object' and ${table.proposedData} <> '{}'::jsonb`,
    ),
  ],
);
