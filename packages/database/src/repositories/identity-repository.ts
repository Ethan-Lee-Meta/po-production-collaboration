import type { Permission } from "@po-flow/contracts";
import {
  and,
  count,
  countDistinct,
  eq,
  gt,
  isNull,
  lt,
  sql,
} from "drizzle-orm";

import type { Database } from "../client.js";
import { auditEvents } from "../schema/audit.js";
import {
  rolePermissions,
  roles,
  sessions,
  userRoles,
  users,
} from "../schema/identity.js";

export interface IdentityUserRecord {
  id: string;
  username: string;
  displayName: string;
  passwordHash: string;
  mustChangePassword: boolean;
  state: "active" | "disabled";
}

export interface SessionIdentityRecord {
  sessionId: string;
  kind: "standard" | "remembered" | "role_preview";
  userId: string;
  username: string;
  displayName: string;
  mustChangePassword: boolean;
  csrfTokenHash: string;
  expiresAt: Date;
  roleKeys: string[];
  permissions: string[];
}

export interface AccountUserRecord {
  id: string;
  username: string;
  displayName: string;
  state: "active" | "disabled";
  mustChangePassword: boolean;
  passwordChangedAt: Date | null;
  roleKeys: string[];
  activeSessionCount: number;
}

export class LastActiveAdministratorError extends Error {
  constructor() {
    super("The last active administrator cannot be disabled");
    this.name = "LastActiveAdministratorError";
  }
}

async function roleAssignments(database: Database, userId: string) {
  return database
    .select({
      roleKey: roles.key,
      permission: rolePermissions.permission,
    })
    .from(userRoles)
    .innerJoin(roles, eq(userRoles.roleId, roles.id))
    .leftJoin(rolePermissions, eq(roles.id, rolePermissions.roleId))
    .where(eq(userRoles.userId, userId));
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values)];
}

export class IdentityRepository {
  constructor(private readonly database: Database) {}

  async findUserByUsername(
    username: string,
  ): Promise<IdentityUserRecord | null> {
    const [record] = await this.database
      .select({
        id: users.id,
        username: users.username,
        displayName: users.displayName,
        passwordHash: users.passwordHash,
        mustChangePassword: users.mustChangePassword,
        state: users.state,
      })
      .from(users)
      .where(eq(users.username, username))
      .limit(1);

    return record ?? null;
  }

  async findUserById(id: string): Promise<IdentityUserRecord | null> {
    const [record] = await this.database
      .select({
        id: users.id,
        username: users.username,
        displayName: users.displayName,
        passwordHash: users.passwordHash,
        mustChangePassword: users.mustChangePassword,
        state: users.state,
      })
      .from(users)
      .where(eq(users.id, id))
      .limit(1);
    return record ?? null;
  }

  async listActiveUsersWithPermission(permission: Permission) {
    const rows = await this.database
      .select({
        id: users.id,
        username: users.username,
        displayName: users.displayName,
        roleKey: roles.key,
      })
      .from(users)
      .innerJoin(userRoles, eq(userRoles.userId, users.id))
      .innerJoin(roles, eq(userRoles.roleId, roles.id))
      .innerJoin(rolePermissions, eq(rolePermissions.roleId, roles.id))
      .where(
        and(
          eq(users.state, "active"),
          eq(rolePermissions.permission, permission),
        ),
      );
    const byUser = new Map<
      string,
      { id: string; username: string; displayName: string; roleKeys: string[] }
    >();
    for (const row of rows) {
      const user = byUser.get(row.id) ?? {
        id: row.id,
        username: row.username,
        displayName: row.displayName,
        roleKeys: [],
      };
      if (!user.roleKeys.includes(row.roleKey)) user.roleKeys.push(row.roleKey);
      byUser.set(row.id, user);
    }
    return [...byUser.values()].sort((left, right) =>
      left.displayName.localeCompare(right.displayName, "zh-Hans-CN"),
    );
  }

  async listUsers(now = new Date()): Promise<AccountUserRecord[]> {
    const records = await this.database
      .select({
        id: users.id,
        username: users.username,
        displayName: users.displayName,
        state: users.state,
        mustChangePassword: users.mustChangePassword,
        passwordChangedAt: users.passwordChangedAt,
      })
      .from(users)
      .orderBy(users.username);

    return Promise.all(
      records.map(async (record) => {
        const [sessionCount] = await this.database
          .select({ value: count(sessions.id) })
          .from(sessions)
          .where(
            and(
              eq(sessions.userId, record.id),
              isNull(sessions.revokedAt),
              gt(sessions.expiresAt, now),
            ),
          );
        const assignments = await roleAssignments(this.database, record.id);
        return {
          ...record,
          roleKeys: unique(assignments.map(({ roleKey }) => roleKey)),
          activeSessionCount: sessionCount?.value ?? 0,
        };
      }),
    );
  }

  async createSession(input: {
    userId: string;
    tokenHash: string;
    csrfTokenHash: string;
    expiresAt: Date;
    kind?: "standard" | "remembered" | "role_preview";
  }): Promise<{ id: string; expiresAt: Date }> {
    const [session] = await this.database
      .insert(sessions)
      .values(input)
      .returning({ id: sessions.id, expiresAt: sessions.expiresAt });

    if (!session) {
      throw new Error("Session insert did not return a record");
    }

    return session;
  }

  async findSessionByTokenHash(
    tokenHash: string,
    now = new Date(),
  ): Promise<SessionIdentityRecord | null> {
    const [session] = await this.database
      .select({
        sessionId: sessions.id,
        kind: sql<SessionIdentityRecord["kind"]>`${sessions.kind}`,
        userId: users.id,
        username: users.username,
        displayName: users.displayName,
        mustChangePassword: users.mustChangePassword,
        csrfTokenHash: sessions.csrfTokenHash,
        expiresAt: sessions.expiresAt,
      })
      .from(sessions)
      .innerJoin(users, eq(sessions.userId, users.id))
      .where(
        and(
          eq(sessions.tokenHash, tokenHash),
          isNull(sessions.revokedAt),
          gt(sessions.expiresAt, now),
          eq(users.state, "active"),
        ),
      )
      .limit(1);

    if (!session) {
      return null;
    }

    const assignments = await roleAssignments(this.database, session.userId);
    return {
      ...session,
      roleKeys: unique(assignments.map(({ roleKey }) => roleKey)),
      permissions: unique(
        assignments.flatMap(({ permission }) =>
          permission === null ? [] : [permission],
        ),
      ),
    };
  }

  async touchSession(sessionId: string, now = new Date()): Promise<void> {
    const staleBefore = new Date(now.getTime() - 5 * 60 * 1_000);
    await this.database
      .update(sessions)
      .set({ lastSeenAt: now })
      .where(
        and(eq(sessions.id, sessionId), lt(sessions.lastSeenAt, staleBefore)),
      );
  }

  async revokeSession(sessionId: string, now = new Date()): Promise<void> {
    await this.database
      .update(sessions)
      .set({ revokedAt: now })
      .where(and(eq(sessions.id, sessionId), isNull(sessions.revokedAt)));
  }

  async revokeAllSessions(userId: string, now = new Date()): Promise<void> {
    await this.database
      .update(sessions)
      .set({ revokedAt: now })
      .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));
  }

  async updatePassword(input: {
    actorId: string;
    passwordHash: string;
    reason: string;
    requestId: string;
    sourceClient: string;
    targetUserId: string;
    mustChangePassword: boolean;
    action: "identity.password_changed" | "identity.password_reset";
  }): Promise<boolean> {
    return this.database.transaction(async (transaction) => {
      const [updated] = await transaction
        .update(users)
        .set({
          passwordHash: input.passwordHash,
          passwordChangedAt: new Date(),
          mustChangePassword: input.mustChangePassword,
          updatedAt: new Date(),
        })
        .where(eq(users.id, input.targetUserId))
        .returning({ id: users.id });
      if (!updated) return false;
      await transaction
        .update(sessions)
        .set({ revokedAt: new Date() })
        .where(
          and(
            eq(sessions.userId, input.targetUserId),
            isNull(sessions.revokedAt),
          ),
        );
      await transaction.insert(auditEvents).values({
        action: input.action,
        actorId: input.actorId,
        entityType: "user",
        entityId: input.targetUserId,
        newValue: { mustChangePassword: input.mustChangePassword },
        reason: input.reason,
        requestId: input.requestId,
        sourceClient: input.sourceClient,
      });
      return true;
    });
  }

  async setUserState(input: {
    actorId: string;
    reason: string;
    requestId: string;
    sourceClient: string;
    state: "active" | "disabled";
    targetUserId: string;
  }): Promise<AccountUserRecord | null> {
    const changed = await this.database.transaction(async (transaction) => {
      await transaction.execute(
        sql`select pg_advisory_xact_lock(hashtext('po-flow-active-administrator'))`,
      );
      const [target] = await transaction
        .select({ id: users.id, oldState: users.state })
        .from(users)
        .where(eq(users.id, input.targetUserId))
        .limit(1);
      if (!target) return false;

      if (target.oldState === "active" && input.state === "disabled") {
        const [administratorRole] = await transaction
          .select({ id: roles.id })
          .from(roles)
          .where(eq(roles.key, "administrator"))
          .limit(1);
        const [targetRole] = administratorRole
          ? await transaction
              .select({ userId: userRoles.userId })
              .from(userRoles)
              .where(
                and(
                  eq(userRoles.userId, input.targetUserId),
                  eq(userRoles.roleId, administratorRole.id),
                ),
              )
              .limit(1)
          : [];
        if (targetRole && administratorRole) {
          const [activeAdministratorCount] = await transaction
            .select({ value: countDistinct(users.id) })
            .from(users)
            .innerJoin(userRoles, eq(userRoles.userId, users.id))
            .where(
              and(
                eq(users.state, "active"),
                eq(userRoles.roleId, administratorRole.id),
              ),
            );
          if ((activeAdministratorCount?.value ?? 0) <= 1) {
            throw new LastActiveAdministratorError();
          }
        }
      }

      await transaction
        .update(users)
        .set({ state: input.state, updatedAt: new Date() })
        .where(eq(users.id, input.targetUserId));
      if (input.state === "disabled") {
        await transaction
          .update(sessions)
          .set({ revokedAt: new Date() })
          .where(
            and(
              eq(sessions.userId, input.targetUserId),
              isNull(sessions.revokedAt),
            ),
          );
      }
      await transaction.insert(auditEvents).values({
        action:
          input.state === "active"
            ? "identity.user_enabled"
            : "identity.user_disabled",
        actorId: input.actorId,
        entityType: "user",
        entityId: input.targetUserId,
        oldValue: { state: target.oldState },
        newValue: { state: input.state },
        reason: input.reason,
        requestId: input.requestId,
        sourceClient: input.sourceClient,
      });
      return true;
    });
    if (!changed) return null;
    return (
      (await this.listUsers()).find(({ id }) => id === input.targetUserId) ??
      null
    );
  }

  async revokeUserSessions(input: {
    actorId: string;
    reason: string;
    requestId: string;
    sourceClient: string;
    targetUserId: string;
  }): Promise<boolean> {
    const target = await this.findUserById(input.targetUserId);
    if (!target) return false;
    await this.database.transaction(async (transaction) => {
      await transaction
        .update(sessions)
        .set({ revokedAt: new Date() })
        .where(
          and(
            eq(sessions.userId, input.targetUserId),
            isNull(sessions.revokedAt),
          ),
        );
      await transaction.insert(auditEvents).values({
        action: "identity.sessions_revoked",
        actorId: input.actorId,
        entityType: "user",
        entityId: input.targetUserId,
        reason: input.reason,
        requestId: input.requestId,
        sourceClient: input.sourceClient,
      });
    });
    return true;
  }

  async recordAuthEvent(input: {
    action: "auth.login_succeeded" | "auth.login_failed" | "auth.logout";
    actorId?: string;
    requestId: string;
    sourceClient: string;
  }): Promise<void> {
    await this.database.insert(auditEvents).values({
      action: input.action,
      actorId: input.actorId,
      entityType: "session",
      requestId: input.requestId,
      sourceClient: input.sourceClient,
    });
  }
}
