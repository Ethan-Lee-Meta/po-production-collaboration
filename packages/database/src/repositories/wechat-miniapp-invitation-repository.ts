import type { RoleKey } from "@po-flow/contracts";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";

import type { Database } from "../client.js";
import { auditEvents } from "../schema/audit.js";
import { roles, sessions, userRoles, users } from "../schema/identity.js";
import {
  wechatMiniappIdentities,
  wechatMiniappInvitations,
} from "../schema/wechat-miniapp-identities.js";

export interface WechatMiniappInvitationRecord {
  claimedAt: Date | null;
  claimedByIdentityId: string | null;
  createdAt: Date;
  displayName: string;
  id: string;
  revokedAt: Date | null;
  roleKeys: RoleKey[];
}

export interface ClaimedWechatMiniappIdentity {
  bindingCode: string;
  id: string;
  userId: string;
}

export class WechatMiniappInvitationRepository {
  constructor(private readonly database: Database) {}

  async create(input: {
    actorId: string;
    appId: string;
    displayName: string;
    requestId: string;
    roleKeys: RoleKey[];
    sourceClient: string;
    tokenHash: string;
    now?: Date;
  }): Promise<WechatMiniappInvitationRecord | null> {
    const now = input.now ?? new Date();
    const requestedRoleKeys = [...new Set(input.roleKeys)];
    const assignedRoles = await this.database
      .select({ key: roles.key })
      .from(roles)
      .where(inArray(roles.key, requestedRoleKeys));
    if (
      requestedRoleKeys.length === 0 ||
      assignedRoles.length !== requestedRoleKeys.length ||
      requestedRoleKeys.includes("administrator")
    ) {
      return null;
    }

    return this.database.transaction(async (transaction) => {
      const [created] = await transaction
        .insert(wechatMiniappInvitations)
        .values({
          appId: input.appId,
          createdAt: now,
          createdBy: input.actorId,
          displayName: input.displayName,
          roleKeys: requestedRoleKeys,
          tokenHash: input.tokenHash,
        })
        .returning({
          claimedAt: wechatMiniappInvitations.claimedAt,
          claimedByIdentityId: wechatMiniappInvitations.claimedByIdentityId,
          createdAt: wechatMiniappInvitations.createdAt,
          displayName: wechatMiniappInvitations.displayName,
          id: wechatMiniappInvitations.id,
          revokedAt: wechatMiniappInvitations.revokedAt,
          roleKeys: wechatMiniappInvitations.roleKeys,
        });
      if (!created) throw new Error("Miniapp invitation insert failed");

      await transaction.insert(auditEvents).values({
        action: "miniapp_invitation.created",
        actorId: input.actorId,
        entityId: created.id,
        entityType: "wechat_miniapp_invitation",
        newValue: {
          displayName: created.displayName,
          roleKeys: requestedRoleKeys,
        },
        requestId: input.requestId,
        sourceClient: input.sourceClient,
      });
      return { ...created, roleKeys: requestedRoleKeys };
    });
  }

  async list(appId: string): Promise<WechatMiniappInvitationRecord[]> {
    const records = await this.database
      .select({
        claimedAt: wechatMiniappInvitations.claimedAt,
        claimedByIdentityId: wechatMiniappInvitations.claimedByIdentityId,
        createdAt: wechatMiniappInvitations.createdAt,
        displayName: wechatMiniappInvitations.displayName,
        id: wechatMiniappInvitations.id,
        revokedAt: wechatMiniappInvitations.revokedAt,
        roleKeys: wechatMiniappInvitations.roleKeys,
      })
      .from(wechatMiniappInvitations)
      .where(eq(wechatMiniappInvitations.appId, appId))
      .orderBy(desc(wechatMiniappInvitations.createdAt))
      .limit(100);
    return records.map((record) => ({
      ...record,
      roleKeys: record.roleKeys as RoleKey[],
    }));
  }

  async revoke(input: {
    actorId: string;
    appId: string;
    invitationId: string;
    requestId: string;
    sourceClient: string;
    now?: Date;
  }): Promise<WechatMiniappInvitationRecord | null> {
    const now = input.now ?? new Date();
    return this.database.transaction(async (transaction) => {
      const [revoked] = await transaction
        .update(wechatMiniappInvitations)
        .set({ revokedAt: now })
        .where(
          and(
            eq(wechatMiniappInvitations.id, input.invitationId),
            eq(wechatMiniappInvitations.appId, input.appId),
            isNull(wechatMiniappInvitations.claimedAt),
            isNull(wechatMiniappInvitations.revokedAt),
          ),
        )
        .returning({
          claimedAt: wechatMiniappInvitations.claimedAt,
          claimedByIdentityId: wechatMiniappInvitations.claimedByIdentityId,
          createdAt: wechatMiniappInvitations.createdAt,
          displayName: wechatMiniappInvitations.displayName,
          id: wechatMiniappInvitations.id,
          revokedAt: wechatMiniappInvitations.revokedAt,
          roleKeys: wechatMiniappInvitations.roleKeys,
        });
      if (!revoked) return null;
      await transaction.insert(auditEvents).values({
        action: "miniapp_invitation.revoked",
        actorId: input.actorId,
        entityId: revoked.id,
        entityType: "wechat_miniapp_invitation",
        oldValue: { revokedAt: null },
        newValue: { revokedAt: now.toISOString() },
        requestId: input.requestId,
        sourceClient: input.sourceClient,
      });
      return { ...revoked, roleKeys: revoked.roleKeys as RoleKey[] };
    });
  }

  async rotate(input: {
    actorId: string;
    appId: string;
    invitationId: string;
    requestId: string;
    sourceClient: string;
    tokenHash: string;
  }): Promise<WechatMiniappInvitationRecord | null> {
    return this.database.transaction(async (transaction) => {
      const [rotated] = await transaction
        .update(wechatMiniappInvitations)
        .set({ tokenHash: input.tokenHash })
        .where(
          and(
            eq(wechatMiniappInvitations.id, input.invitationId),
            eq(wechatMiniappInvitations.appId, input.appId),
            isNull(wechatMiniappInvitations.claimedAt),
            isNull(wechatMiniappInvitations.revokedAt),
          ),
        )
        .returning({
          claimedAt: wechatMiniappInvitations.claimedAt,
          claimedByIdentityId: wechatMiniappInvitations.claimedByIdentityId,
          createdAt: wechatMiniappInvitations.createdAt,
          displayName: wechatMiniappInvitations.displayName,
          id: wechatMiniappInvitations.id,
          revokedAt: wechatMiniappInvitations.revokedAt,
          roleKeys: wechatMiniappInvitations.roleKeys,
        });
      if (!rotated) return null;
      await transaction.insert(auditEvents).values({
        action: "miniapp_invitation.rotated",
        actorId: input.actorId,
        entityId: rotated.id,
        entityType: "wechat_miniapp_invitation",
        newValue: {
          displayName: rotated.displayName,
          roleKeys: rotated.roleKeys,
          tokenRotated: true,
        },
        requestId: input.requestId,
        sourceClient: input.sourceClient,
      });
      return { ...rotated, roleKeys: rotated.roleKeys as RoleKey[] };
    });
  }

  async claim(input: {
    appId: string;
    identityId: string;
    passwordHash: string;
    requestId: string;
    sourceClient: string;
    tokenHash: string;
    now?: Date;
  }): Promise<ClaimedWechatMiniappIdentity | null> {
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
            isNull(wechatMiniappIdentities.userId),
          ),
        )
        .for("update")
        .limit(1);
      if (!identity) return null;

      const [invitation] = await transaction
        .update(wechatMiniappInvitations)
        .set({ claimedAt: now, claimedByIdentityId: identity.id })
        .where(
          and(
            eq(wechatMiniappInvitations.appId, input.appId),
            eq(wechatMiniappInvitations.tokenHash, input.tokenHash),
            isNull(wechatMiniappInvitations.claimedAt),
            isNull(wechatMiniappInvitations.revokedAt),
          ),
        )
        .returning({
          createdBy: wechatMiniappInvitations.createdBy,
          displayName: wechatMiniappInvitations.displayName,
          id: wechatMiniappInvitations.id,
          roleKeys: wechatMiniappInvitations.roleKeys,
        });
      if (!invitation) return null;

      const requestedRoleKeys = [...new Set(invitation.roleKeys)] as RoleKey[];
      if (
        requestedRoleKeys.length === 0 ||
        requestedRoleKeys.includes("administrator")
      ) {
        throw new Error("Miniapp invitation contains forbidden roles");
      }
      const assignedRoles = await transaction
        .select({ id: roles.id, key: roles.key })
        .from(roles)
        .where(inArray(roles.key, requestedRoleKeys));
      if (assignedRoles.length !== requestedRoleKeys.length) {
        throw new Error("Miniapp invitation roles no longer exist");
      }

      const managedUsername = `wxid_${identity.id.replaceAll("-", "").toLowerCase()}`;
      const [existingManagedUser] = await transaction
        .select({ id: users.id })
        .from(users)
        .where(eq(users.username, managedUsername))
        .limit(1);
      let userId: string;
      if (existingManagedUser) {
        userId = existingManagedUser.id;
        await transaction
          .update(users)
          .set({
            displayName: invitation.displayName,
            state: "active",
            updatedAt: now,
          })
          .where(eq(users.id, userId));
      } else {
        const [createdUser] = await transaction
          .insert(users)
          .values({
            displayName: invitation.displayName,
            mustChangePassword: false,
            passwordHash: input.passwordHash,
            state: "active",
            username: managedUsername,
          })
          .returning({ id: users.id });
        if (!createdUser) throw new Error("Managed miniapp user insert failed");
        userId = createdUser.id;
      }

      await transaction.delete(userRoles).where(eq(userRoles.userId, userId));
      await transaction
        .insert(userRoles)
        .values(assignedRoles.map((role) => ({ roleId: role.id, userId })));
      await transaction
        .update(wechatMiniappIdentities)
        .set({ boundAt: now, boundBy: invitation.createdBy, userId })
        .where(eq(wechatMiniappIdentities.id, identity.id));
      await transaction
        .update(sessions)
        .set({ revokedAt: now })
        .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));
      await transaction.insert(auditEvents).values({
        action: "miniapp_invitation.claimed",
        actorId: invitation.createdBy,
        entityId: invitation.id,
        entityType: "wechat_miniapp_invitation",
        newValue: {
          bindingCode: identity.bindingCode,
          displayName: invitation.displayName,
          identityId: identity.id,
          roleKeys: requestedRoleKeys,
          userId,
        },
        requestId: input.requestId,
        sourceClient: input.sourceClient,
      });
      return { bindingCode: identity.bindingCode, id: identity.id, userId };
    });
  }
}
