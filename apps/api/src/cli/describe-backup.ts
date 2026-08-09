import { lstat, readdir } from "node:fs/promises";
import path from "node:path";

import {
  createDatabase,
  inspectMigrationState,
  OperationsRepository,
} from "@po-flow/database";
import {
  backupManifestSchema,
  RUNTIME_TABLES_EXCLUDED_FROM_BACKUP,
  readEnvironmentIdentity,
} from "@po-flow/operations";

import { loadConfig } from "../config.js";

function argument(name: string): string {
  const index = process.argv.indexOf(name);
  const value = index >= 0 ? process.argv[index + 1] : undefined;
  if (!value) throw new Error(`Missing ${name}.`);
  return value;
}

async function countRegularFiles(root: string): Promise<number> {
  let count = 0;
  const visit = async (directory: string): Promise<void> => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const child = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        await visit(child);
      } else if (entry.isFile()) {
        count += 1;
      } else {
        throw new Error("Storage contains an unsupported filesystem entry.");
      }
    }
  };
  const rootEntry = await lstat(root);
  if (!rootEntry.isDirectory() || rootEntry.isSymbolicLink()) {
    throw new Error("Storage root must be a real directory.");
  }
  await visit(root);
  return count;
}

function resolveStorageKey(root: string, storageKey: string): string {
  if (
    storageKey.includes("\0") ||
    storageKey.includes("\\") ||
    path.isAbsolute(storageKey)
  ) {
    throw new Error("Database contains an unsafe storage reference.");
  }
  const resolvedRoot = path.resolve(root);
  const resolved = path.resolve(resolvedRoot, storageKey);
  const relative = path.relative(resolvedRoot, resolved);
  if (
    relative === "" ||
    relative === ".." ||
    relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative)
  ) {
    throw new Error("Database contains an unsafe storage reference.");
  }
  return resolved;
}

const backupId = argument("--backup-id");
const createdAt = argument("--created-at");
const release = argument("--release").toLowerCase();
const config = loadConfig(process.env);
const connection = createDatabase(config.databaseUrl, 1);

try {
  const migration = await inspectMigrationState(connection.db);
  if (
    migration.status === "empty" ||
    migration.status === "unknown" ||
    !migration.currentTag
  ) {
    throw new Error("Database migration history is unavailable or unknown.");
  }
  const identity = await readEnvironmentIdentity(config.storageRoot);
  const repository = new OperationsRepository(connection.db);
  await repository.verifyEnvironmentIdentity({
    environment: config.poFlowEnvironment,
    instanceId: identity.instanceId,
  });
  const [summary, referencedStorageKeys, archivedFileCount] = await Promise.all(
    [
      repository.summarizeDurableData(),
      repository.listReferencedStorageKeys(),
      countRegularFiles(config.storageRoot),
    ],
  );
  for (const storageKey of referencedStorageKeys) {
    const entry = await lstat(
      resolveStorageKey(config.storageRoot, storageKey),
    ).catch(() => null);
    if (!entry?.isFile()) {
      throw new Error("A database-referenced storage file is missing.");
    }
  }
  const excluded = new Set<string>(RUNTIME_TABLES_EXCLUDED_FROM_BACKUP);
  const tableCounts = Object.fromEntries(
    Object.entries(summary.tableCounts).filter(
      ([tableName]) => !excluded.has(tableName),
    ),
  );
  const migrations = migration.expected
    .slice(0, migration.applied.length)
    .map(({ createdAt: migrationCreatedAt, sqlSha256, tag }) => ({
      createdAt: migrationCreatedAt,
      sqlSha256,
      tag,
    }));
  const manifest = backupManifestSchema.parse({
    archivedFileCount,
    backupId,
    createdAt,
    durableData: { ...summary, tableCounts },
    environment: config.poFlowEnvironment,
    excludedTableData: [...RUNTIME_TABLES_EXCLUDED_FROM_BACKUP],
    instanceId: identity.instanceId,
    migrations,
    referencedStorageKeys,
    release,
    schemaHead: migration.currentTag,
    version: 1,
  });
  process.stdout.write(`${JSON.stringify(manifest, null, 2)}\n`);
} finally {
  await connection.close();
}
