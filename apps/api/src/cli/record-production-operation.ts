import { createDatabase, OperationsRepository } from "@po-flow/database";
import { readEnvironmentIdentity } from "@po-flow/operations";

import { loadConfig } from "../config.js";

function argument(name: string): string {
  const index = process.argv.indexOf(name);
  const value = index >= 0 ? process.argv[index + 1] : undefined;
  if (!value) throw new Error(`Missing ${name}.`);
  return value;
}

const operation = argument("--operation");
if (operation !== "deploy" && operation !== "rollback") {
  throw new Error("Operation must be deploy or rollback.");
}
const config = loadConfig(process.env);
const identity = await readEnvironmentIdentity(config.storageRoot);
const connection = createDatabase(config.databaseUrl, 1);
try {
  const repository = new OperationsRepository(connection.db);
  await repository.verifyEnvironmentIdentity({
    environment: config.poFlowEnvironment,
    instanceId: identity.instanceId,
  });
  await repository.recordProductionOperationEvent({
    environment: config.poFlowEnvironment,
    instanceId: identity.instanceId,
    operation,
    operationId: argument("--operation-id"),
    operator: argument("--operator"),
    reason: argument("--reason"),
    release: argument("--release").toLowerCase(),
  });
  process.stdout.write(
    `${JSON.stringify({ operation, status: "recorded" })}\n`,
  );
} finally {
  await connection.close();
}
