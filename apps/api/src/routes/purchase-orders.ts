import {
  cancelPurchaseOrderSchema,
  createPurchaseOrderSchema,
  deleteTestPurchaseOrderSchema,
  purchaseOrderMutationSchema,
  purchaseOrderStateSchema,
} from "@po-flow/contracts";
import {
  type AsyncMutualExclusion,
  CustomerNotFoundError,
  FormalPurchaseOrderDeletionError,
  PurchaseOrderCancelledError,
  PurchaseOrderConflictError,
  type PurchaseOrderInsightsRepository,
  type PurchaseOrderListPaginationRepository,
  PurchaseOrderMutationEmptyError,
  PurchaseOrderNotFoundError,
  type PurchaseOrderRepository,
  PurchaseOrderTestFlagForbiddenError,
  SharedTestPurchaseOrderResourceError,
  TestPurchaseOrderConfirmationError,
  TestPurchaseOrderDeletionConflictError,
  type TestPurchaseOrderDeletionRepository,
  TestPurchaseOrderNotFoundError,
} from "@po-flow/database";
import type { SourceFileStorage } from "@po-flow/file-storage";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";

import type { AuthGuards } from "../auth/guards.js";
import { ApplicationError } from "../plugins/error-handler.js";

interface PurchaseOrderRoutesOptions {
  deletionRepository: TestPurchaseOrderDeletionRepository;
  guards: AuthGuards;
  insightsRepository: PurchaseOrderInsightsRepository;
  paginationRepository: PurchaseOrderListPaginationRepository;
  repository: PurchaseOrderRepository;
  storage?: SourceFileStorage | undefined;
  styleImageMutationLock: AsyncMutualExclusion;
}

const listQuerySchema = z.object({
  customerId: z.uuid().optional(),
  state: purchaseOrderStateSchema.optional(),
  orderDateFrom: z.iso.date().optional(),
  orderDateTo: z.iso.date().optional(),
  exFactoryDateFrom: z.iso.date().optional(),
  exFactoryDateTo: z.iso.date().optional(),
  createdFrom: z.iso.datetime({ offset: true }).optional(),
  createdTo: z.iso.datetime({ offset: true }).optional(),
  updatedFrom: z.iso.datetime({ offset: true }).optional(),
  updatedTo: z.iso.datetime({ offset: true }).optional(),
  ownerId: z.uuid().optional(),
  keyword: z.string().trim().min(1).max(120).optional(),
  cursor: z.string().max(500).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

const idParamsSchema = {
  type: "object",
  additionalProperties: false,
  required: ["id"],
  properties: { id: { type: "string", format: "uuid" } },
} as const;

function invalidRequest(message = "请求数据无效。"): ApplicationError {
  return new ApplicationError({
    code: "VALIDATION_ERROR",
    message,
    statusCode: 400,
  });
}

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw invalidRequest();
  }
  return parsed.data;
}

function decodeCursor(value: string | undefined) {
  if (!value) {
    return undefined;
  }
  try {
    const decoded = JSON.parse(
      Buffer.from(value, "base64url").toString("utf8"),
    );
    const parsed = z
      .object({ updatedAt: z.iso.datetime(), id: z.uuid() })
      .parse(decoded);
    return { updatedAt: new Date(parsed.updatedAt), id: parsed.id };
  } catch {
    throw invalidRequest("分页游标无效。");
  }
}

function encodeCursor(record: { updatedAt: Date; id: string }): string {
  return Buffer.from(
    JSON.stringify({
      updatedAt: record.updatedAt.toISOString(),
      id: record.id,
    }),
  ).toString("base64url");
}

function actor(request: FastifyRequest) {
  const id = request.authContext?.user.id;
  if (!id) {
    throw new ApplicationError({
      code: "UNAUTHORIZED",
      message: "登录已失效，请重新登录。",
      statusCode: 401,
    });
  }
  return {
    id,
    requestId: request.id,
    sourceClient:
      request.headers["x-client-kind"] === "miniapp" ? "miniapp" : "web",
    isAdmin:
      request.authContext?.user.permissions.includes("system.admin") ?? false,
  };
}

function mapRepositoryError(error: unknown): never {
  if (
    error instanceof PurchaseOrderNotFoundError ||
    error instanceof CustomerNotFoundError
  ) {
    throw new ApplicationError({
      code: "NOT_FOUND",
      message: "客户或 PO 不存在。",
      statusCode: 404,
    });
  }
  if (error instanceof PurchaseOrderConflictError) {
    throw new ApplicationError({
      code: "CONFLICT",
      message: "PO 已存在或数据已被其他用户更新，请刷新后重试。",
      statusCode: 409,
    });
  }
  if (error instanceof PurchaseOrderCancelledError) {
    throw new ApplicationError({
      code: "PO_CANCELLED",
      message: "已取消的 PO 不能继续修改。",
      statusCode: 409,
    });
  }
  if (error instanceof PurchaseOrderMutationEmptyError) {
    throw invalidRequest("至少需要修改一个 PO 字段。");
  }
  if (error instanceof PurchaseOrderTestFlagForbiddenError) {
    throw new ApplicationError({
      code: "FORBIDDEN",
      message: "只有管理员可以设置或取消测试 PO 标记。",
      statusCode: 403,
    });
  }
  throw error;
}

export async function purchaseOrderRoutes(
  app: FastifyInstance,
  options: PurchaseOrderRoutesOptions,
): Promise<void> {
  const readGuards = [
    options.guards.authenticate,
    options.guards.requirePermission("po.read"),
  ];
  const writeGuards = [
    options.guards.authenticate,
    options.guards.requirePermission("po.write"),
    options.guards.requireCsrf,
  ];

  app.get<{ Querystring: Record<string, string | undefined> }>(
    "/",
    { preHandler: readGuards },
    async (request) => {
      const query = parse(listQuerySchema, request.query);
      const {
        createdFrom,
        createdTo,
        updatedFrom,
        updatedTo,
        cursor,
        ...filters
      } = query;
      const page = await options.paginationRepository.list({
        ...filters,
        createdFrom: createdFrom ? new Date(createdFrom) : undefined,
        createdTo: createdTo ? new Date(createdTo) : undefined,
        updatedFrom: updatedFrom ? new Date(updatedFrom) : undefined,
        updatedTo: updatedTo ? new Date(updatedTo) : undefined,
        cursor: decodeCursor(cursor),
      });
      return {
        items: page.items,
        nextCursor: page.nextCursor ? encodeCursor(page.nextCursor) : null,
        total: page.total,
      };
    },
  );

  app.get<{ Params: { id: string } }>(
    "/:id",
    { preHandler: readGuards, schema: { params: idParamsSchema } },
    async (request) => {
      const record = await options.repository.findById(request.params.id);
      if (!record) {
        throw new ApplicationError({
          code: "NOT_FOUND",
          message: "PO 不存在。",
          statusCode: 404,
        });
      }
      return record;
    },
  );

  app.get<{ Params: { id: string } }>(
    "/:id/insights",
    { preHandler: readGuards, schema: { params: idParamsSchema } },
    async (request) => {
      const permissions = request.authContext?.user.permissions ?? [];
      const record = await options.insightsRepository.findByPurchaseOrderId(
        request.params.id,
        {
          includeGeneratedFiles: permissions.includes("document.generate"),
          includeSourceFiles: permissions.includes("import.read"),
        },
      );
      if (!record) {
        throw new ApplicationError({
          code: "NOT_FOUND",
          message: "PO 不存在。",
          statusCode: 404,
        });
      }
      return record;
    },
  );

  app.post<{ Body: unknown }>(
    "/",
    { preHandler: writeGuards },
    async (request, reply) => {
      try {
        const record = await options.repository.create(
          parse(createPurchaseOrderSchema, request.body),
          actor(request),
        );
        return reply.status(201).send(record);
      } catch (error) {
        return mapRepositoryError(error);
      }
    },
  );

  app.post<{ Params: { id: string }; Body: unknown }>(
    "/:id/versions",
    {
      preHandler: writeGuards,
      schema: { params: idParamsSchema },
    },
    async (request) => {
      try {
        return await options.repository.mutate(
          request.params.id,
          parse(purchaseOrderMutationSchema, request.body),
          actor(request),
        );
      } catch (error) {
        return mapRepositoryError(error);
      }
    },
  );

  app.patch<{ Params: { id: string }; Body: unknown }>(
    "/:id/shipping-date",
    {
      preHandler: writeGuards,
      schema: { params: idParamsSchema },
    },
    async (request) => {
      const shippingDateSchema = z.object({
        rowVersion: z.int().positive(),
        reason: z.string().trim().min(2).max(1_000),
        exFactoryDate: z.iso.date(),
      });
      try {
        return await options.repository.mutate(
          request.params.id,
          parse(shippingDateSchema, request.body),
          actor(request),
        );
      } catch (error) {
        return mapRepositoryError(error);
      }
    },
  );

  app.delete<{ Params: { id: string }; Body: unknown }>(
    "/:id/test",
    {
      preHandler: [
        options.guards.authenticate,
        options.guards.requirePermission("system.admin"),
        options.guards.requireCsrf,
      ],
      schema: { params: idParamsSchema },
    },
    async (request) => {
      return options.styleImageMutationLock.runExclusive(async () => {
        const deletionActor = actor(request);
        const input = parse(deleteTestPurchaseOrderSchema, request.body);
        let staged:
          | Awaited<ReturnType<SourceFileStorage["stageDeletion"]>>
          | undefined;
        let databaseDeleted = false;
        try {
          const plan = await options.deletionRepository.prepare(
            request.params.id,
            {
              expectedRowVersion: input.rowVersion,
              confirmationPoNumber: input.confirmationPoNumber,
            },
          );
          if (plan.storageKeys.length > 0) {
            if (!options.storage) {
              throw new ApplicationError({
                code: "CONFLICT",
                message: "文件存储当前不可用，不能安全删除测试 PO。",
                statusCode: 409,
              });
            }
            staged = await options.storage.stageDeletion(plan.storageKeys);
          }
          const result = await options.deletionRepository.deletePrepared(
            plan,
            {
              expectedRowVersion: input.rowVersion,
              confirmationPoNumber: input.confirmationPoNumber,
              reason: input.reason,
            },
            deletionActor,
          );
          databaseDeleted = true;
          if (staged && options.storage) {
            await options.storage.commitDeletion(staged);
          }
          return result;
        } catch (error) {
          if (staged && options.storage && !databaseDeleted) {
            await options.storage
              .rollbackDeletion(staged)
              .catch(() => undefined);
          }
          if (!databaseDeleted) {
            await options.deletionRepository
              .recordFailure(
                request.params.id,
                deletionActor,
                input.reason,
                error instanceof Error
                  ? error.constructor.name
                  : "unknown_error",
              )
              .catch(() => undefined);
          }
          if (
            error instanceof TestPurchaseOrderNotFoundError ||
            error instanceof PurchaseOrderNotFoundError
          ) {
            throw new ApplicationError({
              code: "NOT_FOUND",
              message: "PO 不存在。",
              statusCode: 404,
            });
          }
          if (error instanceof FormalPurchaseOrderDeletionError) {
            throw new ApplicationError({
              code: "CONFLICT",
              message: "正式 PO 禁止删除，只能删除明确标记为测试的 PO。",
              statusCode: 409,
            });
          }
          if (error instanceof TestPurchaseOrderConfirmationError) {
            throw invalidRequest("输入的 PO 号与待删除 PO 不一致。");
          }
          if (
            error instanceof TestPurchaseOrderDeletionConflictError ||
            error instanceof SharedTestPurchaseOrderResourceError
          ) {
            throw new ApplicationError({
              code: "CONFLICT",
              message:
                error instanceof SharedTestPurchaseOrderResourceError
                  ? "该测试 PO 与其他 PO 共用文件或导出批次，不能直接删除。"
                  : "PO 已被其他用户更新，请刷新后重试。",
              statusCode: 409,
            });
          }
          if (databaseDeleted) {
            throw new ApplicationError({
              code: "INTERNAL_ERROR",
              message:
                "测试 PO 数据已删除，但物理文件清理未完成，请管理员检查存储回收区。",
              statusCode: 500,
            });
          }
          throw error;
        }
      });
    },
  );

  app.post<{ Params: { id: string }; Body: unknown }>(
    "/:id/cancel",
    {
      preHandler: writeGuards,
      schema: { params: idParamsSchema },
    },
    async (request) => {
      try {
        return await options.repository.cancel(
          request.params.id,
          parse(cancelPurchaseOrderSchema, request.body),
          actor(request),
        );
      } catch (error) {
        return mapRepositoryError(error);
      }
    },
  );
}
