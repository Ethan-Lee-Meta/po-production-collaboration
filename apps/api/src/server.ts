import { mkdir } from "node:fs/promises";

import { createDatabase } from "@po-flow/database";
import {
  ClamAvFileScanner,
  StructureOnlyFileScanner,
} from "@po-flow/file-security";
import { LocalFileStorage } from "@po-flow/file-storage";

import { buildApp } from "./app.js";
import { prepareApplicationDatabase } from "./bootstrap.js";
import { loadConfig } from "./config.js";
import { createStorageReadinessCheck } from "./readiness.js";

const config = loadConfig(process.env);
if (config.nodeEnv !== "production") {
  await mkdir(config.storageRoot, { recursive: true, mode: 0o750 });
}
const databaseConnection = createDatabase(config.databaseUrl);
await prepareApplicationDatabase(databaseConnection.db, {
  environment: config.poFlowEnvironment,
  storageRoot: config.storageRoot,
});
const scanner =
  config.fileScanMode === "clamav"
    ? new ClamAvFileScanner({
        host: config.clamavHost ?? "clamav",
        port: config.clamavPort ?? 3310,
        timeoutMilliseconds: config.clamavTimeoutMilliseconds ?? 30_000,
      })
    : new StructureOnlyFileScanner();
const fileStorage = new LocalFileStorage(config.storageRoot, { scanner });
await fileStorage.initialize();

const app = await buildApp({
  config,
  databaseConnection,
  fileStorage,
  readinessChecks: [createStorageReadinessCheck(config.storageRoot)],
});

const shutdown = async (signal: NodeJS.Signals): Promise<void> => {
  app.log.info({ signal }, "Shutting down API");
  await app.close();
  process.exitCode = 0;
};

process.once("SIGINT", () => void shutdown("SIGINT"));
process.once("SIGTERM", () => void shutdown("SIGTERM"));

await app.listen({ host: config.host, port: config.port });
