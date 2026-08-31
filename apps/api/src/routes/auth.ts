import type { LoginRequest } from "@po-flow/contracts";
import type { IdentityRepository } from "@po-flow/database";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AuthGuards } from "../auth/guards.js";
import type { AuthService } from "../auth/service.js";
import type { WechatMiniappAuthService } from "../auth/wechat-miniapp-auth-service.js";
import type { AppConfig } from "../config.js";
import { ApplicationError } from "../plugins/error-handler.js";

interface AuthRoutesOptions {
  config: AppConfig;
  guards: AuthGuards;
  repository: IdentityRepository;
  service: AuthService;
  wechatMiniappAuth?: WechatMiniappAuthService;
}

const loginBodySchema = {
  type: "object",
  additionalProperties: false,
  required: ["username", "password"],
  properties: {
    username: { type: "string", minLength: 1, maxLength: 100 },
    password: { type: "string", minLength: 1, maxLength: 128 },
    rememberMe: { type: "boolean", default: false },
  },
} as const;

const wechatLoginBodySchema = {
  type: "object",
  additionalProperties: false,
  required: ["code"],
  properties: {
    code: { type: "string", minLength: 1, maxLength: 512 },
    invitationToken: { type: "string", minLength: 24, maxLength: 24 },
  },
} as const;

const rolePreviewBodySchema = z.object({ userId: z.uuid() });

export function authCookieNames(secure: boolean): {
  csrf: string;
  session: string;
} {
  return secure
    ? { csrf: "__Host-po_csrf", session: "__Host-po_session" }
    : { csrf: "po_csrf", session: "po_session" };
}

function sourceClient(request: { headers: Record<string, unknown> }): string {
  return request.headers["x-client-kind"] === "miniapp" ? "miniapp" : "web";
}

export async function authRoutes(
  app: FastifyInstance,
  options: AuthRoutesOptions,
): Promise<void> {
  const cookieNames = authCookieNames(options.config.sessionCookieSecure);

  app.post<{ Body: LoginRequest }>(
    "/login",
    {
      config: { rateLimit: { max: 5, timeWindow: "1 minute" } },
      schema: { body: loginBodySchema },
    },
    async (request, reply) => {
      const session = await options.service.login(request.body, {
        clientIp: request.ip,
        requestId: request.id,
        sourceClient: sourceClient(request),
      });
      const commonCookieOptions = {
        maxAge: Math.max(
          0,
          Math.floor((session.expiresAt.getTime() - Date.now()) / 1_000),
        ),
        path: "/",
        sameSite: "strict" as const,
        secure: options.config.sessionCookieSecure,
      };
      reply.setCookie(cookieNames.session, session.sessionToken, {
        ...commonCookieOptions,
        httpOnly: true,
      });
      reply.setCookie(cookieNames.csrf, session.csrfToken, {
        ...commonCookieOptions,
        httpOnly: false,
      });
      return reply.send({
        user: session.user,
        expiresAt: session.expiresAt.toISOString(),
      });
    },
  );

  app.post<{ Body: { code: string; invitationToken?: string } }>(
    "/miniapp/wechat",
    {
      config: { rateLimit: { max: 20, timeWindow: "1 minute" } },
      schema: { body: wechatLoginBodySchema },
    },
    async (request, reply) => {
      if (!options.wechatMiniappAuth) {
        throw new ApplicationError({
          code: "MINIAPP_AUTH_NOT_CONFIGURED",
          message: "服务器尚未配置微信小程序身份认证。",
          statusCode: 503,
        });
      }
      const result = await options.wechatMiniappAuth.login(
        request.body.code,
        {
          requestId: request.id,
          sourceClient: "miniapp",
        },
        request.body.invitationToken,
      );
      return result.status === "unassigned"
        ? reply.status(202).send(result)
        : reply.send(result);
    },
  );

  if (options.config.rolePreviewEnabled) {
    app.post<{ Body: LoginRequest }>(
      "/miniapp/login",
      {
        config: { rateLimit: { max: 5, timeWindow: "1 minute" } },
        schema: { body: loginBodySchema },
      },
      async (request) => {
        const session = await options.service.login(request.body, {
          clientIp: request.ip,
          requestId: request.id,
          sourceClient: "miniapp-test",
        });
        return {
          accessToken: session.sessionToken,
          user: session.user,
          expiresAt: session.expiresAt.toISOString(),
        };
      },
    );

    const rolePreviewGuards = [
      options.guards.authenticate,
      options.guards.requirePermission("system.admin"),
      options.guards.requireCsrf,
    ];
    app.get(
      "/miniapp/test-identities",
      { preHandler: rolePreviewGuards },
      async () => ({
        items:
          await options.repository.listActiveUsersWithPermission(
            "progress.write",
          ),
      }),
    );
    app.post<{ Body: unknown }>(
      "/miniapp/test-session",
      { preHandler: rolePreviewGuards },
      async (request) => {
        const body = rolePreviewBodySchema.parse(request.body);
        const eligible =
          await options.repository.listActiveUsersWithPermission(
            "progress.write",
          );
        if (!eligible.some((user) => user.id === body.userId)) {
          throw new Error("Requested test identity is not eligible");
        }
        const session = await options.service.startRolePreview(body.userId, {
          requestId: request.id,
          sourceClient: "miniapp-test",
        });
        return {
          accessToken: session.sessionToken,
          user: session.user,
          expiresAt: session.expiresAt.toISOString(),
        };
      },
    );
  }

  app.get(
    "/session",
    { preHandler: [options.guards.authenticate] },
    async (request) => ({
      user: request.authContext?.user,
      expiresAt: request.authContext?.record.expiresAt.toISOString(),
    }),
  );

  app.post(
    "/logout",
    {
      preHandler: [options.guards.authenticate, options.guards.requireCsrf],
    },
    async (request, reply) => {
      const context = request.authContext;
      if (context) {
        await options.repository.revokeSession(context.record.sessionId);
        await options.repository.recordAuthEvent({
          action: "auth.logout",
          actorId: context.user.id,
          requestId: request.id,
          sourceClient: sourceClient(request),
        });
      }
      const clearOptions = {
        path: "/",
        sameSite: "strict" as const,
        secure: options.config.sessionCookieSecure,
      };
      reply.clearCookie(cookieNames.session, clearOptions);
      reply.clearCookie(cookieNames.csrf, clearOptions);
      return reply.status(204).send();
    },
  );
}
