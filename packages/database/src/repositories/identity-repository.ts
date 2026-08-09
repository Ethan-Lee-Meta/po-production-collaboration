import type { Permission } from "@po-flow/contracts";
import { and, eq, gt, isNull, lt } from "drizzle-orm";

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
  userId: string;
  username: string;
  displayName: string;
  mustChangePassword: boolean;
  csrfTokenHash: string;
  expiresAt: Date;
  roleKeys: string[];
  permissions: string[];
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

  async createSession(input: {
    userId: string;
    tokenHash: string;
    csrfTokenHash: string;
    expiresAt: Date;
    kind?: "standard" | "remembered";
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
