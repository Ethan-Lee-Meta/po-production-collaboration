import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { access, lstat, mkdir, readdir, unlink } from "node:fs/promises";
import path from "node:path";

import {
  applyMigrations,
  type Database,
  OperationsRepository,
  verifyMigrationState,
} from "@po-flow/database";
import {
  ENVIRONMENT_IDENTITY_FILE,
  readEnvironmentIdentity,
  writeEnvironmentIdentity,
} from "@po-flow/operations";
import { sql } from "drizzle-orm";

export interface EnvironmentCommandInput {
  database: Database;
  environment: string;
  operator: string;
  reason: string;
  storageRoot: string;
}

export interface EnvironmentCommandResult {
  environment: string;
  instanceId: string;
  schema: string;
  status: "adopted" | "initialized" | "verified";
}

function validateCommandInput(input: EnvironmentCommandInput): void {
  if (!/^[a-z][a-z0-9-]{0,63}$/.test(input.environment)) {
    throw new Error("Environment name is invalid.");
  }
  if (input.operator.trim().length < 3 || input.operator.trim().length > 120) {
    throw new Error("Operator must be between 3 and 120 characters.");
  }
  if (input.reason.trim().length < 12 || input.reason.trim().length > 500) {
    throw new Error("Reason must be between 12 and 500 characters.");
  }
}

async function assertDatabaseTargetEmpty(database: Database): Promise<void> {
  const [row] = await database.execute<{ count: number }>(sql`
    select count(*)::int as count
    from information_schema.tables
    where table_schema not in ('information_schema', 'pg_catalog')
      and table_type = 'BASE TABLE'
  `);
  if ((row?.count ?? 0) !== 0) {
    throw new Error(
      "Initialization requires a completely empty database target.",
    );
  }
}

async function assertStorageTargetEmpty(storageRoot: string): Promise<void> {
  const resolvedRoot = path.resolve(storageRoot);
  await mkdir(resolvedRoot, { mode: 0o750, recursive: true });
  const root = await lstat(resolvedRoot);
  if (!root.isDirectory() || root.isSymbolicLink()) {
    throw new Error("Storage target must be a real directory.");
  }
  const entries = await readdir(resolvedRoot);
  if (entries.length !== 0) {
    throw new Error(
      "Initialization requires a completely empty storage target.",
    );
  }
}

function resolveStorageKey(storageRoot: string, storageKey: string): string {
  if (
    storageKey.includes("\0") ||
    storageKey.includes("\\") ||
    path.isAbsolute(storageKey)
  ) {
    throw new Error("Database contains an unsafe storage reference.");
  }
  const root = path.resolve(storageRoot);
  const resolved = path.resolve(root, storageKey);
  const relative = path.relative(root, resolved);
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

async function verifyReferencedStorage(
  repository: OperationsRepository,
  storageRoot: string,
): Promise<void> {
  await access(storageRoot, constants.R_OK | constants.W_OK);
  const root = await lstat(storageRoot);
  if (!root.isDirectory() || root.isSymbolicLink()) {
    throw new Error("Storage target must be a real directory.");
  }
  for (const storageKey of await repository.listReferencedStorageKeys()) {
    const file = await lstat(resolveStorageKey(storageRoot, storageKey)).catch(
      () => null,
    );
    if (!file?.isFile()) {
      throw new Error("A database-referenced storage file is missing.");
    }
  }
}

async function removeIdentityWrittenByThisAttempt(
  storageRoot: string,
  instanceId: string,
): Promise<void> {
  const identity = await readEnvironmentIdentity(storageRoot).catch(() => null);
  if (identity?.instanceId !== instanceId) return;
  await unlink(path.join(path.resolve(storageRoot), ENVIRONMENT_IDENTITY_FILE));
}

async function createPairedIdentity(
  input: EnvironmentCommandInput,
  adopted: boolean,
): Promise<{ createdAt: string; instanceId: string }> {
  const createdAt = new Date();
  const createdAtText = createdAt.toISOString();
  const instanceId = randomUUID();
  let storageIdentityWritten = false;
  try {
    await input.database.transaction(async (transaction) => {
      const repository = new OperationsRepository(transaction);
      await repository.createEnvironmentIdentity({
        adopted,
        createdAt,
        environment: input.environment,
        instanceId,
      });
      await writeEnvironmentIdentity(input.storageRoot, {
        createdAt: createdAtText,
        environment: input.environment,
        instanceId,
        version: 1,
      });
      storageIdentityWritten = true;
      await repository.recordEnvironmentIdentityEvent({
        action: adopted
          ? "system.environment_adopted"
          : "system.environment_initialized",
        environment: input.environment,
        instanceId,
        operator: input.operator.trim(),
        reason: input.reason.trim(),
      });
    });
    return { createdAt: createdAtText, instanceId };
  } catch (error) {
    if (storageIdentityWritten) {
      await removeIdentityWrittenByThisAttempt(
        input.storageRoot,
        instanceId,
      ).catch(() => undefined);
    }
    throw error;
  }
}

export async function initializeEnvironment(
  input: EnvironmentCommandInput,
): Promise<EnvironmentCommandResult> {
  validateCommandInput(input);
  await assertDatabaseTargetEmpty(input.database);
  await assertStorageTargetEmpty(input.storageRoot);
  await applyMigrations(input.database);
  const { instanceId } = await createPairedIdentity(input, false);
  const migration = await verifyMigrationState(input.database);
  return {
    environment: input.environment,
    instanceId,
    schema: migration.currentTag as string,
    status: "initialized",
  };
}

export async function adoptEnvironment(
  input: EnvironmentCommandInput,
): Promise<EnvironmentCommandResult> {
  validateCommandInput(input);
  const migration = await verifyMigrationState(input.database);
  const repository = new OperationsRepository(input.database);
  if (await repository.getEnvironmentIdentity()) {
    throw new Error("Database environment identity already exists.");
  }
  const storageIdentityPath = path.join(
    path.resolve(input.storageRoot),
    ENVIRONMENT_IDENTITY_FILE,
  );
  const existingStorageIdentity = await lstat(storageIdentityPath).catch(
    (error: unknown) => {
      if (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        error.code === "ENOENT"
      ) {
        return null;
      }
      throw error;
    },
  );
  if (existingStorageIdentity) {
    await readEnvironmentIdentity(input.storageRoot);
    throw new Error("Storage environment identity already exists.");
  }
  await verifyReferencedStorage(repository, input.storageRoot);
  const { instanceId } = await createPairedIdentity(input, true);
  return {
    environment: input.environment,
    instanceId,
    schema: migration.currentTag as string,
    status: "adopted",
  };
}

export async function verifyEnvironment(
  input: Pick<
    EnvironmentCommandInput,
    "database" | "environment" | "storageRoot"
  >,
): Promise<EnvironmentCommandResult> {
  const migration = await verifyMigrationState(input.database);
  const storageIdentity = await readEnvironmentIdentity(input.storageRoot);
  await new OperationsRepository(input.database).verifyEnvironmentIdentity({
    environment: input.environment,
    instanceId: storageIdentity.instanceId,
  });
  return {
    environment: input.environment,
    instanceId: storageIdentity.instanceId,
    schema: migration.currentTag as string,
    status: "verified",
  };
}

export function parseEnvironmentCommandArguments(
  argv: readonly string[],
  confirmationFlag: "--confirm-adopt" | "--confirm-empty",
): { operator: string; reason: string } {
  const values = new Map<string, string>();
  let confirmed = false;
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === confirmationFlag) {
      confirmed = true;
      continue;
    }
    if (argument !== "--operator" && argument !== "--reason") {
      throw new Error(`Unexpected argument: ${argument ?? "(missing)"}`);
    }
    const value = argv[index + 1];
    if (!value || value.startsWith("--")) {
      throw new Error(`${argument} requires a value.`);
    }
    values.set(argument, value);
    index += 1;
  }
  if (!confirmed) throw new Error(`${confirmationFlag} is required.`);
  const operator = values.get("--operator");
  const reason = values.get("--reason");
  if (!operator || !reason) {
    throw new Error("--operator and --reason are required.");
  }
  return { operator, reason };
}
