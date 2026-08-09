import { createDatabase } from "@po-flow/database";

import { loadConfig } from "../config.js";
import {
  initializeEnvironment,
  parseEnvironmentCommandArguments,
} from "./environment-command.js";

const config = loadConfig(process.env);
const arguments_ = parseEnvironmentCommandArguments(
  process.argv.slice(2),
  "--confirm-empty",
);
const connection = createDatabase(config.databaseUrl, 1);

try {
  const result = await initializeEnvironment({
    ...arguments_,
    database: connection.db,
    environment: config.poFlowEnvironment,
    storageRoot: config.storageRoot,
  });
  process.stdout.write(`${JSON.stringify(result)}\n`);
} finally {
  await connection.close();
}
