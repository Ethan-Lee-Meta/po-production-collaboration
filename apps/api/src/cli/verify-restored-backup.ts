import { lstat, readdir } from "node:fs/promises";
import path from "node:path";

import {
  createDatabase,
  createPostgresConnectionString,
  OperationsRepository,
  verifyMigrationState,
} from "@po-flow/database";
import {
  RUNTIME_TABLES_EXCLUDED_FROM_BACKUP,
  readBackupManifest,
  readEnvironmentIdentity,
} from "@po-flow/operations";

function argument(name: string): string {
  const index = process.argv.indexOf(name);
  const value = index >= 0 ? process.argv[index + 1] : undefined;
  if (!value) throw new Error(`Missing ${name}.`);
  return value;
}

function schemaMode(): "backup" | "upgraded" {
  const index = process.argv.indexOf("--schema-mode");
  if (index < 0) return "upgraded";
  const value = process.argv[index + 1];
  if (value !== "backup" && value !== "upgraded") {
    throw new Error("--schema-mode must be backup or upgraded.");
  }
  return value;
}

async function countFiles(root: string): Promise<number> {
  let count = 0;
  const visit = async (directory: string): Promise<void> => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const child = path.join(directory, entry.name);
      if (entry.isDirectory()) await visit(child);
      else if (entry.isFile()) count += 1;
      else throw new Error("Restored storage contains an unsafe entry.");
    }
  };
  await visit(root);
  return count;
}

function storagePath(root: string, key: string): string {
  const resolved = path.resolve(root, key);
  const relative = path.relative(path.resolve(root), resolved);
  if (
    key.includes("\0") ||
    key.includes("\\") ||
    relative === "" ||
    relative === ".." ||
    relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative)
  ) {
    throw new Error("Restored database contains an unsafe storage key.");
  }
  return resolved;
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
const manifest = await readBackupManifest(argument("--manifest"));
const storageRoot = path.resolve(argument("--storage-root"));
const mode = schemaMode();
const connection = createDatabase(databaseUrl(), 1);

try {
  const migration =
    mode === "backup"
      ? await verifyMigrationState(connection.db, {
          maximumSupportedTag: manifest.schemaHead,
          minimumSupportedTag: manifest.schemaHead,
          requireCurrent: false,
        })
      : await verifyMigrationState(connection.db);
  if (mode === "backup" && migration.currentTag !== manifest.schemaHead) {
    throw new Error("Restored schema does not match the backup manifest.");
  }
  if (
    mode === "upgraded" &&
    !migration.expected.some(({ tag }) => tag === manifest.schemaHead)
  ) {
    throw new Error("Backup schema is not in the target migration chain.");
  }
  const identity = await readEnvironmentIdentity(storageRoot);
  if (
    identity.environment !== manifest.environment ||
    identity.instanceId !== manifest.instanceId
  ) {
    throw new Error(
      "Restored environment identity does not match the manifest.",
    );
  }
  const repository = new OperationsRepository(connection.db);
  await repository.verifyEnvironmentIdentity({
    environment: manifest.environment,
    instanceId: manifest.instanceId,
  });
  const [summary, keys, archivedFileCount] = await Promise.all([
    repository.summarizeDurableData(),
    repository.listReferencedStorageKeys(),
    countFiles(storageRoot),
  ]);
  const excluded = new Set<string>(RUNTIME_TABLES_EXCLUDED_FROM_BACKUP);
  const restoredTableCounts = Object.fromEntries(
    Object.entries(summary.tableCounts).filter(
      ([tableName]) => !excluded.has(tableName),
    ),
  );
  const manifestTableCounts = manifest.durableData.tableCounts;
  const sourceTablesMatch = Object.entries(manifestTableCounts).every(
    ([tableName, count]) => restoredTableCounts[tableName] === count,
  );
  const additionalTablesAreEmpty = Object.entries(restoredTableCounts).every(
    ([tableName, count]) => tableName in manifestTableCounts || count === 0,
  );
  const tableCountsMatch =
    mode === "backup"
      ? JSON.stringify(restoredTableCounts) ===
        JSON.stringify(manifestTableCounts)
      : sourceTablesMatch && additionalTablesAreEmpty;
  const publicTableCountMatches =
    mode === "backup"
      ? summary.publicTableCount === manifest.durableData.publicTableCount
      : summary.publicTableCount >= manifest.durableData.publicTableCount;
  if (
    !tableCountsMatch ||
    summary.auditEventCount !== manifest.durableData.auditEventCount ||
    summary.userCount !== manifest.durableData.userCount ||
    !publicTableCountMatches ||
    JSON.stringify(keys) !== JSON.stringify(manifest.referencedStorageKeys) ||
    archivedFileCount !== manifest.archivedFileCount
  ) {
    throw new Error(
      "Restored durable data does not match the backup manifest.",
    );
  }
  for (const key of keys) {
    const entry = await lstat(storagePath(storageRoot, key)).catch(() => null);
    if (!entry?.isFile()) {
      throw new Error("Restored storage is missing a referenced file.");
    }
  }
  process.stdout.write(
    `${JSON.stringify({ backupId: manifest.backupId, referencedFileCount: keys.length, schemaMode: mode, status: "verified" })}\n`,
  );
} finally {
  await connection.close();
}
