import { createDatabase } from "./client.js";
import { migrateDatabase } from "./migration.js";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error("DATABASE_URL is required");
}

const connection = createDatabase(connectionString, 1);

try {
  await migrateDatabase(connection.db);
} finally {
  await connection.close();
}
