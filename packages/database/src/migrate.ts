import { createDatabase } from "./client.js";
import { createPostgresConnectionString } from "./connection-string.js";
import { applyMigrations, verifyMigrationState } from "./migration.js";

function connectionString(): string {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const database = process.env.DATABASE_NAME;
  const host = process.env.DATABASE_HOST;
  const password = process.env.DATABASE_PASSWORD;
  const port = Number(process.env.DATABASE_PORT);
  const username = process.env.DATABASE_USER;
  if (!database || !host || !password || !username || !Number.isInteger(port)) {
    throw new Error("Database connection components are required");
  }
  return createPostgresConnectionString({
    database,
    host,
    password,
    port,
    username,
  });
}

const connection = createDatabase(connectionString(), 1);

try {
  await applyMigrations(connection.db);
  const state = await verifyMigrationState(connection.db);
  process.stdout.write(
    `${JSON.stringify({ schema: state.currentTag, status: state.status })}\n`,
  );
} finally {
  await connection.close();
}
