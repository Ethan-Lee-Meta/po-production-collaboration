import { createDatabase, OperationsRepository } from "@po-flow/database";

function argument(name: string): string {
  const index = process.argv.indexOf(name);
  const value = index >= 0 ? process.argv[index + 1] : undefined;
  if (!value) throw new Error(`Missing ${name}.`);
  return value;
}

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is required.");
const operator = argument("--operator");
const reason = argument("--reason");
if (operator.trim().length < 3 || operator.length > 120) {
  throw new Error("Operator must be between 3 and 120 characters.");
}
if (reason.trim().length < 12 || reason.length > 500) {
  throw new Error("Reason must be between 12 and 500 characters.");
}
const connection = createDatabase(databaseUrl, 1);
try {
  const result = await new OperationsRepository(
    connection.db,
  ).sanitizeRestoredRuntime({
    operator: operator.trim(),
    reason: reason.trim(),
  });
  process.stdout.write(`${JSON.stringify(result)}\n`);
} finally {
  await connection.close();
}
