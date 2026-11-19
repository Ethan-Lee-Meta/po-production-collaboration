import { randomUUID } from "node:crypto";
import cookie from "@fastify/cookie";
import multipart from "@fastify/multipart";
import rateLimit from "@fastify/rate-limit";
import swagger from "@fastify/swagger";
import {
  AuditLogRepository,
  CustomerMasterDataRepository,
  CustomerRepository,
  type DatabaseConnection,
  DocumentDataRepository,
  DocumentRepository,
  IdentityRepository,
  ImportedStyleImageRepository,
  ImportRepository,
  LoginThrottleRepository,
  OverviewRepository,
  PostgresAdvisoryLock,
  ProgressRepository,
  ProgressCorrectionRepository,
  PurchaseOrderInsightsRepository,
  PurchaseOrderListPaginationRepository,
  PurchaseOrderRepository,
  RecordListPaginationRepository,
  StyleImageRepository,
  TestPurchaseOrderDeletionRepository,
  TranslationRepository,
  WechatMiniappIdentityRepository,
  WechatMiniappInvitationRepository,
  WorkflowRepository,
  WorkflowTaskPaginationRepository,
} from "@po-flow/database";
import type { SourceFileStorage } from "@po-flow/file-storage";
import { LOGGER_REDACT_PATHS } from "@po-flow/observability";
import Fastify, {
  type FastifyInstance,
  LogController,
  type preHandlerHookHandler,
} from "fastify";
import { AccountService } from "./auth/account-service.js";
import { createAuthGuards } from "./auth/guards.js";
import { AuthService } from "./auth/service.js";
import {
  createWechatMiniappCodeExchange,
  type WechatMiniappCodeExchange,
} from "./auth/wechat-miniapp.js";
import { WechatMiniappAuthService } from "./auth/wechat-miniapp-auth-service.js";
import {
  createWechatMiniappInvitationArtifactProvider,
  type WechatMiniappInvitationArtifactProvider,
} from "./auth/wechat-miniapp-invitation-artifacts.js";
import type { AppConfig } from "./config.js";
import {
  createDatabaseReadinessCheck,
  registerDatabase,
} from "./plugins/database.js";
import { registerErrorHandlers } from "./plugins/error-handler.js";
import {
  type MaintenanceModeOptions,
  registerMaintenanceMode,
} from "./plugins/maintenance-mode.js";
import { registerRequestContext } from "./plugins/request-context.js";
import type { ReadinessCheck } from "./readiness.js";
import { accountRoutes } from "./routes/account.js";
import { auditLogRoutes } from "./routes/audit-logs.js";
import { authCookieNames, authRoutes } from "./routes/auth.js";
import { backupStatusRoutes } from "./routes/backup-status.js";
import { customerMasterDataRoutes } from "./routes/customer-master-data.js";
import { customerRoutes } from "./routes/customers.js";
import { documentDataRoutes } from "./routes/document-data.js";
import { documentRoutes } from "./routes/documents.js";
import { healthRoutes } from "./routes/health.js";
import { importRoutes } from "./routes/imports.js";
import { miniappIdentityRoutes } from "./routes/miniapp-identities.js";
import { overviewRoutes } from "./routes/overview.js";
import { progressRoutes } from "./routes/progress.js";
import { purchaseOrderRoutes } from "./routes/purchase-orders.js";
import { runtimeErrorRoutes } from "./routes/runtime-errors.js";
import { styleImageRoutes } from "./routes/style-images.js";
import { translationRoutes } from "./routes/translations.js";

export interface BuildAppOptions {
  config: AppConfig;
  databaseConnection?: DatabaseConnection;
  fileStorage?: SourceFileStorage;
  maintenance?: MaintenanceModeOptions;
  readinessChecks?: readonly ReadinessCheck[];
  wechatMiniappCodeExchange?: WechatMiniappCodeExchange;
  wechatMiniappInvitationArtifactProvider?: WechatMiniappInvitationArtifactProvider;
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
    trustProxy: [
      ...(options.config.trustedProxyCidrs ?? ["loopback", "uniquelocal"]),
    ],
  });

  registerRequestContext(app);
  registerErrorHandlers(app);
  if (options.maintenance) {
    registerMaintenanceMode(app, options.maintenance);
  }

  const readinessChecks = [...(options.readinessChecks ?? [])];
  let openApiPreHandlers: preHandlerHookHandler[] | null =
    options.config.nodeEnv === "production" ? null : [];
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
  await app.register(multipart, {
    limits: {
      fieldNameSize: 100,
      fieldSize: 1_024,
      fields: 2,
      fileSize: options.config.uploadMaxBytes,
      files: 1,
      headerPairs: 100,
      parts: 3,
    },
  });
  await app.register(rateLimit, { global: false });
  app.decorateRequest("authContext", null);

  await app.register(healthRoutes, {
    prefix: "/api/v1/health",
    checks: readinessChecks,
  });

  if (options.databaseConnection) {
    const styleImageMutationLock = new PostgresAdvisoryLock(
      options.databaseConnection.client,
      "style-image-mutations",
    );
    const identityRepository = new IdentityRepository(
      options.databaseConnection.db,
    );
    const wechatIdentityRepository = new WechatMiniappIdentityRepository(
      options.databaseConnection.db,
    );
    const wechatInvitationRepository = new WechatMiniappInvitationRepository(
      options.databaseConnection.db,
    );
    const recordListPaginationRepository = new RecordListPaginationRepository(
      options.databaseConnection.db,
    );
    const workflowTaskPaginationRepository =
      new WorkflowTaskPaginationRepository(options.databaseConnection.db);
    const auditLogRepository = new AuditLogRepository(
      options.databaseConnection.db,
    );
    const authService = new AuthService(
      identityRepository,
      options.config.sessionTtlHours,
      {
        loginThrottle: new LoginThrottleRepository(
          options.databaseConnection.db,
        ),
        ...(options.config.rememberedSessionTtlDays
          ? {
              rememberedSessionTtlDays: options.config.rememberedSessionTtlDays,
            }
          : {}),
      },
    );
    const cookieNames = authCookieNames(options.config.sessionCookieSecure);
    const authGuards = createAuthGuards({
      csrfCookieName: cookieNames.csrf,
      repository: identityRepository,
      rolePreviewEnabled: options.config.rolePreviewEnabled,
      sessionCookieName: cookieNames.session,
      toPublicUser: (record) => authService.toPublicUser(record),
    });
    if (options.config.nodeEnv === "production") {
      openApiPreHandlers = [
        authGuards.authenticate,
        authGuards.requirePermission("system.admin"),
      ];
    }
    const wechatCodeExchange =
      options.wechatMiniappCodeExchange ??
      (options.config.wechatMiniappAppId &&
      options.config.wechatMiniappAppSecret
        ? createWechatMiniappCodeExchange({
            appId: options.config.wechatMiniappAppId,
            appSecret: options.config.wechatMiniappAppSecret,
          })
        : undefined);
    const wechatInvitationArtifacts =
      options.wechatMiniappInvitationArtifactProvider ??
      (options.config.wechatMiniappAppId &&
      options.config.wechatMiniappAppSecret
        ? createWechatMiniappInvitationArtifactProvider({
            appId: options.config.wechatMiniappAppId,
            appSecret: options.config.wechatMiniappAppSecret,
            envVersion:
              options.config.wechatMiniappEnvVersion ??
              (options.config.nodeEnv === "production" ? "release" : "trial"),
          })
        : undefined);
    const wechatMiniappAuth =
      options.config.wechatMiniappAppId && wechatCodeExchange
        ? new WechatMiniappAuthService(
            options.config.wechatMiniappAppId,
            wechatCodeExchange,
            wechatIdentityRepository,
            wechatInvitationRepository,
            authService,
          )
        : undefined;

    await app.register(authRoutes, {
      prefix: "/api/v1/auth",
      config: options.config,
      guards: authGuards,
      repository: identityRepository,
      service: authService,
      ...(wechatMiniappAuth ? { wechatMiniappAuth } : {}),
    });
    await app.register(accountRoutes, {
      prefix: "/api/v1",
      guards: authGuards,
      ...(options.config.wechatMiniappAppId
        ? {
            miniappAppId: options.config.wechatMiniappAppId,
            miniappIdentityRepository: wechatIdentityRepository,
          }
        : {}),
      service: new AccountService(identityRepository),
    });
    await app.register(miniappIdentityRoutes, {
      prefix: "/api/v1/admin/miniapp-identities",
      ...(options.config.wechatMiniappAppId
        ? { appId: options.config.wechatMiniappAppId }
        : {}),
      ...(wechatInvitationArtifacts
        ? { artifactProvider: wechatInvitationArtifacts }
        : {}),
      guards: authGuards,
      invitationRepository: wechatInvitationRepository,
      publicOrigin: options.config.publicOrigin,
      repository: wechatIdentityRepository,
    });
    await app.register(auditLogRoutes, {
      prefix: "/api/v1/admin/audit-events",
      guards: authGuards,
      repository: auditLogRepository,
    });
    await app.register(runtimeErrorRoutes, {
      prefix: "/api/v1/runtime-errors",
      guards: authGuards,
      repository: auditLogRepository,
    });
    await app.register(backupStatusRoutes, {
      prefix: "/api/v1/admin/backup-status",
      backupMaxAgeHours: options.config.backupMaxAgeHours ?? 36,
      controlRoot: options.config.controlRoot ?? ".data/control",
      environment: options.config.poFlowEnvironment ?? "local",
      guards: authGuards,
      ...(options.maintenance
        ? { instanceId: options.maintenance.instanceId }
        : {}),
    });
    await app.register(customerRoutes, {
      prefix: "/api/v1/customers",
      guards: authGuards,
      repository: new CustomerRepository(options.databaseConnection.db),
    });
    await app.register(customerMasterDataRoutes, {
      prefix: "/api/v1",
      guards: authGuards,
      repository: new CustomerMasterDataRepository(
        options.databaseConnection.db,
      ),
    });
    await app.register(overviewRoutes, {
      prefix: "/api/v1/overview",
      guards: authGuards,
      repository: new OverviewRepository(options.databaseConnection.db),
    });
    await app.register(purchaseOrderRoutes, {
      prefix: "/api/v1/purchase-orders",
      deletionRepository: new TestPurchaseOrderDeletionRepository(
        options.databaseConnection.db,
      ),
      guards: authGuards,
      insightsRepository: new PurchaseOrderInsightsRepository(
        options.databaseConnection.db,
      ),
      paginationRepository: new PurchaseOrderListPaginationRepository(
        options.databaseConnection.db,
      ),
      repository: new PurchaseOrderRepository(options.databaseConnection.db),
      storage: options.fileStorage,
      styleImageMutationLock,
    });
    await app.register(progressRoutes, {
      prefix: "/api/v1",
      auditLogRepository,
      guards: authGuards,
      identityRepository,
      progressRepository: new ProgressRepository(options.databaseConnection.db),
      corrections: new ProgressCorrectionRepository(
        options.databaseConnection.db,
      ),
      taskPaginationRepository: workflowTaskPaginationRepository,
      workflowRepository: new WorkflowRepository(options.databaseConnection.db),
    });
    await app.register(documentDataRoutes, {
      prefix: "/api/v1",
      guards: authGuards,
      repository: new DocumentDataRepository(options.databaseConnection.db),
    });
    await app.register(translationRoutes, {
      prefix: "/api/v1/translations",
      guards: authGuards,
      repository: new TranslationRepository(options.databaseConnection.db),
    });
    if (options.fileStorage) {
      await app.register(importRoutes, {
        prefix: "/api/v1/imports",
        guards: authGuards,
        importedStyleImages: new ImportedStyleImageRepository(
          options.databaseConnection.db,
        ),
        maxBytes: options.config.uploadMaxBytes,
        paginationRepository: recordListPaginationRepository,
        repository: new ImportRepository(options.databaseConnection.db),
        purchaseOrders: new PurchaseOrderRepository(
          options.databaseConnection.db,
        ),
        storage: options.fileStorage,
        styleImageMutationLock,
        workflows: new WorkflowRepository(options.databaseConnection.db),
      });
      await app.register(styleImageRoutes, {
        prefix: "/api/v1",
        guards: authGuards,
        maxBytes: options.config.uploadMaxBytes,
        repository: new StyleImageRepository(options.databaseConnection.db),
        storage: options.fileStorage,
        styleImageMutationLock,
      });
      await app.register(documentRoutes, {
        prefix: "/api/v1/documents",
        guards: authGuards,
        maxBytes: options.config.uploadMaxBytes,
        paginationRepository: recordListPaginationRepository,
        repository: new DocumentRepository(options.databaseConnection.db),
        storage: options.fileStorage,
        taskPaginationRepository: workflowTaskPaginationRepository,
      });
    }
  }

  if (openApiPreHandlers) {
    app.get(
      "/api/v1/openapi.json",
      { preHandler: openApiPreHandlers, schema: { hide: true } },
      async (_request, reply) => reply.send(app.swagger()),
    );
  }

  return app;
}
