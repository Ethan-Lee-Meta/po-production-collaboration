import type { Readable } from "node:stream";

import {
  createFilteredProgressGenerationSchema,
  createGenerationBatchSchema,
  hasGlobalProgressScope,
} from "@po-flow/contracts";
import {
  DocumentMixedCustomerError,
  DocumentPreflightError,
  DocumentPurchaseOrderNotFoundError,
  type DocumentRepository,
  DocumentTemplateNotFoundError,
  type RecordListPaginationRepository,
  type WorkflowTaskPaginationRepository,
} from "@po-flow/database";
import {
  FileSecurityScanUnavailableError,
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
  paginationRepository: RecordListPaginationRepository;
  repository: DocumentRepository;
  storage: SourceFileStorage;
  taskPaginationRepository: WorkflowTaskPaginationRepository;
}

const listQuerySchema = z.object({
  cursor: z.string().max(500).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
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

function decodeCursor(value: string | undefined) {
  if (!value) return undefined;
  try {
    const parsed = z
      .object({ createdAt: z.iso.datetime(), id: z.uuid() })
      .parse(JSON.parse(Buffer.from(value, "base64url").toString("utf8")));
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

function authenticatedUser(request: FastifyRequest) {
  const user = request.authContext?.user;
  if (!user) throw applicationError("UNAUTHORIZED", "登录已失效。", 401);
  return user;
}

function actor(request: FastifyRequest) {
  const user = authenticatedUser(request);
  return {
    id: user.id,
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
      "选择的 PO 不完整、包含重复项或超过模板上限，请重新筛选。",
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
      const page = await options.paginationRepository.listDocuments({
        cursor: decodeCursor(query.cursor),
        limit: query.limit,
      });
      return {
        items: page.items.map(publicBatch),
        nextCursor: page.nextCursor ? encodeCursor(page.nextCursor) : null,
        total: page.total,
      };
    },
  );

  app.post("/progress", { preHandler: writeGuards }, async (request, reply) => {
    try {
      const input = parse(createFilteredProgressGenerationSchema, request.body);
      const user = authenticatedUser(request);
      const filters = { ...input.filters, limit: 1 };
      const canViewAll = hasGlobalProgressScope(user.roles);
      const purchaseOrderIds = canViewAll
        ? await options.taskPaginationRepository.listAllPurchaseOrderIds(
            filters,
          )
        : await options.taskPaginationRepository.listPurchaseOrderIdsForRoles(
            user.roles,
            filters,
          );
      if (purchaseOrderIds.length === 0) {
        throw applicationError(
          "DOCUMENT_SELECTION_INVALID",
          "当前筛选条件没有可导出的 PO。",
          400,
        );
      }
      const batch = await options.repository.createGenerationBatch(
        {
          filters: {
            ...input.filters,
            selectionMode: "server_filters",
            taskScope: canViewAll ? "all" : "mine",
          },
          purchaseOrderIds,
          templateKey: input.templateKey,
        },
        actor(request),
      );
      if (!batch) throw new Error("Generation batch could not be loaded");
      return reply.code(202).send(publicBatch(batch));
    } catch (error) {
      mapGenerationError(error);
    }
  });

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
    "/comments/import",
    {
      preHandler: writeGuards,
      schema: { consumes: ["multipart/form-data"] },
    },
    async (request, reply) => {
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
      let stored: Awaited<
        ReturnType<SourceFileStorage["storeCommentImportFile"]>
      >;
      try {
        stored = await options.storage.storeCommentImportFile(buffer);
      } catch (error) {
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
            "XLSX 文件内容无效。",
            415,
          );
        }
        throw error;
      }
      try {
        const queued = await options.repository.queueCommentImport(
          {
            originalName: part.filename,
            sha256: stored.sha256,
            sizeBytes: stored.sizeBytes,
            storageKey: stored.storageKey,
          },
          actor(request),
        );
        return reply.status(202).send({
          duplicate: queued.duplicate,
          id: queued.id,
          importedCount:
            typeof queued.result.importedCount === "number"
              ? queued.result.importedCount
              : null,
          state: queued.state,
        });
      } catch (error) {
        if (stored.created) {
          await options.storage.delete(stored.storageKey);
        }
        throw error;
      }
    },
  );

  app.get<{ Params: { id: string } }>(
    "/comments/imports/:id",
    { preHandler: readGuards, schema: { params: idParamsSchema } },
    async (request) => {
      const record = await options.repository.findCommentImport(
        request.params.id,
      );
      if (!record) {
        throw applicationError("NOT_FOUND", "批注导入任务不存在。", 404);
      }
      return {
        id: record.id,
        state: record.state,
        importedCount:
          typeof record.result.importedCount === "number"
            ? record.result.importedCount
            : null,
        failureMessage:
          record.state === "failed"
            ? "导入失败，请检查文件内容后重新上传。"
            : null,
        createdAt: record.createdAt.toISOString(),
        completedAt: record.completedAt?.toISOString() ?? null,
      };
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
        .header("cache-control", "private, no-store")
        .header(
          "content-disposition",
          `attachment; filename="progress.xlsx"; filename*=UTF-8''${encoded}`,
        )
        .type(file.mediaType)
        .send(options.storage.open(file.storageKey));
    },
  );
}
