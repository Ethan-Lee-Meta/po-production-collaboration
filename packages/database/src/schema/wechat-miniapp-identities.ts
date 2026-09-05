import {
  index,
  jsonb,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

import { users } from "./identity.js";

export const wechatMiniappIdentities = pgTable(
  "wechat_miniapp_identities",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    appId: varchar("app_id", { length: 64 }).notNull(),
    openidHash: varchar("openid_hash", { length: 64 }).notNull(),
    bindingCode: varchar("binding_code", { length: 32 }).notNull(),
    wechatNickname: varchar("wechat_nickname", { length: 80 }),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    userId: uuid("user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    boundBy: uuid("bound_by").references(() => users.id, {
      onDelete: "set null",
    }),
    boundAt: timestamp("bound_at", { withTimezone: true }),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("wechat_miniapp_identities_app_openid_unique").on(
      table.appId,
      table.openidHash,
    ),
    uniqueIndex("wechat_miniapp_identities_binding_code_unique").on(
      table.bindingCode,
    ),
    uniqueIndex("wechat_miniapp_identities_app_user_unique").on(
      table.appId,
      table.userId,
    ),
    index("wechat_miniapp_identities_last_seen_index").on(table.lastSeenAt),
    index("wechat_miniapp_identities_app_archived_index").on(
      table.appId,
      table.archivedAt,
      table.lastSeenAt,
    ),
    index("wechat_miniapp_identities_user_index").on(table.userId),
  ],
);

export const wechatMiniappInvitations = pgTable(
  "wechat_miniapp_invitations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    appId: varchar("app_id", { length: 64 }).notNull(),
    tokenHash: varchar("token_hash", { length: 64 }).notNull(),
    displayName: varchar("display_name", { length: 120 }).notNull(),
    roleKeys: jsonb("role_keys").$type<string[]>().notNull(),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    claimedByIdentityId: uuid("claimed_by_identity_id").references(
      () => wechatMiniappIdentities.id,
      { onDelete: "set null" },
    ),
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("wechat_miniapp_invitations_token_hash_unique").on(
      table.tokenHash,
    ),
    index("wechat_miniapp_invitations_app_created_index").on(
      table.appId,
      table.createdAt,
    ),
  ],
);
