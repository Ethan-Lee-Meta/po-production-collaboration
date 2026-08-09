import type { AccountUser } from "@po-flow/contracts";
import type { FastifyInstance, FastifyRequest } from "fastify";

import type { AccountService } from "../auth/account-service.js";
import type { AuthGuards } from "../auth/guards.js";

interface AccountRoutesOptions {
  guards: AuthGuards;
  service: AccountService;
}

interface PasswordChangeBody {
  currentPassword: string;
  newPassword: string;
}

interface AdministratorConfirmationBody {
  currentPassword: string;
  reason: string;
}

interface UserStateBody extends AdministratorConfirmationBody {
  state: "active" | "disabled";
}

const passwordPattern = "^(?=.*[A-Za-z])(?=.*[0-9]).{12,128}$";
const passwordChangeBodySchema = {
  type: "object",
  additionalProperties: false,
  required: ["currentPassword", "newPassword"],
  properties: {
    currentPassword: { type: "string", minLength: 1, maxLength: 128 },
    newPassword: {
      type: "string",
      minLength: 12,
      maxLength: 128,
      pattern: passwordPattern,
    },
  },
} as const;
const administratorConfirmationBodySchema = {
  type: "object",
  additionalProperties: false,
  required: ["currentPassword", "reason"],
  properties: {
    currentPassword: { type: "string", minLength: 1, maxLength: 128 },
    reason: { type: "string", minLength: 2, maxLength: 500 },
  },
} as const;
const userStateBodySchema = {
  ...administratorConfirmationBodySchema,
  required: ["currentPassword", "reason", "state"],
  properties: {
    ...administratorConfirmationBodySchema.properties,
    state: { type: "string", enum: ["active", "disabled"] },
  },
} as const;
const userParamsSchema = {
  type: "object",
  additionalProperties: false,
  required: ["userId"],
  properties: { userId: { type: "string", format: "uuid" } },
} as const;

function sourceClient(request: { headers: Record<string, unknown> }): string {
  return request.headers["x-client-kind"] === "miniapp" ? "miniapp" : "web";
}

function authenticatedUserId(request: FastifyRequest): string {
  const userId = request.authContext?.user.id;
  if (!userId) throw new Error("Authenticated route is missing auth context");
  return userId;
}

export async function accountRoutes(
  app: FastifyInstance,
  options: AccountRoutesOptions,
): Promise<void> {
  const authenticatedMutation = [
    options.guards.authenticate,
    options.guards.requireCsrf,
  ];
  const administratorMutation = [
    options.guards.authenticate,
    options.guards.requirePermission("system.admin"),
    options.guards.requireCsrf,
  ];

  app.put<{ Body: PasswordChangeBody }>(
    "/account/password",
    {
      preHandler: authenticatedMutation,
      schema: { body: passwordChangeBodySchema },
    },
    async (request, reply) => {
      await options.service.changePassword({
        currentPassword: request.body.currentPassword,
        metadata: {
          requestId: request.id,
          sourceClient: sourceClient(request),
        },
        newPassword: request.body.newPassword,
        userId: authenticatedUserId(request),
      });
      return reply.status(204).send();
    },
  );

  app.get(
    "/admin/users",
    {
      preHandler: [
        options.guards.authenticate,
        options.guards.requirePermission("system.admin"),
      ],
    },
    async (): Promise<{ items: AccountUser[] }> => ({
      items: await options.service.listUsers(),
    }),
  );

  app.post<{
    Body: AdministratorConfirmationBody;
    Params: { userId: string };
  }>(
    "/admin/users/:userId/reset-password",
    {
      preHandler: administratorMutation,
      schema: {
        body: administratorConfirmationBodySchema,
        params: userParamsSchema,
      },
    },
    async (request) => ({
      temporaryPassword: await options.service.resetPassword({
        actorId: authenticatedUserId(request),
        currentPassword: request.body.currentPassword,
        metadata: {
          requestId: request.id,
          sourceClient: sourceClient(request),
        },
        reason: request.body.reason,
        targetUserId: request.params.userId,
      }),
    }),
  );

  app.put<{ Body: UserStateBody; Params: { userId: string } }>(
    "/admin/users/:userId/state",
    {
      preHandler: administratorMutation,
      schema: { body: userStateBodySchema, params: userParamsSchema },
    },
    async (request) =>
      options.service.setUserState({
        actorId: authenticatedUserId(request),
        currentPassword: request.body.currentPassword,
        metadata: {
          requestId: request.id,
          sourceClient: sourceClient(request),
        },
        reason: request.body.reason,
        state: request.body.state,
        targetUserId: request.params.userId,
      }),
  );

  app.post<{
    Body: AdministratorConfirmationBody;
    Params: { userId: string };
  }>(
    "/admin/users/:userId/revoke-sessions",
    {
      preHandler: administratorMutation,
      schema: {
        body: administratorConfirmationBodySchema,
        params: userParamsSchema,
      },
    },
    async (request, reply) => {
      await options.service.revokeSessions({
        actorId: authenticatedUserId(request),
        currentPassword: request.body.currentPassword,
        metadata: {
          requestId: request.id,
          sourceClient: sourceClient(request),
        },
        reason: request.body.reason,
        targetUserId: request.params.userId,
      });
      return reply.status(204).send();
    },
  );
}
