import { randomUUID } from "node:crypto";

import type { DatabaseConnection } from "@po-flow/database";
import { LOGGER_REDACT_PATHS } from "@po-flow/observability";
import swagger from "@fastify/swagger";
import Fastify, { type FastifyInstance, LogController } from "fastify";

import type { AppConfig } from "./config.js";
import {
  createDatabaseReadinessCheck,
  registerDatabase,
} from "./plugins/database.js";
import { registerErrorHandlers } from "./plugins/error-handler.js";
import { registerRequestContext } from "./plugins/request-context.js";
import type { ReadinessCheck } from "./readiness.js";
import { healthRoutes } from "./routes/health.js";

export interface BuildAppOptions {
  config: AppConfig;
  databaseConnection?: DatabaseConnection;
  readinessChecks?: readonly ReadinessCheck[];
}

export async function buildApp(
  options: BuildAppOptions,
): Promise<FastifyInstance> {
  const app = Fastify({
    genReqId: () => randomUUID(),
    logController: new LogController({
      disableRequestLogging: options.config.nodeEnv === "test",
    }),
    logger:
      options.config.nodeEnv === "test"
        ? false
        : {
            level: options.config.logLevel,
            redact: {
              paths: [...LOGGER_REDACT_PATHS],
              censor: "[REDACTED]",
            },
          },
    requestIdHeader: "x-request-id",
  });

  registerRequestContext(app);
  registerErrorHandlers(app);

  const readinessChecks = [...(options.readinessChecks ?? [])];
  if (options.databaseConnection) {
    registerDatabase(app, options.databaseConnection);
    readinessChecks.unshift(
      createDatabaseReadinessCheck(options.databaseConnection.db),
    );
  }

  await app.register(swagger, {
    stripBasePath: false,
    openapi: {
      info: {
        title: "PO Production Collaboration API",
        version: "0.1.0",
      },
      servers: [{ url: "/api/v1" }],
    },
  });

  await app.register(healthRoutes, {
    prefix: "/api/v1/health",
    checks: readinessChecks,
  });

  app.get(
    "/api/v1/openapi.json",
    { schema: { hide: true } },
    async (_request, reply) => reply.send(app.swagger()),
  );

  return app;
}
