import { createDatabase, migrateDatabase } from "@po-flow/database";

const databaseUrl = process.env.E2E_DATABASE_URL?.trim();
if (!databaseUrl || process.env.CONFIRM_E2E_DATABASE_RESET !== "true") {
  throw new Error(
    "E2E_DATABASE_URL and CONFIRM_E2E_DATABASE_RESET=true are required.",
  );
}
const parsed = new URL(databaseUrl);
const databaseName = parsed.pathname.replace(/^\//, "");
if (!/(?:^|[_-])e2e(?:[_-]|$)/i.test(databaseName)) {
  throw new Error("E2E database name must contain an isolated e2e segment.");
}
const connection = createDatabase(databaseUrl, 1);
try {
  await connection.client.unsafe(
    "drop schema if exists drizzle cascade; drop schema if exists public cascade; create schema public",
  );
  await migrateDatabase(connection.db);
  process.stdout.write(`Reset isolated E2E database: ${databaseName}\n`);
} finally {
  await connection.close();
}
