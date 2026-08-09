import { createDatabase } from "@po-flow/database";

import { loadConfig } from "../config.js";
import { verifyEnvironment } from "./environment-command.js";

if (process.argv.length !== 2) {
  throw new Error("Environment verification does not accept arguments.");
}
const config = loadConfig(process.env);
const connection = createDatabase(config.databaseUrl, 1);

try {
  const result = await verifyEnvironment({
    database: connection.db,
    environment: config.poFlowEnvironment,
    storageRoot: config.storageRoot,
  });
  process.stdout.write(`${JSON.stringify(result)}\n`);
} finally {
  await connection.close();
}
