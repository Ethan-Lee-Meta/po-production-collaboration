import {
  createTradeProfileSchema,
  customerProfileCandidateDecisionSchema,
  updateTradeProfileSchema,
} from "@po-flow/contracts";
import {
  CustomerMasterCandidateConflictError,
  CustomerMasterCandidateIncompleteError,
  CustomerMasterCandidateNotFoundError,
  CustomerMasterCandidateScopeError,
  CustomerMasterCandidateStateError,
  CustomerMasterCustomerNotFoundError,
  type CustomerMasterDataRepository,
  CustomerMasterDefaultConflictError,
  CustomerMasterProfileConflictError,
  CustomerMasterProfileNotFoundError,
  CustomerMasterProfileValidationError,
} from "@po-flow/database";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";

import type { AuthGuards } from "../auth/guards.js";
import { ApplicationError } from "../plugins/error-handler.js";

interface CustomerMasterDataRoutesOptions {
  guards: AuthGuards;
  repository: CustomerMasterDataRepository;
}

const customerParamsSchema = {
  type: "object",
  additionalProperties: false,
  required: ["customerId"],
  properties: { customerId: { type: "string", format: "uuid" } },
} as const;

const customerProfileParamsSchema = {
  type: "object",
  additionalProperties: false,
  required: ["customerId", "profileId"],
  properties: {
    customerId: { type: "string", format: "uuid" },
    profileId: { type: "string", format: "uuid" },
  },
} as const;

const candidateParamsSchema = {
  type: "object",
  additionalProperties: false,
  required: ["candidateId"],
  properties: { candidateId: { type: "string", format: "uuid" } },
} as const;

const unassignedQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(100),
});

function applicationError(
  code: ConstructorParameters<typeof ApplicationError>[0]["code"],
  message: string,
  statusCode: number,
  meta?: Record<string, unknown>,
) {
  return new ApplicationError({ code, message, statusCode, meta });
}

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw applicationError("VALIDATION_ERROR", "客户主体资料无效。", 400);
  }
  return result.data;
}

function actor(request: FastifyRequest) {
  const id = request.authContext?.user.id;
  if (!id) throw applicationError("UNAUTHORIZED", "登录已失效。", 401);
  return {
    id,
    requestId: request.id,
    sourceClient:
      request.headers["x-client-kind"] === "miniapp" ? "miniapp" : "web",
  };
}

function mapRepositoryError(error: unknown): never {
  if (
    error instanceof CustomerMasterCustomerNotFoundError ||
    error instanceof CustomerMasterProfileNotFoundError ||
    error instanceof CustomerMasterCandidateNotFoundError
  ) {
    throw applicationError(
      "NOT_FOUND",
      "客户、主体资料或候选资料不存在。",
      404,
    );
  }
  if (error instanceof CustomerMasterProfileConflictError) {
    throw applicationError(
      "CONFLICT",
      "主体资料已被其他用户修改，请重新加载后再保存。",
      409,
      { currentVersion: error.currentVersion },
    );
  }
  if (error instanceof CustomerMasterCandidateConflictError) {
    throw applicationError(
      "CONFLICT",
      "候选资料已被其他用户处理，请重新加载。",
      409,
      { currentVersion: error.currentVersion },
    );
  }
  if (error instanceof CustomerMasterDefaultConflictError) {
    throw applicationError(
      "CONFLICT",
      "该客户同一资料类型已经存在其他默认项，请刷新后重试。",
      409,
    );
  }
  if (error instanceof CustomerMasterCandidateStateError) {
    throw applicationError("CONFLICT", "该候选资料已经处理。", 409);
  }
  if (error instanceof CustomerMasterCandidateIncompleteError) {
    throw applicationError(
      "VALIDATION_ERROR",
      "候选资料不足以建立新主体，请补齐法定名称、地址和国家。",
      400,
    );
  }
  if (
    error instanceof CustomerMasterCandidateScopeError ||
    error instanceof CustomerMasterProfileValidationError
  ) {
    throw applicationError(
      "VALIDATION_ERROR",
      "主体类型、客户范围、启用状态或字段内容无效。",
      400,
    );
  }
  throw error;
}

export async function customerMasterDataRoutes(
  app: FastifyInstance,
  options: CustomerMasterDataRoutesOptions,
): Promise<void> {
  const readGuards = [
    options.guards.authenticate,
    options.guards.requirePermission("customer.read"),
  ];
  const adminReadGuards = [
    options.guards.authenticate,
    options.guards.requirePermission("system.admin"),
  ];
  const writeGuards = [...adminReadGuards, options.guards.requireCsrf];

  app.get<{ Params: { customerId: string } }>(
    "/customers/:customerId/workspace",
    { preHandler: readGuards, schema: { params: customerParamsSchema } },
    async (request) => {
      try {
        return await options.repository.workspace(request.params.customerId);
      } catch (error) {
        return mapRepositoryError(error);
      }
    },
  );

  app.get<{ Querystring: Record<string, string | undefined> }>(
    "/customer-profile-candidates/unassigned",
    { preHandler: adminReadGuards },
    async (request) => ({
      items: await options.repository.listUnassignedCandidates(
        parse(unassignedQuerySchema, request.query).limit,
      ),
    }),
  );

  app.post<{ Params: { customerId: string }; Body: unknown }>(
    "/customers/:customerId/profiles",
    {
      preHandler: writeGuards,
      schema: { params: customerParamsSchema },
    },
    async (request, reply) => {
      const input = parse(createTradeProfileSchema, request.body);
      if (input.kind === "company") {
        throw applicationError(
          "VALIDATION_ERROR",
          "客户工作区不能创建我方主体。",
          400,
        );
      }
      if (input.customerId !== request.params.customerId) {
        throw applicationError(
          "VALIDATION_ERROR",
          "请求中的客户范围不一致。",
          400,
        );
      }
      try {
        return reply.code(201).send(
          await options.repository.createProfile(
            request.params.customerId,
            {
              active: input.active,
              data: input.data,
              isDefault: input.isDefault,
              reason: input.reason,
              role: input.kind,
            },
            actor(request),
          ),
        );
      } catch (error) {
        return mapRepositoryError(error);
      }
    },
  );

  app.put<{
    Params: { customerId: string; profileId: string };
    Body: unknown;
  }>(
    "/customers/:customerId/profiles/:profileId",
    {
      preHandler: writeGuards,
      schema: { params: customerProfileParamsSchema },
    },
    async (request) => {
      const input = parse(updateTradeProfileSchema, request.body);
      try {
        return await options.repository.updateProfile(
          request.params.customerId,
          request.params.profileId,
          input,
          actor(request),
        );
      } catch (error) {
        return mapRepositoryError(error);
      }
    },
  );

  app.post<{ Params: { candidateId: string }; Body: unknown }>(
    "/customer-profile-candidates/:candidateId/decision",
    {
      preHandler: writeGuards,
      schema: { params: candidateParamsSchema },
    },
    async (request) => {
      const input = parse(customerProfileCandidateDecisionSchema, request.body);
      try {
        return await options.repository.decideCandidate(
          request.params.candidateId,
          input,
          actor(request),
        );
      } catch (error) {
        return mapRepositoryError(error);
      }
    },
  );
}
