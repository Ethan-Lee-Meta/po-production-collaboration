import {
  type AuthenticatedUser,
  permissionSchema,
  roleKeySchema,
} from "@po-flow/contracts";
import type {
  IdentityRepository,
  LoginThrottleRepository,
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
  clientIp?: string;
  requestId: string;
  sourceClient: string;
}

function publicUser(record: SessionIdentityRecord): AuthenticatedUser {
  return {
    id: record.userId,
    username: record.username,
    displayName: record.displayName,
    mustChangePassword:
      record.kind === "role_preview" ? false : record.mustChangePassword,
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
    private readonly options: {
      loginThrottle?: LoginThrottleRepository;
      rememberedSessionTtlDays?: number;
    } = {},
  ) {}

  private async issueSession(
    userId: string,
    metadata: RequestMetadata,
    unavailableMessage: string,
    kind: "standard" | "remembered" | "role_preview" = "standard",
  ): Promise<AuthenticatedSession> {
    const account = await this.repository.findUserById(userId);
    if (account?.state !== "active") {
      throw new ApplicationError({
        code: "FORBIDDEN",
        message: unavailableMessage,
        statusCode: 403,
      });
    }
    const sessionToken = createOpaqueToken();
    const csrfToken = createOpaqueToken();
    const ttlMilliseconds =
      kind === "remembered"
        ? (this.options.rememberedSessionTtlDays ?? 30) * 24 * 60 * 60 * 1_000
        : this.sessionTtlHours * 60 * 60 * 1_000;
    const expiresAt = new Date(Date.now() + ttlMilliseconds);
    await this.repository.createSession({
      userId: account.id,
      tokenHash: hashOpaqueToken(sessionToken),
      csrfTokenHash: hashOpaqueToken(csrfToken),
      expiresAt,
      kind,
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
    return { csrfToken, expiresAt, sessionToken, user: publicUser(session) };
  }

  async login(
    input: { username: string; password: string; rememberMe?: boolean },
    metadata: RequestMetadata,
  ): Promise<AuthenticatedSession> {
    const username = input.username.trim().toLowerCase();
    const throttleInput = metadata.clientIp
      ? { clientIp: metadata.clientIp, username }
      : undefined;
    if (
      throttleInput &&
      (await this.options.loginThrottle?.isBlocked(throttleInput))
    ) {
      throw new ApplicationError({
        code: "RATE_LIMITED",
        message: "登录尝试过多，请稍后再试。",
        statusCode: 429,
      });
    }
    const account = await this.repository.findUserByUsername(username);
    const passwordHash = account?.passwordHash ?? (await dummyPasswordHash);
    const passwordValid = await verifyPassword(passwordHash, input.password);

    if (account?.state !== "active" || !passwordValid) {
      if (throttleInput) {
        await this.options.loginThrottle?.recordFailure(throttleInput);
      }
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

    const kind =
      metadata.sourceClient === "web" && input.rememberMe
        ? "remembered"
        : "standard";
    const session = await this.issueSession(
      account.id,
      metadata,
      "账号不可用。",
      kind,
    );
    if (throttleInput) {
      await this.options.loginThrottle?.clearFailures(throttleInput);
    }
    return session;
  }

  startRolePreview(
    userId: string,
    metadata: RequestMetadata,
  ): Promise<AuthenticatedSession> {
    return this.issueSession(
      userId,
      metadata,
      "测试账号不可用。",
      "role_preview",
    );
  }

  startMappedMiniappSession(
    userId: string,
    metadata: RequestMetadata,
  ): Promise<AuthenticatedSession> {
    return this.issueSession(
      userId,
      metadata,
      "管理员分配的人员账号当前不可用。",
    );
  }

  toPublicUser(record: SessionIdentityRecord): AuthenticatedUser {
    return publicUser(record);
  }
}
