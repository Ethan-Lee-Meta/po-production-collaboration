import type { Readable } from "node:stream";

import { createGenerationBatchSchema } from "@po-flow/contracts";
import {
  CommentImportValidationError,
  DocumentMixedCustomerError,
  DocumentPreflightError,
  DocumentPurchaseOrderNotFoundError,
  type DocumentRepository,
  DocumentSelectionTooLargeError,
  DocumentTemplateNotFoundError,
  type WorkflowRepository,
} from "@po-flow/database";
import { parseCustomerCommentsWorkbook } from "@po-flow/document-engine";
import {
  type SourceFileStorage,
  UnsupportedSourceFileError,
} from "@po-flow/file-storage";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";

import type { AuthGuards } from "../auth/guards.js";
import { ApplicationError } from "../plugins/error-handler.js";

interface DocumentRoutesOptions {
  guards: AuthGuards;
  maxBytes: number;
  repository: DocumentRepository;
  storage: SourceFileStorage;
  workflowRepository: WorkflowRepository;
}

const listQuerySchema = z.object({
  cursor: z.string().max(500).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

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

const progressFilteredGenerationSchema = z.object({
  templateKey: z.literal("internal-progress-v1"),
  scope: z.enum(["mine", "all"]).default("mine"),
  filters: z
    .object({
      bucket: z.enum(["ready", "waiting", "completed", "all"]).default("all"),
      customerId: z.uuid().optional(),
      purchaseOrderState: z
        .enum(["draft", "review", "active", "completed", "cancelled"])
        .optional(),
      stageKey: z.string().trim().min(1).max(80).optional(),
      assigneeUserId: z.uuid().optional(),
      exFactoryDateFrom: z.iso.date().optional(),
      exFactoryDateTo: z.iso.date().optional(),
      keyword: z.string().trim().min(1).max(120).optional(),
    })
    .default({ bucket: "all" }),
});

const idParamsSchema = {
  type: "object",
  additionalProperties: false,
  required: ["id"],
  properties: { id: { type: "string", format: "uuid" } },
} as const;

const fileParamsSchema = {
  type: "object",
  additionalProperties: false,
  required: ["id", "fileId"],
  properties: {
    id: { type: "string", format: "uuid" },
    fileId: { type: "string", format: "uuid" },
  },
} as const;

function applicationError(
  code: ConstructorParameters<typeof ApplicationError>[0]["code"],
  message: string,
  statusCode: number,
) {
  return new ApplicationError({ code, message, statusCode });
}

async function readUpload(stream: Readable, maxBytes: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of stream) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > maxBytes) {
      throw applicationError("FILE_TOO_LARGE", "文件超过允许大小。", 413);
    }
    chunks.push(buffer);
  }
  if (size === 0) {
    throw applicationError("VALIDATION_ERROR", "上传文件为空。", 400);
  }
  return Buffer.concat(chunks, size);
}

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw applicationError("VALIDATION_ERROR", "文件生成参数无效。", 400);
  }
  return parsed.data;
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

function publicBatch<T extends { filterSnapshot: Record<string, unknown> }>(
  record: T,
) {
  const { filterSnapshot, ...safe } = record;
  return {
    ...safe,
    filters:
      typeof filterSnapshot.filters === "object" &&
      filterSnapshot.filters !== null
        ? filterSnapshot.filters
        : {},
  };
}

function mapGenerationError(error: unknown): never {
  if (error instanceof DocumentTemplateNotFoundError) {
    throw applicationError("NOT_FOUND", "文件模板未启用。", 404);
  }
  if (error instanceof DocumentPurchaseOrderNotFoundError) {
    throw applicationError(
      "VALIDATION_ERROR",
      "选择的 PO 不完整或包含重复项，请重新筛选。",
      400,
    );
  }
  if (error instanceof DocumentSelectionTooLargeError) {
    throw applicationError(
      "DOCUMENT_SELECTION_INVALID",
      `当前筛选结果包含 ${error.selectedCount} 张 PO，超过该模板允许的 ${error.maximumCount} 张，请缩小筛选范围后重试。`,
      400,
    );
  }
  if (error instanceof DocumentMixedCustomerError) {
    throw applicationError(
      "VALIDATION_ERROR",
      "该文件不能混合不同客户，请只选择一个客户。",
      400,
    );
  }
  if (error instanceof DocumentPreflightError) {
    throw applicationError(
      "DOCUMENT_SELECTION_INVALID",
      error.message || "业务资料不完整，无法生成文件。",
      400,
    );
  }
  throw error;
}

export async function documentRoutes(
  app: FastifyInstance,
  options: DocumentRoutesOptions,
): Promise<void> {
  const readGuards = [
    options.guards.authenticate,
    options.guards.requirePermission("document.generate"),
  ];
  const writeGuards = [...readGuards, options.guards.requireCsrf];

  app.get<{ Querystring: Record<string, string | undefined> }>(
    "/",
    { preHandler: readGuards },
    async (request) => {
      const query = parse(listQuerySchema, request.query);
      const filters = {
        cursor: decodeCursor(query.cursor),
        limit: query.limit,
      };
      const [rows, totalCount] = await Promise.all([
        options.repository.list(filters),
        options.repository.count(),
      ]);
      const hasMore = rows.length > query.limit;
      const items = rows.slice(0, query.limit);
      const last = items.at(-1);
      return {
        items: items.map(publicBatch),
        nextCursor: hasMore && last ? encodeCursor(last) : null,
        totalCount,
      };
    },
  );

  app.post("/", { preHandler: writeGuards }, async (request, reply) => {
    try {
      const batch = await options.repository.createGenerationBatch(
        parse(createGenerationBatchSchema, request.body),
        actor(request),
      );
      if (!batch) throw new Error("Generation batch could not be loaded");
      return reply.code(202).send(publicBatch(batch));
    } catch (error) {
      mapGenerationError(error);
    }
  });

  app.post(
    "/from-progress-filter",
    { preHandler: writeGuards },
    async (request, reply) => {
      const input = parse(progressFilteredGenerationSchema, request.body);
      const requestActor = actor(request);
      const isAdmin =
        request.authContext?.user.roles.includes("administrator") ?? false;
      if (input.scope === "all" && !isAdmin) {
        throw applicationError(
          "FORBIDDEN",
          "只有管理员可以导出全部人员范围。",
          403,
        );
      }
      const purchaseOrderIds =
        input.scope === "all"
          ? await options.workflowRepository.resolveAllTaskPurchaseOrderIds(
              input.filters,
            )
          : await options.workflowRepository.resolveTaskPurchaseOrderIdsForUser(
              requestActor.id,
              input.filters,
            );
      if (purchaseOrderIds.length === 0) {
        throw applicationError(
          "DOCUMENT_SELECTION_INVALID",
          "当前筛选条件没有可导出的 PO。",
          400,
        );
      }
      try {
        const batch = await options.repository.createGenerationBatch(
          {
            templateKey: input.templateKey,
            purchaseOrderIds,
            filters: {
              ...input.filters,
              scope: input.scope,
              selectionMode: "all-filtered",
              source: "progress-page",
              resolvedPurchaseOrderCount: purchaseOrderIds.length,
            },
          },
          requestActor,
        );
        if (!batch) {
          throw new Error("Generation batch could not be loaded");
        }
        return reply.code(202).send(publicBatch(batch));
      } catch (error) {
        mapGenerationError(error);
      }
    },
  );

  app.post(
    "/comments/import",
    {
      preHandler: writeGuards,
      schema: { consumes: ["multipart/form-data"] },
    },
    async (request) => {
      if (!request.isMultipart()) {
        throw applicationError(
          "VALIDATION_ERROR",
          "请上传客户进度 XLSX。",
          400,
        );
      }
      const part = await request.file({
        limits: { fileSize: options.maxBytes, files: 1, parts: 1 },
      });
      if (!part?.filename.toLowerCase().endsWith(".xlsx")) {
        throw applicationError(
          "UNSUPPORTED_FILE_TYPE",
          "只允许上传系统导出的 XLSX。",
          415,
        );
      }
      const buffer = await readUpload(part.file, options.maxBytes);
      let parsedComments: Awaited<
        ReturnType<typeof parseCustomerCommentsWorkbook>
      >;
      try {
        parsedComments = await parseCustomerCommentsWorkbook(buffer);
      } catch (error) {
        throw applicationError(
          "VALIDATION_ERROR",
          error instanceof Error ? error.message : "无法读取客户进度工作簿。",
          400,
        );
      }
      let stored: Awaited<
        ReturnType<SourceFileStorage["storeCommentImportFile"]>
      >;
      try {
        stored = await options.storage.storeCommentImportFile(buffer);
      } catch (error) {
        if (error instanceof UnsupportedSourceFileError) {
          throw applicationError(
            "UNSUPPORTED_FILE_TYPE",
            "XLSX 文件内容无效。",
            415,
          );
        }
        throw error;
      }
      try {
        return await options.repository.importComments(
          {
            comments: parsedComments,
            originalName: part.filename,
            sha256: stored.sha256,
            sizeBytes: stored.sizeBytes,
            storageKey: stored.storageKey,
          },
          actor(request),
        );
      } catch (error) {
        if (stored.created) {
          await options.storage.delete(stored.storageKey);
        }
        if (error instanceof CommentImportValidationError) {
          throw applicationError("VALIDATION_ERROR", error.message, 400);
        }
        throw error;
      }
    },
  );

  app.get<{ Params: { id: string } }>(
    "/:id",
    { preHandler: readGuards, schema: { params: idParamsSchema } },
    async (request) => {
      const batch = await options.repository.findById(request.params.id);
      if (!batch) {
        throw applicationError("NOT_FOUND", "文件生成批次不存在。", 404);
      }
      return publicBatch(batch);
    },
  );

  app.get<{ Params: { id: string; fileId: string } }>(
    "/:id/files/:fileId/download",
    { preHandler: readGuards, schema: { params: fileParamsSchema } },
    async (request, reply) => {
      const file = await options.repository.findFile(
        request.params.id,
        request.params.fileId,
      );
      if (!file) {
        throw applicationError("NOT_FOUND", "生成文件不存在。", 404);
      }
      const encoded = encodeURIComponent(file.filename);
      return reply
        .header(
          "content-disposition",
          `attachment; filename="progress.xlsx"; filename*=UTF-8''${encoded}`,
        )
        .type(file.mediaType)
        .send(options.storage.open(file.storageKey));
    },
  );
}
