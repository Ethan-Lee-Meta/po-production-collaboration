import { randomUUID } from "node:crypto";

import {
  CustomerRepository,
  type DatabaseConnection,
  IdentityRepository,
  PurchaseOrderRepository,
} from "@po-flow/database";
import { LOGGER_REDACT_PATHS } from "@po-flow/observability";
import cookie from "@fastify/cookie";
import rateLimit from "@fastify/rate-limit";
import swagger from "@fastify/swagger";
import Fastify, { type FastifyInstance, LogController } from "fastify";

import type { AppConfig } from "./config.js";
import {
  createDatabaseReadinessCheck,
  registerDatabase,
} from "./plugins/database.js";
import { registerErrorHandlers } from "./plugins/error-handler.js";
import { registerRequestContext } from "./plugins/request-context.js";
import { createAuthGuards } from "./auth/guards.js";
import { AuthService } from "./auth/service.js";
import type { ReadinessCheck } from "./readiness.js";
import { healthRoutes } from "./routes/health.js";
import { authCookieNames, authRoutes } from "./routes/auth.js";
import { customerRoutes } from "./routes/customers.js";
import { purchaseOrderRoutes } from "./routes/purchase-orders.js";

export interface BuildAppOptions {
  config: AppConfig;
  databaseConnection?: DatabaseConnection;
  readinessChecks?: readonly ReadinessCheck[];
}

export async function buildApp(
  options: BuildAppOptions,
): Promise<FastifyInstance> {
  const app = Fastify({
    bodyLimit: 1024 * 1024,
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

  await app.register(cookie);
  await app.register(rateLimit, { global: false });
  app.decorateRequest("authContext", null);

  await app.register(healthRoutes, {
    prefix: "/api/v1/health",
    checks: readinessChecks,
  });

  if (options.databaseConnection) {
    const identityRepository = new IdentityRepository(
      options.databaseConnection.db,
    );
    const authService = new AuthService(
      identityRepository,
      options.config.sessionTtlHours,
    );
    const cookieNames = authCookieNames(options.config.sessionCookieSecure);
    const authGuards = createAuthGuards({
      csrfCookieName: cookieNames.csrf,
      repository: identityRepository,
      sessionCookieName: cookieNames.session,
      toPublicUser: (record) => authService.toPublicUser(record),
    });
    await app.register(authRoutes, {
      prefix: "/api/v1/auth",
      config: options.config,
      guards: authGuards,
      repository: identityRepository,
      service: authService,
    });
    await app.register(customerRoutes, {
      prefix: "/api/v1/customers",
      guards: authGuards,
      repository: new CustomerRepository(options.databaseConnection.db),
    });
    await app.register(purchaseOrderRoutes, {
      prefix: "/api/v1/purchase-orders",
      guards: authGuards,
      repository: new PurchaseOrderRepository(options.databaseConnection.db),
    });
  }

  app.get(
    "/api/v1/openapi.json",
    { schema: { hide: true } },
    async (_request, reply) => reply.send(app.swagger()),
  );

  return app;
}
