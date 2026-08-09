import type { AuthenticatedUser, Permission } from "@po-flow/contracts";
import type {
  IdentityRepository,
  SessionIdentityRecord,
} from "@po-flow/database";
import type { FastifyRequest, preHandlerHookHandler } from "fastify";

import { ApplicationError } from "../plugins/error-handler.js";
import { hashOpaqueToken, tokenMatchesHash } from "./session.js";

export interface AuthContext {
  authenticationMethod: "bearer" | "cookie";
  record: SessionIdentityRecord;
  user: AuthenticatedUser;
}

declare module "fastify" {
  interface FastifyRequest {
    authContext: AuthContext | null;
  }
}

function unauthorized(): ApplicationError {
  return new ApplicationError({
    code: "UNAUTHORIZED",
    message: "登录已失效，请重新登录。",
    statusCode: 401,
  });
}

const PASSWORD_CHANGE_ALLOWED_PATHS = new Set([
  "/api/v1/account/password",
  "/api/v1/auth/logout",
  "/api/v1/auth/session",
]);

export function createAuthGuards(options: {
  csrfCookieName: string;
  repository: IdentityRepository;
  rolePreviewEnabled: boolean;
  sessionCookieName: string;
  toPublicUser: (record: SessionIdentityRecord) => AuthenticatedUser;
}) {
  const authenticate: preHandlerHookHandler = async (request) => {
    const authorization = request.headers.authorization;
    const bearerToken = authorization?.startsWith("Bearer ")
      ? authorization.slice("Bearer ".length).trim()
      : undefined;
    const cookieToken = request.cookies[options.sessionCookieName];
    const token = bearerToken || cookieToken;
    if (!token) {
      throw unauthorized();
    }

    const record = await options.repository.findSessionByTokenHash(
      hashOpaqueToken(token),
    );
    if (!record) {
      throw unauthorized();
    }
    if (record.kind === "role_preview" && !options.rolePreviewEnabled) {
      throw unauthorized();
    }

    request.authContext = {
      authenticationMethod: bearerToken ? "bearer" : "cookie",
      record,
      user: options.toPublicUser(record),
    };
    await options.repository.touchSession(record.sessionId);
    const requestPath = request.url.split("?", 1)[0];
    if (
      record.mustChangePassword &&
      record.kind !== "role_preview" &&
      requestPath &&
      !PASSWORD_CHANGE_ALLOWED_PATHS.has(requestPath)
    ) {
      throw new ApplicationError({
        code: "PASSWORD_CHANGE_REQUIRED",
        message: "首次使用或密码重置后必须先修改密码。",
        statusCode: 403,
      });
    }
  };

  const requireCsrf: preHandlerHookHandler = async (request) => {
    const context = request.authContext;
    if (context?.authenticationMethod === "bearer") {
      return;
    }
    const headerToken = request.headers["x-csrf-token"];
    const cookieToken = request.cookies[options.csrfCookieName];
    if (
      !context ||
      typeof headerToken !== "string" ||
      !cookieToken ||
      !tokenMatchesHash(headerToken, context.record.csrfTokenHash) ||
      !tokenMatchesHash(headerToken, hashOpaqueToken(cookieToken))
    ) {
      throw new ApplicationError({
        code: "CSRF_INVALID",
        message: "安全令牌无效，请刷新页面后重试。",
        statusCode: 403,
      });
    }
  };

  const requirePermission = (permission: Permission): preHandlerHookHandler => {
    return async (request: FastifyRequest) => {
      if (!request.authContext?.user.permissions.includes(permission)) {
        throw new ApplicationError({
          code: "FORBIDDEN",
          message: "当前账号没有执行此操作的权限。",
          statusCode: 403,
        });
      }
    };
  };

  return { authenticate, requireCsrf, requirePermission };
}

export type AuthGuards = ReturnType<typeof createAuthGuards>;
