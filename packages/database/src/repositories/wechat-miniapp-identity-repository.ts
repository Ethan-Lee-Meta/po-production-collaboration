import type { RoleKey } from "@po-flow/contracts";
import { and, desc, eq, inArray, isNull, ne } from "drizzle-orm";

import type { Database } from "../client.js";
import { auditEvents } from "../schema/audit.js";
import { roles, sessions, userRoles, users } from "../schema/identity.js";
import { wechatMiniappIdentities } from "../schema/wechat-miniapp-identities.js";

export interface WechatMiniappIdentityRecord {
  bindingCode: string;
  boundAt: Date | null;
  firstSeenAt: Date;
  id: string;
  roleKeys: RoleKey[];
  lastSeenAt: Date;
  userDisplayName: string | null;
  userId: string | null;
  username: string | null;
  wechatNickname: string | null;
}

export interface WechatMiniappUserRecord {
  displayName: string;
  id: string;
  roleKeys: string[];
  username: string;
}

export interface WechatMiniappRoleRecord {
  key: RoleKey;
  name: string;
}

async function userRoleKeys(
  database: Database,
): Promise<Map<string, RoleKey[]>> {
  const rows = await database
    .select({ userId: userRoles.userId, roleKey: roles.key })
    .from(userRoles)
    .innerJoin(roles, eq(userRoles.roleId, roles.id));
  const byUser = new Map<string, RoleKey[]>();
  for (const row of rows) {
    const keys = byUser.get(row.userId) ?? [];
    const roleKey = row.roleKey as RoleKey;
    if (!keys.includes(roleKey)) keys.push(roleKey);
    byUser.set(row.userId, keys);
  }
  return byUser;
}

export class WechatMiniappIdentityRepository {
  constructor(private readonly database: Database) {}

  async observe(input: {
    appId: string;
    bindingCode: string;
    openidHash: string;
    requestId?: string;
    sourceClient?: string;
    now?: Date;
  }): Promise<{ id: string; bindingCode: string; userId: string | null }> {
    const now = input.now ?? new Date();
    return this.database.transaction(async (transaction) => {
      const [created] = await transaction
        .insert(wechatMiniappIdentities)
        .values({
          appId: input.appId,
          bindingCode: input.bindingCode,
          openidHash: input.openidHash,
          firstSeenAt: now,
          lastSeenAt: now,
        })
        .onConflictDoNothing({
          target: [
            wechatMiniappIdentities.appId,
            wechatMiniappIdentities.openidHash,
          ],
        })
        .returning({
          bindingCode: wechatMiniappIdentities.bindingCode,
          id: wechatMiniappIdentities.id,
          userId: wechatMiniappIdentities.userId,
        });
      if (created) return created;

      const [existing] = await transaction
        .select({
          archivedAt: wechatMiniappIdentities.archivedAt,
          bindingCode: wechatMiniappIdentities.bindingCode,
          id: wechatMiniappIdentities.id,
          userId: wechatMiniappIdentities.userId,
        })
        .from(wechatMiniappIdentities)
        .where(
          and(
            eq(wechatMiniappIdentities.appId, input.appId),
            eq(wechatMiniappIdentities.openidHash, input.openidHash),
          ),
        )
        .for("update")
        .limit(1);
      if (!existing)
        throw new Error("Miniapp identity upsert returned no record");

      await transaction
        .update(wechatMiniappIdentities)
        .set({ archivedAt: null, lastSeenAt: now })
        .where(eq(wechatMiniappIdentities.id, existing.id));
      if (existing.archivedAt) {
        await transaction.insert(auditEvents).values({
          action: "miniapp_identity.restored",
          actorId: existing.userId,
          entityId: existing.id,
          entityType: "wechat_miniapp_identity",
          oldValue: { archivedAt: existing.archivedAt.toISOString() },
          newValue: { archivedAt: null, bindingCode: existing.bindingCode },
          requestId: input.requestId,
          sourceClient: input.sourceClient ?? "miniapp",
        });
      }
      return {
        bindingCode: existing.bindingCode,
        id: existing.id,
        userId: existing.userId,
      };
    });
  }

  async list(appId: string): Promise<WechatMiniappIdentityRecord[]> {
    const [records, roleMap] = await Promise.all([
      this.database
        .select({
          bindingCode: wechatMiniappIdentities.bindingCode,
          boundAt: wechatMiniappIdentities.boundAt,
          firstSeenAt: wechatMiniappIdentities.firstSeenAt,
          id: wechatMiniappIdentities.id,
          lastSeenAt: wechatMiniappIdentities.lastSeenAt,
          userDisplayName: users.displayName,
          userId: wechatMiniappIdentities.userId,
          username: users.username,
          wechatNickname: wechatMiniappIdentities.wechatNickname,
        })
        .from(wechatMiniappIdentities)
        .leftJoin(users, eq(wechatMiniappIdentities.userId, users.id))
        .where(
          and(
            eq(wechatMiniappIdentities.appId, appId),
            isNull(wechatMiniappIdentities.archivedAt),
          ),
        )
        .orderBy(desc(wechatMiniappIdentities.lastSeenAt)),
      userRoleKeys(this.database),
    ]);
    return records.map((record) => ({
      ...record,
      roleKeys: record.userId ? (roleMap.get(record.userId) ?? []) : [],
    }));
  }

  async listAssignableRoles(): Promise<WechatMiniappRoleRecord[]> {
    const rows = await this.database
      .select({ key: roles.key, name: roles.name })
      .from(roles)
      .orderBy(roles.name);
    return rows.map(({ key, name }) => ({ key: key as RoleKey, name }));
  }

  async listAssignableUsers(): Promise<WechatMiniappUserRecord[]> {
    const [roleMap, activeUsers] = await Promise.all([
      userRoleKeys(this.database),
      this.database
        .select({
          displayName: users.displayName,
          id: users.id,
          username: users.username,
        })
        .from(users)
        .where(eq(users.state, "active"))
        .orderBy(users.displayName),
    ]);
    return activeUsers.map((user) => ({
      ...user,
      roleKeys: roleMap.get(user.id) ?? [],
    }));
  }

  async assignRoles(input: {
    actorId: string;
    appId: string;
    displayName: string | null;
    identityId: string;
    passwordHash: string;
    requestId: string;
    roleKeys: RoleKey[];
    sourceClient: string;
    now?: Date;
  }): Promise<WechatMiniappIdentityRecord | null> {
    const now = input.now ?? new Date();
    const requestedRoleKeys = [...new Set(input.roleKeys)];
    return this.database.transaction(async (transaction) => {
      const [identity] = await transaction
        .select({
          bindingCode: wechatMiniappIdentities.bindingCode,
          id: wechatMiniappIdentities.id,
          userDisplayName: users.displayName,
          userId: wechatMiniappIdentities.userId,
        })
        .from(wechatMiniappIdentities)
        .leftJoin(users, eq(wechatMiniappIdentities.userId, users.id))
        .where(
          and(
            eq(wechatMiniappIdentities.id, input.identityId),
            eq(wechatMiniappIdentities.appId, input.appId),
          ),
        )
        .for("update", { of: wechatMiniappIdentities })
        .limit(1);
      if (!identity) return null;
      const previousRoleRows = identity.userId
        ? await transaction
            .select({ key: roles.key })
            .from(userRoles)
            .innerJoin(roles, eq(userRoles.roleId, roles.id))
            .where(eq(userRoles.userId, identity.userId))
        : [];
      const previousRoleKeys = previousRoleRows.map(
        ({ key }) => key as RoleKey,
      );

      const assignedRoles = requestedRoleKeys.length
        ? await transaction
            .select({ id: roles.id, key: roles.key })
            .from(roles)
            .where(inArray(roles.key, requestedRoleKeys))
        : [];
      if (assignedRoles.length !== requestedRoleKeys.length) return null;

      const managedUsername = `wxid_${identity.id.replaceAll("-", "").toLowerCase()}`;
      const [existingManagedUser] = await transaction
        .select({ id: users.id })
        .from(users)
        .where(eq(users.username, managedUsername))
        .limit(1);

      let nextUserId: string | null = null;
      if (requestedRoleKeys.length > 0) {
        if (!input.displayName) return null;
        if (existingManagedUser) {
          nextUserId = existingManagedUser.id;
          await transaction
            .update(users)
            .set({
              displayName: input.displayName,
              state: "active",
              updatedAt: now,
            })
            .where(eq(users.id, nextUserId));
        } else {
          const [created] = await transaction
            .insert(users)
            .values({
              displayName: input.displayName,
              mustChangePassword: false,
              passwordHash: input.passwordHash,
              state: "active",
              username: managedUsername,
            })
            .returning({ id: users.id });
          if (!created) throw new Error("Managed miniapp user insert failed");
          nextUserId = created.id;
        }

        await transaction
          .delete(userRoles)
          .where(eq(userRoles.userId, nextUserId));
        await transaction.insert(userRoles).values(
          assignedRoles.map((role) => ({
            roleId: role.id,
            userId: nextUserId as string,
          })),
        );
      } else if (existingManagedUser) {
        await transaction
          .update(users)
          .set({
            state: "disabled",
            updatedAt: now,
          })
          .where(eq(users.id, existingManagedUser.id));
        await transaction
          .delete(userRoles)
          .where(eq(userRoles.userId, existingManagedUser.id));
      }

      const previousUserId = identity.userId;
      await transaction
        .update(wechatMiniappIdentities)
        .set({
          boundAt: nextUserId ? now : null,
          boundBy: nextUserId ? input.actorId : null,
          userId: nextUserId,
        })
        .where(eq(wechatMiniappIdentities.id, identity.id));

      const revokeUserIds = new Set(
        [previousUserId, nextUserId].filter((userId): userId is string =>
          Boolean(userId),
        ),
      );
      for (const userId of revokeUserIds) {
        await transaction
          .update(sessions)
          .set({ revokedAt: now })
          .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));
      }

      await transaction.insert(auditEvents).values({
        action: nextUserId
          ? "miniapp_identity.roles_assigned"
          : "miniapp_identity.unassigned",
        actorId: input.actorId,
        entityId: identity.id,
        entityType: "wechat_miniapp_identity",
        oldValue: {
          displayName: identity.userDisplayName,
          roleKeys: previousRoleKeys,
          userId: previousUserId,
        },
        newValue: {
          bindingCode: identity.bindingCode,
          displayName: input.displayName,
          roleKeys: requestedRoleKeys,
          userId: nextUserId,
        },
        requestId: input.requestId,
        sourceClient: input.sourceClient,
      });

      const [updated] = await transaction
        .select({
          bindingCode: wechatMiniappIdentities.bindingCode,
          boundAt: wechatMiniappIdentities.boundAt,
          firstSeenAt: wechatMiniappIdentities.firstSeenAt,
          id: wechatMiniappIdentities.id,
          lastSeenAt: wechatMiniappIdentities.lastSeenAt,
          userDisplayName: users.displayName,
          userId: wechatMiniappIdentities.userId,
          username: users.username,
          wechatNickname: wechatMiniappIdentities.wechatNickname,
        })
        .from(wechatMiniappIdentities)
        .leftJoin(users, eq(wechatMiniappIdentities.userId, users.id))
        .where(eq(wechatMiniappIdentities.id, identity.id))
        .limit(1);
      return updated
        ? {
            ...updated,
            roleKeys: requestedRoleKeys,
          }
        : null;
    });
  }

  async assign(input: {
    appId: string;
    identityId: string;
    userId: string | null;
    actorId: string;
    requestId: string;
    sourceClient: string;
    now?: Date;
  }): Promise<WechatMiniappIdentityRecord | null> {
    const now = input.now ?? new Date();
    return this.database.transaction(async (transaction) => {
      const [identity] = await transaction
        .select({
          bindingCode: wechatMiniappIdentities.bindingCode,
          id: wechatMiniappIdentities.id,
          userId: wechatMiniappIdentities.userId,
        })
        .from(wechatMiniappIdentities)
        .where(
          and(
            eq(wechatMiniappIdentities.id, input.identityId),
            eq(wechatMiniappIdentities.appId, input.appId),
          ),
        )
        .for("update")
        .limit(1);
      if (!identity) return null;

      let movedTargetUser = false;
      if (input.userId) {
        const [targetUser] = await transaction
          .select({ id: users.id })
          .from(users)
          .where(and(eq(users.id, input.userId), eq(users.state, "active")))
          .limit(1);
        if (!targetUser) return null;

        const [existingTargetIdentity] = await transaction
          .select({ id: wechatMiniappIdentities.id })
          .from(wechatMiniappIdentities)
          .where(
            and(
              eq(wechatMiniappIdentities.appId, input.appId),
              eq(wechatMiniappIdentities.userId, input.userId),
              ne(wechatMiniappIdentities.id, input.identityId),
            ),
          )
          .limit(1);
        movedTargetUser = Boolean(existingTargetIdentity);
        if (existingTargetIdentity) {
          await transaction
            .update(wechatMiniappIdentities)
            .set({ boundAt: null, boundBy: null, userId: null })
            .where(eq(wechatMiniappIdentities.id, existingTargetIdentity.id));
        }
      }

      const previousUserId = identity.userId;
      await transaction
        .update(wechatMiniappIdentities)
        .set({
          boundAt: input.userId ? now : null,
          boundBy: input.userId ? input.actorId : null,
          userId: input.userId,
        })
        .where(eq(wechatMiniappIdentities.id, input.identityId));

      const revokeUserIds = new Set<string>();
      if (previousUserId && previousUserId !== input.userId) {
        revokeUserIds.add(previousUserId);
      }
      if (movedTargetUser && input.userId) revokeUserIds.add(input.userId);
      for (const userId of revokeUserIds) {
        await transaction
          .update(sessions)
          .set({ revokedAt: now })
          .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));
      }

      await transaction.insert(auditEvents).values({
        action: input.userId
          ? "miniapp_identity.bound"
          : "miniapp_identity.unbound",
        actorId: input.actorId,
        entityId: input.identityId,
        entityType: "wechat_miniapp_identity",
        oldValue: { userId: previousUserId },
        newValue: { bindingCode: identity.bindingCode, userId: input.userId },
        requestId: input.requestId,
        sourceClient: input.sourceClient,
      });

      const [updated] = await transaction
        .select({
          bindingCode: wechatMiniappIdentities.bindingCode,
          boundAt: wechatMiniappIdentities.boundAt,
          firstSeenAt: wechatMiniappIdentities.firstSeenAt,
          id: wechatMiniappIdentities.id,
          lastSeenAt: wechatMiniappIdentities.lastSeenAt,
          userDisplayName: users.displayName,
          userId: wechatMiniappIdentities.userId,
          username: users.username,
          wechatNickname: wechatMiniappIdentities.wechatNickname,
        })
        .from(wechatMiniappIdentities)
        .leftJoin(users, eq(wechatMiniappIdentities.userId, users.id))
        .where(eq(wechatMiniappIdentities.id, input.identityId))
        .limit(1);
      if (!updated) return null;
      const assignedRoleRows = updated.userId
        ? await transaction
            .select({ key: roles.key })
            .from(userRoles)
            .innerJoin(roles, eq(userRoles.roleId, roles.id))
            .where(eq(userRoles.userId, updated.userId))
        : [];
      return {
        ...updated,
        roleKeys: assignedRoleRows.map(({ key }) => key as RoleKey),
      };
    });
  }

  async archive(input: {
    actorId: string;
    appId: string;
    identityId: string;
    requestId: string;
    sourceClient: string;
    now?: Date;
  }): Promise<"archived" | "assigned" | "not_found"> {
    const now = input.now ?? new Date();
    return this.database.transaction(async (transaction) => {
      const [identity] = await transaction
        .select({
          archivedAt: wechatMiniappIdentities.archivedAt,
          bindingCode: wechatMiniappIdentities.bindingCode,
          id: wechatMiniappIdentities.id,
          userId: wechatMiniappIdentities.userId,
        })
        .from(wechatMiniappIdentities)
        .where(
          and(
            eq(wechatMiniappIdentities.id, input.identityId),
            eq(wechatMiniappIdentities.appId, input.appId),
          ),
        )
        .for("update")
        .limit(1);
      if (!identity || identity.archivedAt) return "not_found";
      if (identity.userId) return "assigned";

      await transaction
        .update(wechatMiniappIdentities)
        .set({ archivedAt: now })
        .where(eq(wechatMiniappIdentities.id, identity.id));
      await transaction.insert(auditEvents).values({
        action: "miniapp_identity.archived",
        actorId: input.actorId,
        entityId: identity.id,
        entityType: "wechat_miniapp_identity",
        oldValue: { archivedAt: null },
        newValue: {
          archivedAt: now.toISOString(),
          bindingCode: identity.bindingCode,
        },
        requestId: input.requestId,
        sourceClient: input.sourceClient,
      });
      return "archived";
    });
  }

  async updateNicknameForUser(input: {
    actorId: string;
    appId: string;
    nickname: string;
    requestId: string;
    sourceClient: string;
    userId: string;
    now?: Date;
  }): Promise<{ wechatNickname: string } | null> {
    return this.database.transaction(async (transaction) => {
      const [identity] = await transaction
        .select({
          id: wechatMiniappIdentities.id,
          wechatNickname: wechatMiniappIdentities.wechatNickname,
        })
        .from(wechatMiniappIdentities)
        .where(
          and(
            eq(wechatMiniappIdentities.appId, input.appId),
            eq(wechatMiniappIdentities.userId, input.userId),
            isNull(wechatMiniappIdentities.archivedAt),
          ),
        )
        .for("update")
        .limit(1);
      if (!identity) return null;

      await transaction
        .update(wechatMiniappIdentities)
        .set({ wechatNickname: input.nickname })
        .where(eq(wechatMiniappIdentities.id, identity.id));
      await transaction.insert(auditEvents).values({
        action: "miniapp_identity.nickname_updated",
        actorId: input.actorId,
        entityId: identity.id,
        entityType: "wechat_miniapp_identity",
        oldValue: { wechatNickname: identity.wechatNickname },
        newValue: { wechatNickname: input.nickname },
        requestId: input.requestId,
        sourceClient: input.sourceClient,
      });
      return { wechatNickname: input.nickname };
    });
  }

  async profileForUser(
    appId: string,
    userId: string,
  ): Promise<{ bindingCode: string; wechatNickname: string | null } | null> {
    const [identity] = await this.database
      .select({
        bindingCode: wechatMiniappIdentities.bindingCode,
        wechatNickname: wechatMiniappIdentities.wechatNickname,
      })
      .from(wechatMiniappIdentities)
      .where(
        and(
          eq(wechatMiniappIdentities.appId, appId),
          eq(wechatMiniappIdentities.userId, userId),
          isNull(wechatMiniappIdentities.archivedAt),
        ),
      )
      .limit(1);
    return identity ?? null;
  }
}
