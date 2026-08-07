import type { WechatMiniappIdentityRepository } from "@po-flow/database";
import type { FastifyInstance } from "fastify";
import { z } from "zod";

import type { AuthGuards } from "../auth/guards.js";
import { ApplicationError } from "../plugins/error-handler.js";

interface MiniappIdentityRoutesOptions {
  appId?: string;
  guards: AuthGuards;
  repository: WechatMiniappIdentityRepository;
}

const idParamsSchema = {
  type: "object",
  additionalProperties: false,
  required: ["id"],
  properties: { id: { type: "string", format: "uuid" } },
} as const;

const bindingSchema = z.object({ userId: z.uuid().nullable() });

export async function miniappIdentityRoutes(
  app: FastifyInstance,
  options: MiniappIdentityRoutesOptions,
): Promise<void> {
  const readGuards = [
    options.guards.authenticate,
    options.guards.requirePermission("system.admin"),
  ];
  const writeGuards = [...readGuards, options.guards.requireCsrf];

  app.get("/", { preHandler: readGuards }, async () => ({
    configured: Boolean(options.appId),
    identities: options.appId
      ? await options.repository.list(options.appId)
      : [],
    users: await options.repository.listAssignableUsers(),
  }));

  app.put<{ Params: { id: string }; Body: unknown }>(
    "/:id/binding",
    { preHandler: writeGuards, schema: { params: idParamsSchema } },
    async (request) => {
      if (!options.appId) {
        throw new ApplicationError({
          code: "MINIAPP_AUTH_NOT_CONFIGURED",
          message: "服务器尚未配置微信小程序身份认证。",
          statusCode: 409,
        });
      }
      const parsed = bindingSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new ApplicationError({
          code: "VALIDATION_ERROR",
          message: "人员分配参数无效。",
          statusCode: 400,
        });
      }
      const actorId = request.authContext?.user.id;
      if (!actorId) {
        throw new ApplicationError({
          code: "UNAUTHORIZED",
          message: "登录已失效，请重新登录。",
          statusCode: 401,
        });
      }
      const updated = await options.repository.assign({
        actorId,
        appId: options.appId,
        identityId: request.params.id,
        requestId: request.id,
        sourceClient: "web",
        userId: parsed.data.userId,
      });
      if (!updated) {
        throw new ApplicationError({
          code: "NOT_FOUND",
          message: "待分配微信身份或目标人员不存在。",
          statusCode: 404,
        });
      }
      return updated;
    },
  );
}
