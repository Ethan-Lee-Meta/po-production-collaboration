import {
  acceptImportReviewSchema,
  sourceFileStateSchema,
} from "@po-flow/contracts";
import {
  type AsyncMutualExclusion,
  DuplicateSourceFileError,
  ImportCancelledPurchaseOrderError,
  ImportCustomerMismatchError,
  ImportCustomerNotFoundError,
  type ImportedStyleImageRepository,
  ImportMixedCustomerError,
  ImportPurchaseOrderConflictError,
  ImportBatchNumberConflictError,
  type ImportRepository,
  ImportReviewMismatchError,
  ImportReviewStateError,
  ImportStyleImageCandidateDuplicateError,
  ImportStyleImageCandidateRequiredError,
  ImportStyleImageDecisionMismatchError,
  ImportStyleImageDecisionRequiredError,
  ImportTestFlagForbiddenError,
  importedStyleImageCandidate,
  importedStyleImageForDraft,
  type PurchaseOrderRepository,
  type RecordListPaginationRepository,
  SourceFileNotFoundError,
  WorkflowAlreadyActivatedError,
  type WorkflowRepository,
} from "@po-flow/database";
import {
  EmptySourceFileError,
  FileSecurityScanUnavailableError,
  InvalidSourceFilenameError,
  type SourceFileStorage,
  SourceFileTooLargeError,
  UnsupportedSourceFileError,
} from "@po-flow/file-storage";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";

import type { AuthGuards } from "../auth/guards.js";
import { ApplicationError } from "../plugins/error-handler.js";
import { publicSourceFile } from "./import-public-record.js";

interface ImportRoutesOptions {
  guards: AuthGuards;
  importedStyleImages: ImportedStyleImageRepository;
  maxBytes: number;
  paginationRepository: RecordListPaginationRepository;
  repository: ImportRepository;
  purchaseOrders: PurchaseOrderRepository;
  storage: SourceFileStorage;
  styleImageMutationLock: AsyncMutualExclusion;
  workflows: WorkflowRepository;
}

const listQuerySchema = z.object({
  customerId: z.uuid().optional(),
  state: sourceFileStateSchema.optional(),
  cursor: z.string().max(500).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

const styleImageQuerySchema = z
  .object({
    candidateKey: z.string().trim().min(1).max(180).optional(),
    draftKey: z.string().trim().min(1).max(150).optional(),
  })
  .refine((value) => Boolean(value.candidateKey || value.draftKey));

const idParamsSchema = {
  type: "object",
  additionalProperties: false,
  required: ["id"],
  properties: { id: { type: "string", format: "uuid" } },
} as const;

function applicationError(
  code: ConstructorParameters<typeof ApplicationError>[0]["code"],
  message: string,
  statusCode: number,
): ApplicationError {
  return new ApplicationError({ code, message, statusCode });
}

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw applicationError("VALIDATION_ERROR", "请求数据无效。", 400);
  }
  return parsed.data;
}

function actor(request: FastifyRequest) {
  const id = request.authContext?.user.id;
  if (!id) {
    throw applicationError("UNAUTHORIZED", "登录已失效，请重新登录。", 401);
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

function decodeCursor(value: string | undefined) {
  if (!value) return undefined;
  try {
    const decoded = JSON.parse(
      Buffer.from(value, "base64url").toString("utf8"),
    );
    const parsed = z
      .object({ createdAt: z.iso.datetime(), id: z.uuid() })
      .parse(decoded);
    return { createdAt: new Date(parsed.createdAt), id: parsed.id };
  } catch {
    throw applicationError("VALIDATION_ERROR", "分页游标无效。", 400);
  }
}

function encodeCursor(record: { createdAt: Date; id: string }): string {
  return Buffer.from(
    JSON.stringify({
      createdAt: record.createdAt.toISOString(),
      id: record.id,
    }),
  ).toString("base64url");
}

function multipartErrorCode(error: unknown): string | undefined {
  return typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof error.code === "string"
    ? error.code
    : undefined;
}

function mapUploadError(error: unknown): never {
  if (error instanceof DuplicateSourceFileError) {
    throw applicationError(
      "DUPLICATE_FILE",
      "完全相同的文件已经导入，不能重复导入。",
      409,
    );
  }
  if (error instanceof ImportCustomerNotFoundError) {
    throw applicationError("NOT_FOUND", "选择的客户不存在。", 404);
  }
  if (error instanceof SourceFileTooLargeError) {
    throw applicationError("FILE_TOO_LARGE", "文件超过允许的大小。", 413);
  }
  if (error instanceof FileSecurityScanUnavailableError) {
    throw applicationError(
      "INTERNAL_ERROR",
      "文件安全扫描暂不可用，请稍后重试。",
      503,
    );
  }
  if (error instanceof UnsupportedSourceFileError) {
    throw applicationError(
      "UNSUPPORTED_FILE_TYPE",
      "只允许上传内容有效的 PDF 或 XLSX 文件。",
      415,
    );
  }
  if (
    error instanceof InvalidSourceFilenameError ||
    error instanceof EmptySourceFileError
  ) {
    throw applicationError("VALIDATION_ERROR", "文件名无效或文件为空。", 400);
  }
  if (multipartErrorCode(error) === "FST_REQ_FILE_TOO_LARGE") {
    throw applicationError("FILE_TOO_LARGE", "文件超过允许的大小。", 413);
  }
  if (
    ["FST_FILES_LIMIT", "FST_FIELDS_LIMIT", "FST_PARTS_LIMIT"].includes(
      multipartErrorCode(error) ?? "",
    )
  ) {
    throw applicationError(
      "VALIDATION_ERROR",
      "每次只能上传一个文件，不能附带多余字段。",
      400,
    );
  }
  throw error;
}

function mapReviewError(error: unknown): never {
  if (error instanceof ImportBatchNumberConflictError) {
    throw applicationError("CONFLICT", error.message, 409);
  }
  if (error instanceof SourceFileNotFoundError) {
    throw applicationError("NOT_FOUND", "导入文件不存在。", 404);
  }
  if (error instanceof ImportReviewStateError) {
    throw applicationError(
      "CONFLICT",
      "该文件当前不处于待核对状态，请刷新后重试。",
      409,
    );
  }
  if (error instanceof ImportReviewMismatchError) {
    throw applicationError(
      "CONFLICT",
      "提交的 PO 条目与最新解析结果不一致，请刷新后重新核对。",
      409,
    );
  }
  if (error instanceof ImportStyleImageDecisionRequiredError) {
    throw applicationError(
      "VALIDATION_ERROR",
      "请逐行选择款式图片，或明确选择暂不使用自动图片。",
      400,
    );
  }
  if (error instanceof ImportStyleImageCandidateRequiredError) {
    throw applicationError(
      "VALIDATION_ERROR",
      "已选择保留图片，但尚未选择具体候选图片。",
      400,
    );
  }
  if (error instanceof ImportStyleImageCandidateDuplicateError) {
    throw applicationError(
      "CONFLICT",
      "同一张候选图片不能同时绑定到两个 PO，请重新选择。",
      409,
    );
  }
  if (error instanceof ImportStyleImageDecisionMismatchError) {
    throw applicationError(
      "CONFLICT",
      "候选图片或可绑定 PO 范围已经变化，请刷新预览后重新确认。",
      409,
    );
  }
  if (error instanceof ImportMixedCustomerError) {
    throw applicationError(
      "VALIDATION_ERROR",
      "同一来源文件中的 PO 必须属于同一个客户。",
      400,
    );
  }
  if (error instanceof ImportCustomerMismatchError) {
    throw applicationError(
      "CONFLICT",
      "解析客户与上传时选择的客户不一致，请检查后重新导入。",
      409,
    );
  }
  if (error instanceof ImportCustomerNotFoundError) {
    throw applicationError("NOT_FOUND", "解析结果中的客户不存在。", 404);
  }
  if (error instanceof ImportCancelledPurchaseOrderError) {
    throw applicationError(
      "CONFLICT",
      "已有同号 PO 已取消，不能通过导入自动恢复。",
      409,
    );
  }
  if (error instanceof ImportPurchaseOrderConflictError) {
    throw applicationError(
      "CONFLICT",
      "PO 已被其他操作更新，请刷新后重试。",
      409,
    );
  }
  if (error instanceof ImportTestFlagForbiddenError) {
    throw applicationError(
      "FORBIDDEN",
      "只有管理员可以将 PO 标记为测试 PO。",
      403,
    );
  }
  throw error;
}

export async function importRoutes(
  app: FastifyInstance,
  options: ImportRoutesOptions,
): Promise<void> {
  const readGuards = [
    options.guards.authenticate,
    options.guards.requirePermission("import.read"),
  ];
  const writeGuards = [
    options.guards.authenticate,
    options.guards.requirePermission("import.write"),
    options.guards.requireCsrf,
  ];

  app.post(
    "/batch-number-context",
    { preHandler: writeGuards },
    async (request) => {
      const input = parse(
        z.object({
          drafts: z
            .array(
              z.object({
                customerCode: z
                  .string()
                  .trim()
                  .max(30)
                  .toUpperCase()
                  .optional(),
                poNumber: z.string().trim().max(100).optional(),
              }),
            )
            .max(2000),
        }),
        request.body,
      );
      return options.repository.batchNumberContext(input.drafts);
    },
  );

  app.get<{ Querystring: Record<string, string | undefined> }>(
    "/",
    { preHandler: readGuards },
    async (request) => {
      const query = parse(listQuerySchema, request.query);
      const page = await options.paginationRepository.listImports({
        customerId: query.customerId,
        cursor: decodeCursor(query.cursor),
        limit: query.limit,
        state: query.state,
      });
      return {
        items: page.items.map(publicSourceFile),
        nextCursor: page.nextCursor ? encodeCursor(page.nextCursor) : null,
        total: page.total,
      };
    },
  );

  app.get<{ Params: { id: string } }>(
    "/:id",
    { preHandler: readGuards, schema: { params: idParamsSchema } },
    async (request) => {
      const sourceFile = await options.repository.findById(request.params.id);
      if (!sourceFile) {
        throw applicationError("NOT_FOUND", "导入文件不存在。", 404);
      }
      return publicSourceFile(sourceFile);
    },
  );

  app.get<{
    Params: { id: string };
    Querystring: Record<string, string | undefined>;
  }>(
    "/:id/style-image",
    { preHandler: readGuards, schema: { params: idParamsSchema } },
    async (request, reply) => {
      const query = parse(styleImageQuerySchema, request.query);
      const sourceFile = await options.repository.findById(request.params.id);
      if (!sourceFile) {
        throw applicationError("NOT_FOUND", "导入文件不存在。", 404);
      }
      if (sourceFile.state !== "review") {
        throw applicationError(
          "CONFLICT",
          "只有待核对文件可以预览自动提取图片。",
          409,
        );
      }
      const image = query.candidateKey
        ? importedStyleImageCandidate(sourceFile.metadata, query.candidateKey)
        : importedStyleImageForDraft(
            sourceFile.metadata,
            query.draftKey as string,
          );
      if (!image) {
        throw applicationError("NOT_FOUND", "该候选图片不存在或已失效。", 404);
      }
      return reply
        .header("Cache-Control", "private, no-store")
        .header("ETag", `"${image.sha256}"`)
        .header("X-Content-Type-Options", "nosniff")
        .header(
          "Content-Disposition",
          `inline; filename*=UTF-8''${encodeURIComponent(image.originalName)}`,
        )
        .type(image.mediaType)
        .send(options.storage.open(image.storageKey));
    },
  );

  app.post<{ Params: { id: string } }>(
    "/:id/accept",
    { preHandler: writeGuards, schema: { params: idParamsSchema } },
    async (request) => {
      try {
        const importActor = actor(request);
        const review = parse(acceptImportReviewSchema, request.body);
        const drafts = await options.importedStyleImages.prepareReviewDrafts(
          request.params.id,
          review.drafts,
          importActor.id,
        );
        const accepted = await options.repository.acceptReview(
          request.params.id,
          { ...review, drafts },
          importActor,
        );
        const activatedPurchaseOrderIds: string[] = [];
        const activationFailures: Array<{
          purchaseOrderId: string;
          message: string;
        }> = [];
        const styleImageResults: Array<{
          purchaseOrderId: string;
          state: string;
          imageId?: string;
        }> = [];
        const styleImageFailures: Array<{
          purchaseOrderId: string;
          message: string;
        }> = [];
        for (const purchaseOrderId of accepted.purchaseOrderIds) {
          const purchaseOrder =
            await options.purchaseOrders.findById(purchaseOrderId);
          if (!purchaseOrder) {
            activationFailures.push({
              purchaseOrderId,
              message: "导入成功，但找不到 PO，未能激活生产流程。",
            });
            continue;
          }
          let workflowReady = false;
          try {
            await options.workflows.activatePurchaseOrder(
              purchaseOrderId,
              purchaseOrder.rowVersion,
              importActor,
            );
            activatedPurchaseOrderIds.push(purchaseOrderId);
            workflowReady = true;
          } catch (error) {
            if (error instanceof WorkflowAlreadyActivatedError) {
              activatedPurchaseOrderIds.push(purchaseOrderId);
              workflowReady = true;
            } else {
              activationFailures.push({
                purchaseOrderId,
                message: "PO 已导入，但生产流程激活失败，可在 PO 详情中重试。",
              });
            }
          }
          if (!workflowReady) continue;
          try {
            const applied = await options.styleImageMutationLock.runExclusive(
              async () =>
                options.importedStyleImages.applyToPurchaseOrder(
                  purchaseOrderId,
                  importActor,
                ),
            );
            styleImageResults.push({
              purchaseOrderId,
              state: applied.state,
              ...(applied.state === "applied" || applied.state === "unchanged"
                ? { imageId: applied.imageId }
                : {}),
            });
          } catch {
            styleImageFailures.push({
              purchaseOrderId,
              message:
                "PO 和生产流程已建立，但自动提取图片应用失败，可人工上传图片。",
            });
          }
        }
        return {
          activatedPurchaseOrderIds,
          activationFailures,
          purchaseOrderIds: accepted.purchaseOrderIds,
          sourceFile: publicSourceFile(accepted.sourceFile),
          styleImageFailures,
          styleImageResults,
        };
      } catch (error) {
        mapReviewError(error);
      }
    },
  );

  app.post(
    "/",
    {
      preHandler: writeGuards,
      schema: { consumes: ["multipart/form-data"] },
    },
    async (request, reply) => {
      if (!request.isMultipart()) {
        throw applicationError(
          "VALIDATION_ERROR",
          "请使用 multipart/form-data 上传文件。",
          400,
        );
      }

      let customerId: string | undefined;
      let storedFile: Awaited<
        ReturnType<SourceFileStorage["storeSourceFile"]>
      > | null = null;
      try {
        for await (const part of request.parts({
          limits: {
            fields: 2,
            fileSize: options.maxBytes,
            files: 1,
            parts: 3,
          },
        })) {
          if (part.type === "file") {
            storedFile = await options.storage.storeSourceFile({
              stream: part.file,
              originalName: part.filename,
              declaredMediaType: part.mimetype,
              maxBytes: options.maxBytes,
            });
            continue;
          }
          if (part.fieldname === "customerId") {
            customerId = parse(z.uuid(), part.value);
          }
        }
        if (!storedFile) {
          throw applicationError(
            "VALIDATION_ERROR",
            "请选择一个 PDF 或 XLSX 文件。",
            400,
          );
        }
        const queued = await options.repository.queue(
          {
            customerId,
            sha256: storedFile.sha256,
            originalName: storedFile.originalName,
            storedName: storedFile.storedName,
            storageKey: storedFile.storageKey,
            mediaType: storedFile.mediaType,
            sizeBytes: storedFile.sizeBytes,
          },
          actor(request),
        );
        return reply.status(202).send({
          jobId: queued.jobId,
          sourceFile: publicSourceFile(queued.sourceFile),
        });
      } catch (error) {
        return mapUploadError(error);
      }
    },
  );
}
