import { API_VERSION } from "@po-flow/contracts";
import {
  CustomerMasterDataRepository,
  createDatabase,
  DocumentRepository,
  ImportRepository,
  JobRepository,
  PostgresAdvisoryLock,
  StyleImageRepository,
  TranslationRepository,
} from "@po-flow/database";
import { LocalFileStorage } from "@po-flow/file-storage";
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
  const storage = new LocalFileStorage(config.storageRoot);
  await storage.initialize();
  const imports = new ImportRepository(database.db);
  const customerMasterData = new CustomerMasterDataRepository(database.db);
  const styleImageMutationLock = new PostgresAdvisoryLock(
    database.client,
    "style-image-mutations",
  );
  const documents = new DocumentRepository(database.db);
  const styleImages = new StyleImageRepository(database.db);
  const translations = new TranslationRepository(database.db);
  const now = Date.now();
  const temporaryFilesRemoved = await storage.cleanupTemporaryFiles(
    new Date(now - 60 * 60 * 1_000),
  );
  const orphanedFilesRemoved = await storage.cleanupOrphanedSourceFiles(
    await imports.listStorageKeys(),
    new Date(now - 24 * 60 * 60 * 1_000),
  );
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
  const logger: WorkerLogger = {
    info: (record, message) =>
      process.stdout.write(`${JSON.stringify({ ...record, message })}\n`),
    error: (record, message) =>
      process.stderr.write(`${JSON.stringify({ ...record, message })}\n`),
  };
  const worker = new DurableWorker({
    handlers,
    leaseSeconds: config.leaseSeconds,
    logger,
    pollMilliseconds: config.pollMilliseconds,
    queue: new JobRepository(database.db),
    workerId: config.workerId,
  });
  const abort = new AbortController();
  process.once("SIGINT", () => abort.abort());
  process.once("SIGTERM", () => abort.abort());
  logger.info(
    {
      orphanedFilesRemoved,
      runtime: runtimeLabel(),
      temporaryFilesRemoved,
      workerId: config.workerId,
    },
    "Worker started",
  );
  try {
    await worker.run(abort.signal);
  } finally {
    await database.close();
  }
}
