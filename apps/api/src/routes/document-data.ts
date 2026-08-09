import {
  bulkDocumentDataSchema,
  createTradeProfileSchema,
  documentDataSelectionSchema,
  documentPreflightSchema,
  updatePurchaseOrderDocumentDataSchema,
  updateTradeProfileSchema,
} from "@po-flow/contracts";
import {
  CustomerMasterDefaultConflictError,
  CustomerMasterProfileConflictError,
  CustomerMasterProfileNotFoundError,
  CustomerMasterProfileValidationError,
  DocumentDataConflictError,
  DocumentDataPurchaseOrderNotFoundError,
  type DocumentDataRepository,
  TradeProfileConflictError,
  TradeProfileCustomerScopeError,
  TradeProfileNotFoundError,
} from "@po-flow/database";
import {
  preflightBusinessDocument,
  preflightSourceArchiveFiles,
} from "@po-flow/domain";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";

import type { AuthGuards } from "../auth/guards.js";
import { ApplicationError } from "../plugins/error-handler.js";

interface DocumentDataRoutesOptions {
  guards: AuthGuards;
  repository: DocumentDataRepository;
}

const idParamsSchema = {
  type: "object",
  additionalProperties: false,
  required: ["id"],
  properties: { id: { type: "string", format: "uuid" } },
} as const;

const profileQuerySchema = z.object({
  customerId: z.uuid().optional(),
  kind: z.enum(["company", "customer", "consignee", "notify_party"]).optional(),
});

function applicationError(
  code: ConstructorParameters<typeof ApplicationError>[0]["code"],
  message: string,
  statusCode: number,
) {
  return new ApplicationError({ code, message, statusCode });
}

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw applicationError("VALIDATION_ERROR", "业务文件资料无效。", 400);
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
    error instanceof DocumentDataPurchaseOrderNotFoundError ||
    error instanceof TradeProfileNotFoundError ||
    error instanceof CustomerMasterProfileNotFoundError
  ) {
    throw applicationError("NOT_FOUND", "PO 或主体资料不存在。", 404);
  }
  if (
    error instanceof DocumentDataConflictError ||
    error instanceof TradeProfileConflictError ||
    error instanceof CustomerMasterProfileConflictError ||
    error instanceof CustomerMasterDefaultConflictError
  ) {
    throw applicationError(
      "CONFLICT",
      "资料已被其他用户更新，请刷新后重试。",
      409,
    );
  }
  if (error instanceof TradeProfileCustomerScopeError) {
    throw applicationError(
      "VALIDATION_ERROR",
      "主体资料与客户范围不匹配。",
      400,
    );
  }
  if (error instanceof CustomerMasterProfileValidationError) {
    throw applicationError(
      "VALIDATION_ERROR",
      "客户主体资料不能包含银行字段，且默认资料必须处于启用状态。",
      400,
    );
  }
  throw error;
}

export async function documentDataRoutes(
  app: FastifyInstance,
  options: DocumentDataRoutesOptions,
): Promise<void> {
  const readGuards = [
    options.guards.authenticate,
    options.guards.requirePermission("document.generate"),
  ];
  const documentWriteGuards = [...readGuards, options.guards.requireCsrf];
  const profileWriteGuards = [
    options.guards.authenticate,
    options.guards.requirePermission("system.admin"),
    options.guards.requireCsrf,
  ];

  app.get<{ Params: { id: string } }>(
    "/purchase-orders/:id/document-data",
    { preHandler: readGuards, schema: { params: idParamsSchema } },
    async (request) => {
      const record = await options.repository.findByPurchaseOrderId(
        request.params.id,
      );
      if (!record) throw applicationError("NOT_FOUND", "PO 不存在。", 404);
      return record;
    },
  );

  app.put<{ Params: { id: string }; Body: unknown }>(
    "/purchase-orders/:id/document-data",
    { preHandler: documentWriteGuards, schema: { params: idParamsSchema } },
    async (request) => {
      try {
        return await options.repository.updatePurchaseOrderData(
          request.params.id,
          parse(updatePurchaseOrderDocumentDataSchema, request.body),
          actor(request),
        );
      } catch (error) {
        return mapRepositoryError(error);
      }
    },
  );

  app.post<{ Body: unknown }>(
    "/documents/data/selection",
    { preHandler: readGuards },
    async (request) => {
      const input = parse(documentDataSelectionSchema, request.body);
      const ids = [...new Set(input.purchaseOrderIds)];
      if (ids.length !== input.purchaseOrderIds.length) {
        throw applicationError("VALIDATION_ERROR", "PO 选择包含重复项。", 400);
      }
      const items = await options.repository.listByPurchaseOrderIds(ids);
      if (items.length !== ids.length) {
        throw applicationError("NOT_FOUND", "部分 PO 不存在。", 404);
      }
      return { items };
    },
  );

  app.post<{ Body: unknown }>(
    "/documents/data/bulk",
    { preHandler: documentWriteGuards },
    async (request) => {
      const input = parse(bulkDocumentDataSchema, request.body);
      try {
        return {
          items: await options.repository.applyBulkDefaults(
            input,
            actor(request),
          ),
        };
      } catch (error) {
        return mapRepositoryError(error);
      }
    },
  );

  app.post<{ Body: unknown }>(
    "/documents/preflight",
    { preHandler: readGuards },
    async (request) => {
      const input = parse(documentPreflightSchema, request.body);
      const ids = [...new Set(input.purchaseOrderIds)];
      if (ids.length !== input.purchaseOrderIds.length) {
        throw applicationError("VALIDATION_ERROR", "PO 选择包含重复项。", 400);
      }
      const purchaseOrders =
        await options.repository.loadBusinessPurchaseOrders(ids);
      if (purchaseOrders.length !== ids.length) {
        throw applicationError("NOT_FOUND", "部分 PO 不存在。", 404);
      }
      if (input.templateKey === "source-archive-v1") {
        const sources =
          await options.repository.loadSourceArchiveSelection(ids);
        return preflightSourceArchiveFiles(
          ids,
          sources.mappedPurchaseOrderIds,
          sources.totalSizeBytes,
          1024 * 1024 * 1024,
        );
      }
      return preflightBusinessDocument(input.templateKey, purchaseOrders);
    },
  );

  app.get<{ Querystring: Record<string, string | undefined> }>(
    "/trade-profiles",
    { preHandler: readGuards },
    async (request) => ({
      items: await options.repository.listTradeProfiles(
        parse(profileQuerySchema, request.query),
      ),
    }),
  );

  app.post<{ Body: unknown }>(
    "/trade-profiles",
    { preHandler: profileWriteGuards },
    async (request, reply) => {
      try {
        return reply
          .code(201)
          .send(
            await options.repository.createTradeProfile(
              parse(createTradeProfileSchema, request.body),
              actor(request),
            ),
          );
      } catch (error) {
        return mapRepositoryError(error);
      }
    },
  );

  app.put<{ Params: { id: string }; Body: unknown }>(
    "/trade-profiles/:id",
    { preHandler: profileWriteGuards, schema: { params: idParamsSchema } },
    async (request) => {
      try {
        return await options.repository.updateTradeProfile(
          request.params.id,
          parse(updateTradeProfileSchema, request.body),
          actor(request),
        );
      } catch (error) {
        return mapRepositoryError(error);
      }
    },
  );
}
