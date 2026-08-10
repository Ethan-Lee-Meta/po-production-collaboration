import type { AuditLogRepository } from "@po-flow/database";
import type { FastifyInstance, FastifyRequest } from "fastify";

import type { AuthGuards } from "../auth/guards.js";

interface RuntimeErrorRoutesOptions {
  guards: AuthGuards;
  repository: AuditLogRepository;
}

interface RuntimeErrorBody {
  kind: "network_error" | "runtime_error" | "unhandled_rejection";
  message: string;
  occurredAt: string;
  release?: string;
  route?: string;
  stack?: string;
}

const bodySchema = {
  type: "object",
  additionalProperties: false,
  required: ["kind", "message", "occurredAt"],
  properties: {
    kind: {
      type: "string",
      enum: ["network_error", "runtime_error", "unhandled_rejection"],
    },
    message: { type: "string", minLength: 1, maxLength: 500 },
    occurredAt: { type: "string", format: "date-time", maxLength: 40 },
    release: { type: "string", minLength: 1, maxLength: 100 },
    route: { type: "string", minLength: 1, maxLength: 300 },
    stack: { type: "string", minLength: 1, maxLength: 4_000 },
  },
} as const;

function sourceClient(request: FastifyRequest): "miniapp" | "web" {
  return request.headers["x-client-kind"] === "miniapp" ? "miniapp" : "web";
}

export async function runtimeErrorRoutes(
  app: FastifyInstance,
  options: RuntimeErrorRoutesOptions,
): Promise<void> {
  app.post<{ Body: RuntimeErrorBody }>(
    "/",
    {
      config: { rateLimit: { max: 10, timeWindow: "1 minute" } },
      preHandler: [options.guards.authenticate, options.guards.requireCsrf],
      schema: { body: bodySchema },
    },
    async (request, reply) => {
      const actorId = request.authContext?.user.id;
      if (!actorId) {
        throw new Error("Authenticated route is missing auth context");
      }
      await options.repository.recordRuntimeError({
        actorId,
        kind: request.body.kind,
        message: request.body.message,
        occurredAt: request.body.occurredAt,
        release: request.body.release,
        requestId: request.id,
        route: request.body.route,
        sourceClient: sourceClient(request),
        stack: request.body.stack,
      });
      return reply.status(204).send();
    },
  );
}
