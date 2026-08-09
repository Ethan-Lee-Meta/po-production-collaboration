import { createDatabase } from "./client.js";
import { applyMigrations, verifyMigrationState } from "./migration.js";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error("DATABASE_URL is required");
}

const connection = createDatabase(connectionString, 1);

try {
  await applyMigrations(connection.db);
  const state = await verifyMigrationState(connection.db);
  process.stdout.write(
    `${JSON.stringify({ schema: state.currentTag, status: state.status })}\n`,
  );
} finally {
  await connection.close();
}
