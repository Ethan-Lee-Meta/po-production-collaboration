import { API_VERSION } from "@po-flow/contracts";
import type { FastifyPluginAsync } from "fastify";

import { type ReadinessCheck, runReadinessChecks } from "../readiness.js";

interface HealthRouteOptions {
  checks: readonly ReadinessCheck[];
}

const healthResponseSchema = {
  type: "object",
  additionalProperties: false,
  required: ["status", "version"],
  properties: {
    status: { type: "string" },
    version: { type: "string" },
  },
} as const;

const readinessResponseSchema = {
  type: "object",
  additionalProperties: false,
  required: ["status", "dependencies"],
  properties: {
    status: { type: "string" },
    dependencies: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["name", "status"],
        properties: {
          name: { type: "string" },
          status: { type: "string", enum: ["ready", "unavailable"] },
        },
      },
    },
  },
} as const;

export const healthRoutes: FastifyPluginAsync<HealthRouteOptions> = async (
  app,
  options,
) => {
  app.get(
    "/live",
    {
      schema: {
        tags: ["health"],
        summary: "Process liveness",
        response: { 200: healthResponseSchema },
      },
    },
    async () => ({ status: "ok", version: API_VERSION }),
  );

  app.get(
    "/ready",
    {
      schema: {
        tags: ["health"],
        summary: "Dependency readiness",
        response: {
          200: readinessResponseSchema,
          503: readinessResponseSchema,
        },
      },
    },
    async (_request, reply) => {
      const dependencies = await runReadinessChecks(options.checks);
      const ready = dependencies.every(({ status }) => status === "ready");

      return reply.status(ready ? 200 : 503).send({
        status: ready ? "ready" : "unavailable",
        dependencies,
      });
    },
  );
};
