import { updateCustomerSchema } from "@po-flow/contracts";
import {
  CustomerRecordNotFoundError,
  type CustomerRepository,
  CustomerVersionConflictError,
} from "@po-flow/database";
import type { FastifyInstance, FastifyRequest } from "fastify";

import type { AuthGuards } from "../auth/guards.js";
import { ApplicationError } from "../plugins/error-handler.js";

interface CustomerRoutesOptions {
  guards: AuthGuards;
  repository: CustomerRepository;
}

const idParamsSchema = {
  type: "object",
  additionalProperties: false,
  required: ["id"],
  properties: { id: { type: "string", format: "uuid" } },
} as const;

function actor(request: FastifyRequest) {
  const id = request.authContext?.user.id;
  if (!id) {
    throw new ApplicationError({
      code: "UNAUTHORIZED",
      message: "登录已失效。",
      statusCode: 401,
    });
  }
  return {
    id,
    requestId: request.id,
    sourceClient:
      request.headers["x-client-kind"] === "miniapp" ? "miniapp" : "web",
  };
}

export async function customerRoutes(
  app: FastifyInstance,
  options: CustomerRoutesOptions,
): Promise<void> {
  const readGuards = [
    options.guards.authenticate,
    options.guards.requirePermission("customer.read"),
  ];
  const writeGuards = [
    options.guards.authenticate,
    options.guards.requirePermission("system.admin"),
    options.guards.requireCsrf,
  ];

  app.get("/", { preHandler: readGuards }, async () => ({
    items: await options.repository.list(),
  }));

  app.get<{ Params: { id: string } }>(
    "/:id",
    {
      preHandler: readGuards,
      schema: { params: idParamsSchema },
    },
    async (request) => {
      const customer = await options.repository.findById(request.params.id);
      if (!customer) {
        throw new ApplicationError({
          code: "NOT_FOUND",
          message: "客户不存在。",
          statusCode: 404,
        });
      }
      return customer;
    },
  );

  app.put<{ Params: { id: string }; Body: unknown }>(
    "/:id",
    {
      preHandler: writeGuards,
      schema: { params: idParamsSchema },
    },
    async (request) => {
      const parsed = updateCustomerSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new ApplicationError({
          code: "VALIDATION_ERROR",
          message: "客户资料无效。",
          statusCode: 400,
        });
      }
      try {
        return await options.repository.update(
          request.params.id,
          parsed.data,
          actor(request),
        );
      } catch (error) {
        if (error instanceof CustomerRecordNotFoundError) {
          throw new ApplicationError({
            code: "NOT_FOUND",
            message: "客户不存在。",
            statusCode: 404,
          });
        }
        if (error instanceof CustomerVersionConflictError) {
          throw new ApplicationError({
            code: "CONFLICT",
            message: "客户资料已被其他用户修改，请刷新后重试。",
            statusCode: 409,
          });
        }
        throw error;
      }
    },
  );
}
