import { hasGlobalProgressScope } from "@po-flow/contracts";
import {
  type AsyncMutualExclusion,
  StyleImageNotFoundError,
  StyleImagePermissionError,
  StyleImagePurchaseOrderLockedError,
  type StyleImageRepository,
  StyleImageTaskInvalidError,
  StyleImageVersionConflictError,
} from "@po-flow/database";
import {
  EmptySourceFileError,
  FileSecurityScanUnavailableError,
  InvalidStyleImageFilenameError,
  type SourceFileStorage,
  StyleImageTooLargeError,
  UnsupportedStyleImageError,
} from "@po-flow/file-storage";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";

import type { AuthGuards } from "../auth/guards.js";
import { ApplicationError } from "../plugins/error-handler.js";

interface StyleImageRoutesOptions {
  guards: AuthGuards;
  maxBytes: number;
  repository: StyleImageRepository;
  storage: SourceFileStorage;
  styleImageMutationLock: AsyncMutualExclusion;
}

const idParamsSchema = z.object({ id: z.uuid() });
const expectedVersionSchema = z.coerce.number().int().nonnegative();
const expectedVersionQuerySchema = z.object({
  expectedVersion: expectedVersionSchema.optional(),
});
const uploadLimitBytes = 8 * 1_024 * 1_024;

function applicationError(
  code: ConstructorParameters<typeof ApplicationError>[0]["code"],
  message: string,
  statusCode: number,
): ApplicationError {
  return new ApplicationError({ code, message, statusCode });
}

function actor(request: FastifyRequest) {
  const user = request.authContext?.user;
  if (!user) {
    throw applicationError("UNAUTHORIZED", "登录已失效，请重新登录。", 401);
  }
  return {
    id: user.id,
    roleKeys: user.roles,
    canViewAll: hasGlobalProgressScope(user.roles),
    isAdmin: user.roles.includes("administrator"),
    requestId: request.id,
    sourceClient:
      request.headers["x-client-kind"] === "miniapp" ? "miniapp" : "web",
  };
}

function parseId(value: unknown) {
  const parsed = idParamsSchema.safeParse(value);
  if (!parsed.success) {
    throw applicationError("VALIDATION_ERROR", "请求数据无效。", 400);
  }
  return parsed.data.id;
}

function parseExpectedVersion(value: unknown): number {
  const parsed = expectedVersionSchema.safeParse(value);
  if (!parsed.success) {
    throw applicationError("VALIDATION_ERROR", "图片字段版本无效。", 400);
  }
  return parsed.data;
}

function parseExpectedVersionQuery(value: unknown): number | undefined {
  const parsed = expectedVersionQuerySchema.safeParse(value);
  if (!parsed.success) {
    throw applicationError("VALIDATION_ERROR", "图片字段版本无效。", 400);
  }
  return parsed.data.expectedVersion;
}

function withContentUrl<T extends { id: string }>(image: T) {
  return {
    ...image,
    contentUrl: `/api/v1/style-images/${image.id}/content`,
  };
}

function multipartErrorCode(error: unknown): string | undefined {
  return typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof error.code === "string"
    ? error.code
    : undefined;
}

function mapError(error: unknown): never {
  if (error instanceof FileSecurityScanUnavailableError) {
    throw applicationError(
      "INTERNAL_ERROR",
      "文件安全扫描暂不可用，请稍后重试。",
      503,
    );
  }
  if (error instanceof StyleImageNotFoundError) {
    throw applicationError("NOT_FOUND", "款式图片或对应 PO 不存在。", 404);
  }
  if (error instanceof StyleImagePermissionError) {
    throw applicationError(
      "FORBIDDEN",
      "当前账号无权查看或替换该 PO 的款式图片。",
      403,
    );
  }
  if (
    error instanceof StyleImageVersionConflictError ||
    error instanceof StyleImagePurchaseOrderLockedError
  ) {
    throw applicationError(
      "CONFLICT",
      "图片或 PO 状态已经变化，请刷新后重试。",
      409,
    );
  }
  if (error instanceof StyleImageTaskInvalidError) {
    throw applicationError(
      "VALIDATION_ERROR",
      "只能在 PO 建档节点更新款式图片。",
      400,
    );
  }
  if (
    error instanceof UnsupportedStyleImageError ||
    error instanceof InvalidStyleImageFilenameError
  ) {
    throw applicationError(
      "UNSUPPORTED_FILE_TYPE",
      "只允许上传内容有效的 JPG、PNG 或 WebP 图片。",
      415,
    );
  }
  if (error instanceof EmptySourceFileError) {
    throw applicationError("VALIDATION_ERROR", "图片文件为空。", 400);
  }
  if (
    error instanceof StyleImageTooLargeError ||
    multipartErrorCode(error) === "FST_REQ_FILE_TOO_LARGE"
  ) {
    throw applicationError("FILE_TOO_LARGE", "款式图片不能超过 8 MB。", 413);
  }
  if (
    ["FST_FILES_LIMIT", "FST_FIELDS_LIMIT", "FST_PARTS_LIMIT"].includes(
      multipartErrorCode(error) ?? "",
    )
  ) {
    throw applicationError(
      "VALIDATION_ERROR",
      "每次只能上传一张图片和一个版本号。",
      400,
    );
  }
  throw error;
}

async function assertCanReadPurchaseOrder(
  request: FastifyRequest,
  purchaseOrderId: string,
  repository: StyleImageRepository,
) {
  const currentActor = actor(request);
  if (
    !currentActor.canViewAll &&
    !(await repository.canReadPurchaseOrder(
      purchaseOrderId,
      currentActor.roleKeys,
    ))
  ) {
    throw new StyleImagePermissionError();
  }
}

export async function styleImageRoutes(
  app: FastifyInstance,
  options: StyleImageRoutesOptions,
): Promise<void> {
  const readGuards = [
    options.guards.authenticate,
    options.guards.requirePermission("progress.read"),
  ];
  const writeGuards = [
    options.guards.authenticate,
    options.guards.requirePermission("progress.write"),
    options.guards.requireCsrf,
  ];
  const maxBytes = Math.min(options.maxBytes, uploadLimitBytes);

  app.get<{ Params: unknown }>(
    "/purchase-orders/:id/style-images",
    { preHandler: readGuards },
    async (request) => {
      const purchaseOrderId = parseId(request.params);
      try {
        await assertCanReadPurchaseOrder(
          request,
          purchaseOrderId,
          options.repository,
        );
        const result =
          await options.repository.listForPurchaseOrder(purchaseOrderId);
        return {
          currentImageId: result.currentImageId,
          items: result.items.map(withContentUrl),
        };
      } catch (error) {
        return mapError(error);
      }
    },
  );

  app.get<{ Params: unknown }>(
    "/style-images/:id/content",
    { preHandler: readGuards },
    async (request, reply) => {
      try {
        const image = await options.repository.findById(
          parseId(request.params),
        );
        if (!image) return mapError(new StyleImageNotFoundError());
        await assertCanReadPurchaseOrder(
          request,
          image.purchaseOrderId,
          options.repository,
        );
        return reply
          .header("Cache-Control", "private, no-store")
          .header("ETag", `"${image.sha256}"`)
          .header(
            "Content-Disposition",
            `inline; filename*=UTF-8''${encodeURIComponent(image.originalName)}`,
          )
          .type(image.mediaType)
          .send(options.storage.open(image.storageKey));
      } catch (error) {
        return mapError(error);
      }
    },
  );

  app.post<{ Params: unknown; Querystring: unknown }>(
    "/workflow-tasks/:id/style-image",
    {
      preHandler: writeGuards,
      schema: { consumes: ["multipart/form-data"] },
    },
    async (request, reply) => {
      if (!request.isMultipart()) {
        throw applicationError(
          "VALIDATION_ERROR",
          "请使用 multipart/form-data 上传图片。",
          400,
        );
      }
      try {
        return await options.styleImageMutationLock.runExclusive(async () => {
          const taskId = parseId(request.params);
          const currentActor = actor(request);
          let expectedVersion = parseExpectedVersionQuery(request.query);
          let preflightComplete = false;
          let stored: Awaited<
            ReturnType<SourceFileStorage["storeStyleImage"]>
          > | null = null;
          if (expectedVersion !== undefined) {
            await options.repository.assertCanReplace(
              taskId,
              expectedVersion,
              currentActor,
            );
            preflightComplete = true;
          }
          for await (const part of request.parts({
            limits: { fields: 1, fileSize: maxBytes, files: 1, parts: 2 },
          })) {
            if (part.type === "file") {
              if (!preflightComplete) {
                throw applicationError(
                  "VALIDATION_ERROR",
                  "请先提交最新图片字段版本，再提交图片文件。",
                  400,
                );
              }
              stored = await options.storage.storeStyleImage({
                stream: part.file,
                originalName: part.filename,
                declaredMediaType: part.mimetype,
                maxBytes,
              });
            } else if (part.fieldname === "expectedVersion") {
              const multipartVersion = parseExpectedVersion(part.value);
              if (
                expectedVersion !== undefined &&
                expectedVersion !== multipartVersion
              ) {
                throw applicationError(
                  "VALIDATION_ERROR",
                  "查询参数与表单中的图片字段版本不一致。",
                  400,
                );
              }
              expectedVersion = multipartVersion;
              if (!preflightComplete) {
                await options.repository.assertCanReplace(
                  taskId,
                  expectedVersion,
                  currentActor,
                );
                preflightComplete = true;
              }
            }
          }
          if (!stored || expectedVersion === undefined) {
            throw applicationError(
              "VALIDATION_ERROR",
              "请选择图片并提交最新字段版本。",
              400,
            );
          }
          const result = await options.repository.replace(
            taskId,
            expectedVersion,
            stored,
            currentActor,
          );
          return reply.status(201).send({
            ...result,
            image: withContentUrl(result.image),
          });
        });
      } catch (error) {
        return mapError(error);
      }
    },
  );
}
