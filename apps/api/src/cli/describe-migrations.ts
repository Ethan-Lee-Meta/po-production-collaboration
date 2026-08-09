import { createDatabase, inspectMigrationState } from "@po-flow/database";

import { loadConfig } from "../config.js";

const config = loadConfig(process.env);
const connection = createDatabase(config.databaseUrl, 1);
try {
  const inspection = await inspectMigrationState(connection.db);
  if (
    inspection.status === "empty" ||
    inspection.status === "unknown" ||
    inspection.applied.length === 0
  ) {
    throw new Error("Database migration history is unavailable or unknown.");
  }
  const appliedMigrations = inspection.applied.map((applied, index) => {
    const expected = inspection.expected[index];
    if (
      !expected ||
      applied.hash !== expected.sqlSha256 ||
      applied.createdAt !== expected.createdAt
    ) {
      throw new Error("Applied migration differs from the immutable chain.");
    }
    return { sqlSha256: applied.hash, tag: expected.tag };
  });
  process.stdout.write(`${JSON.stringify(appliedMigrations, null, 2)}\n`);
} finally {
  await connection.close();
}
