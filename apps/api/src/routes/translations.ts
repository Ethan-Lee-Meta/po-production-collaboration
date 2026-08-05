import {
  translationEntryInputSchema,
  translationKindSchema,
} from "@po-flow/contracts";
import {
  TranslationEntryNotFoundError,
  type TranslationRepository,
  TranslationScopeError,
} from "@po-flow/database";
import type { FastifyInstance } from "fastify";
import { z } from "zod";

import type { AuthGuards } from "../auth/guards.js";
import { ApplicationError } from "../plugins/error-handler.js";

interface TranslationRoutesOptions {
  guards: AuthGuards;
  repository: TranslationRepository;
}

const listQuerySchema = z.object({
  kind: translationKindSchema.optional(),
  customerCode: z.string().trim().max(30).toUpperCase().optional(),
  query: z.string().trim().max(200).optional(),
  active: z
    .enum(["true", "false"])
    .transform((value) => value === "true")
    .optional(),
  limit: z.coerce.number().int().min(1).max(1_000).default(500),
});

const missingQuerySchema = z.object({
  kind: translationKindSchema.optional(),
  customerCode: z.string().trim().max(30).toUpperCase().optional(),
  limit: z.coerce.number().int().min(1).max(1_000).default(500),
});

const idParamsSchema = z.object({ id: z.uuid() });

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
    throw applicationError("VALIDATION_ERROR", "翻译词条数据无效。", 400);
  }
  return parsed.data;
}

function mapTranslationError(error: unknown): never {
  if (error instanceof TranslationEntryNotFoundError) {
    throw applicationError("NOT_FOUND", "翻译词条不存在。", 404);
  }
  if (error instanceof TranslationScopeError) {
    throw applicationError("CONFLICT", error.message, 409);
  }
  throw error;
}

export async function translationRoutes(
  app: FastifyInstance,
  options: TranslationRoutesOptions,
): Promise<void> {
  const readGuards = [
    options.guards.authenticate,
    options.guards.requirePermission("system.admin"),
  ];
  const writeGuards = [...readGuards, options.guards.requireCsrf];

  app.get<{ Querystring: Record<string, string | undefined> }>(
    "/",
    { preHandler: readGuards },
    async (request) => {
      const query = parse(listQuerySchema, request.query);
      return {
        items: await options.repository.list(query),
        nextCursor: null,
      };
    },
  );

  app.get<{ Querystring: Record<string, string | undefined> }>(
    "/missing",
    { preHandler: readGuards },
    async (request) => {
      const query = parse(missingQuerySchema, request.query);
      return {
        items: await options.repository.listMissing(query),
        nextCursor: null,
      };
    },
  );

  app.post(
    "/",
    { preHandler: writeGuards },
    async (request, reply) => {
      try {
        const record = await options.repository.save(
          parse(translationEntryInputSchema, request.body),
        );
        return reply.status(201).send(record);
      } catch (error) {
        mapTranslationError(error);
      }
    },
  );

  app.put<{ Params: { id: string } }>(
    "/:id",
    { preHandler: writeGuards },
    async (request) => {
      try {
        const { id } = parse(idParamsSchema, request.params);
        return await options.repository.update(
          id,
          parse(translationEntryInputSchema, request.body),
        );
      } catch (error) {
        mapTranslationError(error);
      }
    },
  );

  app.delete<{ Params: { id: string } }>(
    "/:id",
    { preHandler: writeGuards },
    async (request, reply) => {
      try {
        const { id } = parse(idParamsSchema, request.params);
        await options.repository.remove(id);
        return reply.status(204).send();
      } catch (error) {
        mapTranslationError(error);
      }
    },
  );
}
