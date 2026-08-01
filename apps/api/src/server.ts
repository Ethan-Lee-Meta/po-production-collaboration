import { mkdir } from "node:fs/promises";

import {
  createDatabase,
  migrateDatabase,
  seedCustomers,
} from "@po-flow/database";
import { LocalFileStorage } from "@po-flow/file-storage";

import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";
import { createStorageReadinessCheck } from "./readiness.js";

const config = loadConfig(process.env);
await mkdir(config.storageRoot, { recursive: true, mode: 0o750 });
const databaseConnection = createDatabase(config.databaseUrl);
const fileStorage = new LocalFileStorage(config.storageRoot);
await fileStorage.initialize();
await migrateDatabase(databaseConnection.db);
await seedCustomers(databaseConnection.db);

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
