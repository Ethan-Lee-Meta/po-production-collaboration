import type {
  AuditLogCursor,
  AuditLogRepository,
} from "@po-flow/database";
import type { FastifyInstance } from "fastify";
import { z } from "zod";

import type { AuthGuards } from "../auth/guards.js";
import { ApplicationError } from "../plugins/error-handler.js";

interface AuditLogRoutesOptions {
  guards: AuthGuards;
  repository: AuditLogRepository;
}

const querySchema = z.object({
  action: z.string().trim().min(1).max(120).optional(),
  actorId: z.uuid().optional(),
  createdFrom: z.iso.datetime({ offset: true }).optional(),
  createdTo: z.iso.datetime({ offset: true }).optional(),
  cursor: z.string().max(500).optional(),
  keyword: z.string().trim().min(1).max(120).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  sourceClient: z.string().trim().min(1).max(50).optional(),
});

const cursorSchema = z.object({
  createdAt: z.iso.datetime(),
  eventSource: z.enum(["audit", "status"]),
  id: z.uuid(),
});

function invalidRequest(message = "操作日志筛选条件无效。"): ApplicationError {
  return new ApplicationError({
    code: "VALIDATION_ERROR",
    message,
    statusCode: 400,
  });
}

function decodeCursor(value: string | undefined): AuditLogCursor | undefined {
  if (!value) return undefined;
  try {
    const parsed = cursorSchema.parse(
      JSON.parse(Buffer.from(value, "base64url").toString("utf8")),
    );
    return {
      createdAt: new Date(parsed.createdAt),
      eventSource: parsed.eventSource,
      id: parsed.id,
    };
  } catch {
    throw invalidRequest("操作日志分页游标无效。");
  }
}

function encodeCursor(cursor: AuditLogCursor): string {
  return Buffer.from(
    JSON.stringify({
      createdAt: cursor.createdAt.toISOString(),
      eventSource: cursor.eventSource,
      id: cursor.id,
    }),
  ).toString("base64url");
}

export async function auditLogRoutes(
  app: FastifyInstance,
  options: AuditLogRoutesOptions,
): Promise<void> {
  const adminReadGuards = [
    options.guards.authenticate,
    options.guards.requirePermission("system.admin"),
  ];

  app.get<{ Querystring: Record<string, string | undefined> }>(
    "/",
    { preHandler: adminReadGuards },
    async (request) => {
      const parsed = querySchema.safeParse(request.query);
      if (!parsed.success) throw invalidRequest();
      const {
        createdFrom,
        createdTo,
        cursor,
        ...filters
      } = parsed.data;
      const from = createdFrom ? new Date(createdFrom) : undefined;
      const to = createdTo ? new Date(createdTo) : undefined;
      if (from && to && from > to) {
        throw invalidRequest("开始时间不能晚于结束时间。");
      }
      const page = await options.repository.list({
        ...filters,
        createdFrom: from,
        createdTo: to,
        cursor: decodeCursor(cursor),
      });
      return {
        items: page.items,
        nextCursor: page.nextCursor ? encodeCursor(page.nextCursor) : null,
        total: page.total,
      };
    },
  );
}
