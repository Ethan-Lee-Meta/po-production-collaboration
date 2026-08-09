import { API_VERSION } from "@po-flow/contracts";
import {
  CustomerMasterDataRepository,
  createDatabase,
  DocumentRepository,
  ImportRepository,
  JobRepository,
  MaintenanceRepository,
  OperationsRepository,
  PostgresAdvisoryLock,
  StyleImageRepository,
  TranslationRepository,
  verifyMigrationState,
} from "@po-flow/database";
import { LocalFileStorage } from "@po-flow/file-storage";
import { readEnvironmentIdentity } from "@po-flow/operations";
import {
  BoohooPurchaseOrderParser,
  JadedLondonPurchaseOrderParser,
  ManualReviewParser,
  NextPurchaseOrderParser,
  ParserRegistry,
  UrbanOutfittersPurchaseOrderParser,
} from "@po-flow/po-parsers";

import { loadWorkerConfig } from "./config.js";
import { GenerateDocumentHandler } from "./handlers/generate-document.js";
import { ImportCustomerCommentsHandler } from "./handlers/import-customer-comments.js";
import { ParseSourceFileHandler } from "./handlers/parse-source-file.js";
import {
  DurableWorker,
  type JobHandler,
  type WorkerLogger,
} from "./queue/worker.js";

export function runtimeLabel(): string {
  return `po-flow-worker:${API_VERSION}`;
}

if (process.env.NODE_ENV !== "test") {
  const config = loadWorkerConfig(process.env);
  const database = createDatabase(config.databaseUrl, 2);
  await verifyMigrationState(database.db);
  const storageIdentity = await readEnvironmentIdentity(config.storageRoot);
  await new OperationsRepository(database.db).verifyEnvironmentIdentity({
    environment: config.poFlowEnvironment,
    instanceId: storageIdentity.instanceId,
  });
  const storage = new LocalFileStorage(config.storageRoot);
  await storage.initialize();
  const imports = new ImportRepository(database.db);
  const maintenance = new MaintenanceRepository(database.db);
  const customerMasterData = new CustomerMasterDataRepository(database.db);
  const styleImageMutationLock = new PostgresAdvisoryLock(
    database.client,
    "style-image-mutations",
  );
  const documents = new DocumentRepository(database.db);
  const styleImages = new StyleImageRepository(database.db);
  const translations = new TranslationRepository(database.db);
  const logger: WorkerLogger = {
    info: (record, message) =>
      process.stdout.write(`${JSON.stringify({ ...record, message })}\n`),
    error: (record, message) =>
      process.stderr.write(`${JSON.stringify({ ...record, message })}\n`),
  };
  const processStartedAt = new Date();
  let currentJob: import("@po-flow/database").ClaimedJob | null = null;
  const heartbeat = () =>
    maintenance.heartbeatWorker({
      currentExecutionToken: currentJob?.executionToken ?? null,
      currentJobId: currentJob?.id ?? null,
      processStartedAt,
      workerId: config.workerId,
    });
  const runMaintenance = async () => {
    const now = Date.now();
    const temporaryFilesRemoved = await storage.cleanupTemporaryFiles(
      new Date(now - 60 * 60 * 1_000),
    );
    const orphanedFilesRemoved = await storage.cleanupOrphanedFiles(
      await maintenance.listKnownStorageKeys(),
      new Date(now - config.orphanFileGraceHours * 60 * 60 * 1_000),
      500,
    );
    const retained = await maintenance.cleanupRetainedState({
      completedJobsBefore: new Date(
        now - config.completedJobRetentionDays * 24 * 60 * 60 * 1_000,
      ),
      expiredSessionsBefore: new Date(now - 30 * 24 * 60 * 60 * 1_000),
      limit: 500,
      now: new Date(now),
    });
    logger.info(
      { orphanedFilesRemoved, ...retained, temporaryFilesRemoved },
      "Worker maintenance completed",
    );
  };
  const parsers = new ParserRegistry(
    [
      new BoohooPurchaseOrderParser(),
      new JadedLondonPurchaseOrderParser(),
      new UrbanOutfittersPurchaseOrderParser(),
      new NextPurchaseOrderParser(),
    ],
    new ManualReviewParser(),
  );
  const handlers = new Map<string, JobHandler>([
    [
      "parse_source_file",
      new ParseSourceFileHandler(
        imports,
        storage,
        parsers,
        translations,
        customerMasterData,
        styleImageMutationLock,
      ),
    ],
    [
      "generate_document",
      new GenerateDocumentHandler(documents, storage, styleImages),
    ],
    [
      "import_customer_comments",
      new ImportCustomerCommentsHandler(documents, storage),
    ],
  ]);
  const worker = new DurableWorker({
    handlers,
    leaseSeconds: config.leaseSeconds,
    logger,
    onJobChange: (job) => {
      currentJob = job;
    },
    pollMilliseconds: config.pollMilliseconds,
    queue: new JobRepository(database.db),
    workerId: config.workerId,
  });
  const abort = new AbortController();
  process.once("SIGINT", () => abort.abort());
  process.once("SIGTERM", () => abort.abort());
  await heartbeat();
  await runMaintenance();
  const heartbeatTimer = setInterval(() => {
    void heartbeat().catch((error: unknown) =>
      logger.error(
        { error: error instanceof Error ? error.message : "unknown" },
        "Worker runtime heartbeat failed",
      ),
    );
  }, config.heartbeatMilliseconds);
  heartbeatTimer.unref();
  const maintenanceTimer = setInterval(
    () => {
      void runMaintenance().catch((error: unknown) =>
        logger.error(
          { error: error instanceof Error ? error.message : "unknown" },
          "Worker maintenance failed",
        ),
      );
    },
    config.maintenanceIntervalMinutes * 60 * 1_000,
  );
  maintenanceTimer.unref();
  logger.info(
    { runtime: runtimeLabel(), workerId: config.workerId },
    "Worker started",
  );
  try {
    await worker.run(abort.signal);
  } finally {
    clearInterval(heartbeatTimer);
    clearInterval(maintenanceTimer);
    await database.close();
  }
}
