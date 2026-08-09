import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";

import type { Database } from "./client.js";

export const DEFAULT_MIGRATIONS_FOLDER = fileURLToPath(
  new URL("../drizzle", import.meta.url),
);

interface MigrationJournal {
  dialect: string;
  entries: Array<{
    idx: number;
    tag: string;
    when: number;
  }>;
  version: string;
}

export interface ExpectedMigration {
  createdAt: number;
  index: number;
  sqlSha256: string;
  tag: string;
}

export interface AppliedMigration {
  createdAt: number;
  hash: string;
  id: number;
}

export interface MigrationInspection {
  applied: readonly AppliedMigration[];
  currentTag: string | null;
  expected: readonly ExpectedMigration[];
  status: "behind" | "current" | "empty" | "unknown";
}

export interface MigrationVerification extends MigrationInspection {
  maximumSupportedTag: string;
  minimumSupportedTag: string;
}

export class MigrationStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MigrationStateError";
  }
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export async function readExpectedMigrations(
  migrationsFolder = DEFAULT_MIGRATIONS_FOLDER,
): Promise<readonly ExpectedMigration[]> {
  const journal = JSON.parse(
    await readFile(`${migrationsFolder}/meta/_journal.json`, "utf8"),
  ) as MigrationJournal;
  if (
    journal.version !== "7" ||
    journal.dialect !== "postgresql" ||
    !Array.isArray(journal.entries)
  ) {
    throw new MigrationStateError("Migration journal is unsupported.");
  }
  const migrations: ExpectedMigration[] = [];
  for (let index = 0; index < journal.entries.length; index += 1) {
    const entry = journal.entries[index];
    if (
      !entry ||
      entry.idx !== index ||
      !/^\d{4}_[a-z0-9_]+$/.test(entry.tag) ||
      !Number.isSafeInteger(entry.when)
    ) {
      throw new MigrationStateError("Migration journal chain is invalid.");
    }
    const migrationSql = await readFile(
      `${migrationsFolder}/${entry.tag}.sql`,
      "utf8",
    );
    migrations.push({
      createdAt: entry.when,
      index,
      sqlSha256: sha256(migrationSql),
      tag: entry.tag,
    });
  }
  if (migrations.length === 0) {
    throw new MigrationStateError("Migration journal is empty.");
  }
  return migrations;
}

async function readAppliedMigrations(
  database: Database,
): Promise<readonly AppliedMigration[]> {
  const [table] = await database.execute<{ exists: boolean }>(sql`
    select to_regclass('drizzle.__drizzle_migrations') is not null as exists
  `);
  if (!table?.exists) return [];
  const rows = await database.execute<{
    createdAt: string | number;
    hash: string;
    id: number;
  }>(sql`
    select id, hash, created_at as "createdAt"
    from drizzle.__drizzle_migrations
    order by created_at, id
  `);
  return rows.map((row) => ({
    createdAt: Number(row.createdAt),
    hash: row.hash,
    id: row.id,
  }));
}

export async function inspectMigrationState(
  database: Database,
  migrationsFolder = DEFAULT_MIGRATIONS_FOLDER,
): Promise<MigrationInspection> {
  const [expected, applied] = await Promise.all([
    readExpectedMigrations(migrationsFolder),
    readAppliedMigrations(database),
  ]);
  if (applied.length === 0) {
    return { applied, currentTag: null, expected, status: "empty" };
  }
  if (applied.length > expected.length) {
    return { applied, currentTag: null, expected, status: "unknown" };
  }
  for (let index = 0; index < applied.length; index += 1) {
    const actual = applied[index];
    const planned = expected[index];
    if (
      !actual ||
      !planned ||
      actual.hash !== planned.sqlSha256 ||
      actual.createdAt !== planned.createdAt
    ) {
      return { applied, currentTag: null, expected, status: "unknown" };
    }
  }
  const currentTag = expected[applied.length - 1]?.tag ?? null;
  return {
    applied,
    currentTag,
    expected,
    status: applied.length === expected.length ? "current" : "behind",
  };
}

export async function verifyMigrationState(
  database: Database,
  options: {
    maximumSupportedTag?: string;
    migrationsFolder?: string;
    minimumSupportedTag?: string;
    requireCurrent?: boolean;
  } = {},
): Promise<MigrationVerification> {
  const inspection = await inspectMigrationState(
    database,
    options.migrationsFolder,
  );
  if (inspection.status === "empty") {
    throw new MigrationStateError("Database schema is not initialized.");
  }
  if (inspection.status === "unknown") {
    throw new MigrationStateError(
      "Database migration history is unknown or has been altered.",
    );
  }
  const head = inspection.expected.at(-1);
  if (!head || !inspection.currentTag) {
    throw new MigrationStateError("Database migration head is unavailable.");
  }
  const minimumSupportedTag = options.minimumSupportedTag ?? head.tag;
  const maximumSupportedTag = options.maximumSupportedTag ?? head.tag;
  const minimumIndex = inspection.expected.findIndex(
    ({ tag }) => tag === minimumSupportedTag,
  );
  const maximumIndex = inspection.expected.findIndex(
    ({ tag }) => tag === maximumSupportedTag,
  );
  const currentIndex = inspection.expected.findIndex(
    ({ tag }) => tag === inspection.currentTag,
  );
  if ((options.requireCurrent ?? true) && inspection.status !== "current") {
    throw new MigrationStateError(
      "Database schema is behind; run the explicit migration command.",
    );
  }
  if (
    minimumIndex < 0 ||
    maximumIndex < minimumIndex ||
    currentIndex < minimumIndex ||
    currentIndex > maximumIndex
  ) {
    throw new MigrationStateError(
      "Database schema is outside this release's supported range.",
    );
  }
  return {
    ...inspection,
    maximumSupportedTag,
    minimumSupportedTag,
  };
}

export async function applyMigrations(
  database: Database,
  migrationsFolder = DEFAULT_MIGRATIONS_FOLDER,
): Promise<void> {
  await migrate(database, { migrationsFolder });
}

/** @deprecated Use applyMigrations from explicit initialization or migration commands. */
export const migrateDatabase = applyMigrations;
