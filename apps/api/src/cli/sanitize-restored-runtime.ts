import {
  createDatabase,
  createPostgresConnectionString,
  OperationsRepository,
} from "@po-flow/database";

function argument(name: string): string {
  const index = process.argv.indexOf(name);
  const value = index >= 0 ? process.argv[index + 1] : undefined;
  if (!value) throw new Error(`Missing ${name}.`);
  return value;
}

function databaseUrl(): string {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const host = process.env.DATABASE_HOST;
  const database = process.env.DATABASE_NAME;
  const password = process.env.DATABASE_PASSWORD;
  const port = Number(process.env.DATABASE_PORT);
  const username = process.env.DATABASE_USER;
  if (!host || !database || !password || !username || !Number.isInteger(port)) {
    throw new Error("Database connection components are required.");
  }
  return createPostgresConnectionString({
    database,
    host,
    password,
    port,
    username,
  });
}
const operator = argument("--operator");
const reason = argument("--reason");
const backupIdIndex = process.argv.indexOf("--backup-id");
const backupId =
  backupIdIndex >= 0 ? process.argv[backupIdIndex + 1] : undefined;
if (operator.trim().length < 3 || operator.length > 120) {
  throw new Error("Operator must be between 3 and 120 characters.");
}
if (reason.trim().length < 12 || reason.length > 500) {
  throw new Error("Reason must be between 12 and 500 characters.");
}
const connection = createDatabase(databaseUrl(), 1);
try {
  const repository = new OperationsRepository(connection.db);
  const result = await repository.sanitizeRestoredRuntime({
    operator: operator.trim(),
    reason: reason.trim(),
  });
  if (backupId) {
    const identity = await repository.getEnvironmentIdentity();
    if (!identity) throw new Error("Restored environment identity is missing.");
    await repository.recordBackupImportEvent({
      backupId,
      environment: identity.environment,
      instanceId: identity.instanceId,
      operator: operator.trim(),
      reason: reason.trim(),
    });
  }
  process.stdout.write(`${JSON.stringify(result)}\n`);
} finally {
  await connection.close();
}
