import { randomBytes } from "node:crypto";
import { roleKeySchema } from "@po-flow/contracts";
import type {
  WechatMiniappIdentityRepository,
  WechatMiniappInvitationRepository,
} from "@po-flow/database";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";

import type { AuthGuards } from "../auth/guards.js";
import { hashPassword } from "../auth/password.js";
import type { WechatMiniappInvitationArtifactProvider } from "../auth/wechat-miniapp-invitation-artifacts.js";
import {
  createMiniappInvitationToken,
  hashMiniappInvitationToken,
} from "../auth/wechat-miniapp-invitation-token.js";
import { ApplicationError } from "../plugins/error-handler.js";

interface MiniappIdentityRoutesOptions {
  appId?: string;
  artifactProvider?: WechatMiniappInvitationArtifactProvider;
  guards: AuthGuards;
  invitationRepository: WechatMiniappInvitationRepository;
  publicOrigin: string;
  repository: WechatMiniappIdentityRepository;
}

const idParamsSchema = {
  type: "object",
  additionalProperties: false,
  required: ["id"],
  properties: { id: { type: "string", format: "uuid" } },
} as const;

const bindingSchema = z.object({ userId: z.uuid().nullable() });
const invitationSchema = z.object({
  displayName: z.string().trim().min(1).max(120),
  roleKeys: z.array(roleKeySchema).min(1).max(10),
});
const assignmentSchema = z
  .object({
    displayName: z.string().trim().min(1).max(120).nullable(),
    roleKeys: z.array(roleKeySchema).max(10),
  })
  .superRefine((value, context) => {
    if (value.roleKeys.length > 0 && !value.displayName) {
      context.addIssue({
        code: "custom",
        message: "分配角色时必须填写人员姓名。",
        path: ["displayName"],
      });
    }
  });

function sourceClient(request: FastifyRequest): "miniapp" | "web" {
  return request.authContext?.authenticationMethod === "bearer"
    ? "miniapp"
    : "web";
}

export async function miniappIdentityRoutes(
  app: FastifyInstance,
  options: MiniappIdentityRoutesOptions,
): Promise<void> {
  const requireIdentityManager = async (request: FastifyRequest) => {
    const permissions = request.authContext?.user.permissions ?? [];
    if (
      !permissions.includes("system.admin") &&
      !permissions.includes("miniapp.identity.manage")
    ) {
      throw new ApplicationError({
        code: "FORBIDDEN",
        message: "当前账号没有管理微信身份的权限。",
        statusCode: 403,
      });
    }
  };
  const readGuards = [options.guards.authenticate, requireIdentityManager];
  const writeGuards = [...readGuards, options.guards.requireCsrf];
  const systemAdminWriteGuards = [
    options.guards.authenticate,
    options.guards.requirePermission("system.admin"),
    options.guards.requireCsrf,
  ];

  app.get("/", { preHandler: readGuards }, async (request) => ({
    configured: Boolean(options.appId),
    identities: options.appId
      ? await options.repository.list(options.appId)
      : [],
    invitations: options.appId
      ? await options.invitationRepository.list(options.appId)
      : [],
    roles: (await options.repository.listAssignableRoles()).filter(
      (role) => role.key !== "administrator",
    ),
    users: request.authContext?.user.permissions.includes("system.admin")
      ? await options.repository.listAssignableUsers()
      : [],
  }));
  app.post<{ Body: unknown }>(
    "/invitations",
    {
      config: { rateLimit: { max: 10, timeWindow: "1 minute" } },
      preHandler: writeGuards,
    },
    async (request) => {
      if (!options.appId) {
        throw new ApplicationError({
          code: "MINIAPP_AUTH_NOT_CONFIGURED",
          message: "服务器尚未配置微信小程序身份认证。",
          statusCode: 409,
        });
      }
      const parsed = invitationSchema.safeParse(request.body);
      if (!parsed.success || parsed.data.roleKeys.includes("administrator")) {
        throw new ApplicationError({
          code: "VALIDATION_ERROR",
          message: "邀请人员或角色无效。",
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
      const token = createMiniappInvitationToken();
      const invitation = await options.invitationRepository.create({
        actorId,
        appId: options.appId,
        displayName: parsed.data.displayName,
        requestId: request.id,
        roleKeys: parsed.data.roleKeys,
        sourceClient: sourceClient(request),
        tokenHash: hashMiniappInvitationToken(token),
      });
      if (!invitation) {
        throw new ApplicationError({
          code: "VALIDATION_ERROR",
          message: "邀请角色不存在或不可分配。",
          statusCode: 400,
        });
      }
      const artifacts = options.artifactProvider
        ? await options.artifactProvider.createArtifacts({ token })
        : {
            miniProgramCodeDataUrl: null,
            urlLink: null,
            warnings: ["微信正式邀请链接与二维码服务尚未配置。"],
          };
      const fallbackUrl = `${options.publicOrigin.replace(/\/$/, "")}/invite/${token}`;
      return {
        invitation,
        invitationToken: token,
        fallbackUrl,
        miniappPath: `pages/login/index?invite=${encodeURIComponent(token)}`,
        ...artifacts,
      };
    },
  );

  app.post<{ Params: { id: string } }>(
    "/invitations/:id/regenerate",
    {
      config: { rateLimit: { max: 10, timeWindow: "1 minute" } },
      preHandler: writeGuards,
      schema: { params: idParamsSchema },
    },
    async (request) => {
      if (!options.appId) {
        throw new ApplicationError({
          code: "MINIAPP_AUTH_NOT_CONFIGURED",
          message: "服务器尚未配置微信小程序身份认证。",
          statusCode: 409,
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
      const token = createMiniappInvitationToken();
      const invitation = await options.invitationRepository.rotate({
        actorId,
        appId: options.appId,
        invitationId: request.params.id,
        requestId: request.id,
        sourceClient: sourceClient(request),
        tokenHash: hashMiniappInvitationToken(token),
      });
      if (!invitation) {
        throw new ApplicationError({
          code: "CONFLICT",
          message: "邀请不存在、已使用或已撤销，无法重新生成链接。",
          statusCode: 409,
        });
      }
      const artifacts = options.artifactProvider
        ? await options.artifactProvider.createArtifacts({ token })
        : {
            miniProgramCodeDataUrl: null,
            urlLink: null,
            warnings: ["微信正式邀请链接与二维码服务尚未配置。"],
          };
      const fallbackUrl = `${options.publicOrigin.replace(/\/$/, "")}/invite/${token}`;
      return {
        invitation,
        invitationToken: token,
        fallbackUrl,
        miniappPath: `pages/login/index?invite=${encodeURIComponent(token)}`,
        ...artifacts,
      };
    },
  );

  app.delete<{ Params: { id: string } }>(
    "/invitations/:id",
    { preHandler: writeGuards, schema: { params: idParamsSchema } },
    async (request) => {
      if (!options.appId) {
        throw new ApplicationError({
          code: "MINIAPP_AUTH_NOT_CONFIGURED",
          message: "服务器尚未配置微信小程序身份认证。",
          statusCode: 409,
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
      const revoked = await options.invitationRepository.revoke({
        actorId,
        appId: options.appId,
        invitationId: request.params.id,
        requestId: request.id,
        sourceClient: sourceClient(request),
      });
      if (!revoked) {
        throw new ApplicationError({
          code: "NOT_FOUND",
          message: "邀请不存在、已使用或已撤销。",
          statusCode: 404,
        });
      }
      return revoked;
    },
  );

  app.delete<{ Params: { id: string } }>(
    "/:id",
    { preHandler: writeGuards, schema: { params: idParamsSchema } },
    async (request, reply) => {
      if (!options.appId) {
        throw new ApplicationError({
          code: "MINIAPP_AUTH_NOT_CONFIGURED",
          message: "服务器尚未配置微信小程序身份认证。",
          statusCode: 409,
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
      const result = await options.repository.archive({
        actorId,
        appId: options.appId,
        identityId: request.params.id,
        requestId: request.id,
        sourceClient: sourceClient(request),
      });
      if (result === "assigned") {
        throw new ApplicationError({
          code: "CONFLICT",
          message: "已分配身份不能移除，请先取消分配。",
          statusCode: 409,
        });
      }
      if (result === "not_found") {
        throw new ApplicationError({
          code: "NOT_FOUND",
          message: "待分配微信身份不存在或已经移除。",
          statusCode: 404,
        });
      }
      return reply.status(204).send();
    },
  );

  app.put<{ Params: { id: string }; Body: unknown }>(
    "/:id/assignment",
    { preHandler: writeGuards, schema: { params: idParamsSchema } },
    async (request) => {
      if (!options.appId) {
        throw new ApplicationError({
          code: "MINIAPP_AUTH_NOT_CONFIGURED",
          message: "服务器尚未配置微信小程序身份认证。",
          statusCode: 409,
        });
      }
      const parsed = assignmentSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new ApplicationError({
          code: "VALIDATION_ERROR",
          message: "身份与角色分配参数无效。",
          statusCode: 400,
        });
      }
      const actorId = request.authContext?.user.id;
      if (parsed.data.roleKeys.includes("administrator")) {
        throw new ApplicationError({
          code: "FORBIDDEN",
          message: "网页系统管理员角色不能直接分配给微信身份。",
          statusCode: 403,
        });
      }
      if (!actorId) {
        throw new ApplicationError({
          code: "UNAUTHORIZED",
          message: "登录已失效，请重新登录。",
          statusCode: 401,
        });
      }
      const roleKeys = parsed.data.roleKeys;
      const passwordHash =
        roleKeys.length > 0
          ? await hashPassword(randomBytes(32).toString("base64url"))
          : "";
      const updated = await options.repository.assignRoles({
        actorId,
        appId: options.appId,
        displayName: roleKeys.length > 0 ? parsed.data.displayName : null,
        identityId: request.params.id,
        passwordHash,
        requestId: request.id,
        roleKeys,
        sourceClient: sourceClient(request),
      });
      if (!updated) {
        throw new ApplicationError({
          code: "NOT_FOUND",
          message: "待分配微信身份或目标角色不存在。",
          statusCode: 404,
        });
      }
      return updated;
    },
  );

  app.put<{ Params: { id: string }; Body: unknown }>(
    "/:id/binding",
    { preHandler: systemAdminWriteGuards, schema: { params: idParamsSchema } },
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
