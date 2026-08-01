import type { LoginRequest } from "@po-flow/contracts";
import type { IdentityRepository } from "@po-flow/database";
import type { FastifyInstance } from "fastify";
import type { AuthGuards } from "../auth/guards.js";
import type { AuthService } from "../auth/service.js";
import type { AppConfig } from "../config.js";

interface AuthRoutesOptions {
  config: AppConfig;
  guards: AuthGuards;
  repository: IdentityRepository;
  service: AuthService;
}

const loginBodySchema = {
  type: "object",
  additionalProperties: false,
  required: ["username", "password"],
  properties: {
    username: { type: "string", minLength: 1, maxLength: 100 },
    password: { type: "string", minLength: 1, maxLength: 128 },
  },
} as const;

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
        requestId: request.id,
        sourceClient: sourceClient(request),
      });
      const commonCookieOptions = {
        maxAge: options.config.sessionTtlHours * 60 * 60,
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

  app.post<{ Body: LoginRequest }>(
    "/miniapp/login",
    {
      config: { rateLimit: { max: 5, timeWindow: "1 minute" } },
      schema: { body: loginBodySchema },
    },
    async (request) => {
      const session = await options.service.login(request.body, {
        requestId: request.id,
        sourceClient: "miniapp",
      });
      return {
        accessToken: session.sessionToken,
        user: session.user,
        expiresAt: session.expiresAt.toISOString(),
      };
    },
  );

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
