import {
  type AuthenticatedUser,
  permissionSchema,
  roleKeySchema,
} from "@po-flow/contracts";
import type {
  IdentityRepository,
  SessionIdentityRecord,
} from "@po-flow/database";

import { ApplicationError } from "../plugins/error-handler.js";
import { hashPassword, verifyPassword } from "./password.js";
import { createOpaqueToken, hashOpaqueToken } from "./session.js";

const dummyPasswordHash = hashPassword("invalid-login-timing-padding-value");

export interface AuthenticatedSession {
  csrfToken: string;
  expiresAt: Date;
  sessionToken: string;
  user: AuthenticatedUser;
}

export interface RequestMetadata {
  requestId: string;
  sourceClient: string;
}

function publicUser(record: SessionIdentityRecord): AuthenticatedUser {
  return {
    id: record.userId,
    username: record.username,
    displayName: record.displayName,
    roles: record.roleKeys.flatMap((role) => {
      const parsed = roleKeySchema.safeParse(role);
      return parsed.success ? [parsed.data] : [];
    }),
    permissions: record.permissions.flatMap((permission) => {
      const parsed = permissionSchema.safeParse(permission);
      return parsed.success ? [parsed.data] : [];
    }),
  };
}

export class AuthService {
  constructor(
    private readonly repository: IdentityRepository,
    private readonly sessionTtlHours: number,
  ) {}

  async login(
    input: { username: string; password: string },
    metadata: RequestMetadata,
  ): Promise<AuthenticatedSession> {
    const username = input.username.trim().toLowerCase();
    const account = await this.repository.findUserByUsername(username);
    const passwordHash = account?.passwordHash ?? (await dummyPasswordHash);
    const passwordValid = await verifyPassword(passwordHash, input.password);

    if (account?.state !== "active" || !passwordValid) {
      await this.repository.recordAuthEvent({
        action: "auth.login_failed",
        ...(account ? { actorId: account.id } : {}),
        ...metadata,
      });
      throw new ApplicationError({
        code: "INVALID_CREDENTIALS",
        message: "用户名或密码不正确。",
        statusCode: 401,
      });
    }

    const sessionToken = createOpaqueToken();
    const csrfToken = createOpaqueToken();
    const expiresAt = new Date(
      Date.now() + this.sessionTtlHours * 60 * 60 * 1_000,
    );
    await this.repository.createSession({
      userId: account.id,
      tokenHash: hashOpaqueToken(sessionToken),
      csrfTokenHash: hashOpaqueToken(csrfToken),
      expiresAt,
    });
    const session = await this.repository.findSessionByTokenHash(
      hashOpaqueToken(sessionToken),
    );
    if (!session) {
      throw new Error("Newly created session could not be loaded");
    }
    await this.repository.recordAuthEvent({
      action: "auth.login_succeeded",
      actorId: account.id,
      ...metadata,
    });

    return {
      csrfToken,
      expiresAt,
      sessionToken,
      user: publicUser(session),
    };
  }

  async startRolePreview(
    userId: string,
    metadata: RequestMetadata,
  ): Promise<AuthenticatedSession> {
    const account = await this.repository.findUserById(userId);
    if (account?.state !== "active") {
      throw new ApplicationError({
        code: "FORBIDDEN",
        message: "测试账号不可用。",
        statusCode: 403,
      });
    }
    const sessionToken = createOpaqueToken();
    const csrfToken = createOpaqueToken();
    const expiresAt = new Date(
      Date.now() + this.sessionTtlHours * 60 * 60 * 1_000,
    );
    await this.repository.createSession({
      userId: account.id,
      tokenHash: hashOpaqueToken(sessionToken),
      csrfTokenHash: hashOpaqueToken(csrfToken),
      expiresAt,
    });
    const session = await this.repository.findSessionByTokenHash(
      hashOpaqueToken(sessionToken),
    );
    if (!session) {
      throw new Error("New role-preview session could not be loaded");
    }
    await this.repository.recordAuthEvent({
      action: "auth.login_succeeded",
      actorId: account.id,
      ...metadata,
    });
    return { csrfToken, expiresAt, sessionToken, user: publicUser(session) };
  }

  toPublicUser(record: SessionIdentityRecord): AuthenticatedUser {
    return publicUser(record);
  }
}
