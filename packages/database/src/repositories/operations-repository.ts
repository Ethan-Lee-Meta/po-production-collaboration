import { createHash } from "node:crypto";

import { and, eq, inArray, sql } from "drizzle-orm";

import type { Database } from "../client.js";
import { auditEvents } from "../schema/audit.js";
import {
  commentImportBatches,
  generatedFiles,
  generationBatches,
} from "../schema/documents.js";
import { loginThrottleBuckets, sessions, users } from "../schema/identity.js";
import { idempotencyRecords, jobs, workerHeartbeats } from "../schema/jobs.js";
import {
  environmentInstances,
  referenceFieldOwnership,
} from "../schema/operations.js";
import { sourceFiles } from "../schema/purchase-orders.js";
import { styleImages } from "../schema/style-images.js";

const ENVIRONMENT_KEY = "primary";
const SAFE_TABLE_NAME = /^[a-z][a-z0-9_]*$/;

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  }
  if (value && typeof value === "object") {
    return `{${Object.entries(value)
      .filter(([, child]) => child !== undefined)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, child]) => `${JSON.stringify(key)}:${canonicalJson(child)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

export function referenceValueHash(value: unknown): string {
  return createHash("sha256").update(canonicalJson(value)).digest("hex");
}

export type ReferenceFieldOwner = "administrator" | "seed";

export interface EnvironmentInstanceRecord {
  adoptedAt: Date | null;
  createdAt: Date;
  environment: string;
  instanceId: string;
  updatedAt: Date;
}

export interface DurableDataSummary {
  auditEventCount: number;
  publicTableCount: number;
  referencedFileCount: number;
  tableCounts: Readonly<Record<string, number>>;
  userCount: number;
}

export interface RestoredRuntimeSanitization {
  commentImportsFailed: number;
  generationBatchesFailed: number;
  idempotencyRecordsRemoved: number;
  jobsRemoved: number;
  loginThrottleBucketsRemoved: number;
  sessionsRemoved: number;
  sourceFilesMovedToReview: number;
  workerHeartbeatsRemoved: number;
}

export class EnvironmentIdentityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EnvironmentIdentityError";
  }
}

function assertIdentityInput(input: {
  environment: string;
  instanceId: string;
}): void {
  if (!/^[a-z][a-z0-9-]{0,63}$/.test(input.environment)) {
    throw new EnvironmentIdentityError("Environment name is invalid.");
  }
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      input.instanceId,
    )
  ) {
    throw new EnvironmentIdentityError("Environment instance ID is invalid.");
  }
}

function postgresErrorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  if ("code" in error && typeof error.code === "string") return error.code;
  return "cause" in error ? postgresErrorCode(error.cause) : undefined;
}

function assertReferenceOwnershipInput(input: {
  fieldName: string;
  recordKey: string;
  recordType: string;
  seedValueHash?: string | null;
}): void {
  if (input.recordType.length < 1 || input.recordType.length > 80) {
    throw new RangeError(
      "Reference record type must be between 1 and 80 characters.",
    );
  }
  if (input.recordKey.length < 1 || input.recordKey.length > 160) {
    throw new RangeError(
      "Reference record key must be between 1 and 160 characters.",
    );
  }
  if (input.fieldName.length < 1 || input.fieldName.length > 100) {
    throw new RangeError(
      "Reference field name must be between 1 and 100 characters.",
    );
  }
  if (
    input.seedValueHash !== undefined &&
    input.seedValueHash !== null &&
    !/^[0-9a-f]{64}$/.test(input.seedValueHash)
  ) {
    throw new RangeError(
      "Reference seed value hash must be a lowercase SHA-256 digest.",
    );
  }
}

export class OperationsRepository {
  constructor(private readonly database: Database) {}

  async getEnvironmentIdentity(): Promise<EnvironmentInstanceRecord | null> {
    const [record] = await this.database
      .select({
        adoptedAt: environmentInstances.adoptedAt,
        createdAt: environmentInstances.createdAt,
        environment: environmentInstances.environment,
        instanceId: environmentInstances.instanceId,
        updatedAt: environmentInstances.updatedAt,
      })
      .from(environmentInstances)
      .where(eq(environmentInstances.key, ENVIRONMENT_KEY))
      .limit(1);
    return record ?? null;
  }

  async createEnvironmentIdentity(input: {
    adopted: boolean;
    createdAt?: Date;
    environment: string;
    instanceId: string;
  }): Promise<EnvironmentInstanceRecord> {
    assertIdentityInput(input);
    const createdAt = input.createdAt ?? new Date();
    try {
      const [record] = await this.database
        .insert(environmentInstances)
        .values({
          adoptedAt: input.adopted ? createdAt : null,
          createdAt,
          environment: input.environment,
          instanceId: input.instanceId,
          key: ENVIRONMENT_KEY,
          updatedAt: createdAt,
        })
        .returning({
          adoptedAt: environmentInstances.adoptedAt,
          createdAt: environmentInstances.createdAt,
          environment: environmentInstances.environment,
          instanceId: environmentInstances.instanceId,
          updatedAt: environmentInstances.updatedAt,
        });
      if (!record) {
        throw new EnvironmentIdentityError(
          "Environment identity was not created.",
        );
      }
      return record;
    } catch (error) {
      if (error instanceof EnvironmentIdentityError) throw error;
      if (["23505", "23514"].includes(postgresErrorCode(error) ?? "")) {
        throw new EnvironmentIdentityError(
          "Environment identity already exists or conflicts with stored data.",
        );
      }
      throw error;
    }
  }

  async verifyEnvironmentIdentity(input: {
    environment: string;
    instanceId: string;
  }): Promise<EnvironmentInstanceRecord> {
    assertIdentityInput(input);
    const stored = await this.getEnvironmentIdentity();
    if (!stored) {
      throw new EnvironmentIdentityError("Environment identity is missing.");
    }
    if (
      stored.environment !== input.environment ||
      stored.instanceId !== input.instanceId
    ) {
      throw new EnvironmentIdentityError(
        "Environment identity does not match.",
      );
    }
    return stored;
  }

  async setReferenceFieldOwnership(input: {
    fieldName: string;
    owner: ReferenceFieldOwner;
    recordKey: string;
    recordType: string;
    seedValueHash?: string | null;
    updatedAt?: Date;
    updatedBy?: string | null;
  }): Promise<void> {
    assertReferenceOwnershipInput(input);
    const updatedAt = input.updatedAt ?? new Date();
    await this.database
      .insert(referenceFieldOwnership)
      .values({
        fieldName: input.fieldName,
        owner: input.owner,
        recordKey: input.recordKey,
        recordType: input.recordType,
        seedValueHash: input.seedValueHash ?? null,
        updatedAt,
        updatedBy: input.updatedBy ?? null,
      })
      .onConflictDoUpdate({
        target: [
          referenceFieldOwnership.recordType,
          referenceFieldOwnership.recordKey,
          referenceFieldOwnership.fieldName,
        ],
        set: {
          owner: input.owner,
          seedValueHash: input.seedValueHash ?? null,
          updatedAt,
          updatedBy: input.updatedBy ?? null,
        },
      });
  }

  async listReferenceFieldOwnership(input: {
    recordKey: string;
    recordType: string;
  }): Promise<
    ReadonlyArray<{
      fieldName: string;
      owner: ReferenceFieldOwner;
      seedValueHash: string | null;
      updatedAt: Date;
      updatedBy: string | null;
    }>
  > {
    const records = await this.database
      .select({
        fieldName: referenceFieldOwnership.fieldName,
        owner: referenceFieldOwnership.owner,
        seedValueHash: referenceFieldOwnership.seedValueHash,
        updatedAt: referenceFieldOwnership.updatedAt,
        updatedBy: referenceFieldOwnership.updatedBy,
      })
      .from(referenceFieldOwnership)
      .where(
        and(
          eq(referenceFieldOwnership.recordType, input.recordType),
          eq(referenceFieldOwnership.recordKey, input.recordKey),
        ),
      )
      .orderBy(referenceFieldOwnership.fieldName);
    return records.map((record) => ({
      ...record,
      owner: record.owner as ReferenceFieldOwner,
    }));
  }

  async listReferenceFieldOwnershipByType(recordType: string): Promise<
    ReadonlyArray<{
      fieldName: string;
      owner: ReferenceFieldOwner;
      recordKey: string;
      seedValueHash: string | null;
      updatedAt: Date;
      updatedBy: string | null;
    }>
  > {
    if (recordType.length < 1 || recordType.length > 80) {
      throw new RangeError(
        "Reference record type must be between 1 and 80 characters.",
      );
    }
    const records = await this.database
      .select({
        fieldName: referenceFieldOwnership.fieldName,
        owner: referenceFieldOwnership.owner,
        recordKey: referenceFieldOwnership.recordKey,
        seedValueHash: referenceFieldOwnership.seedValueHash,
        updatedAt: referenceFieldOwnership.updatedAt,
        updatedBy: referenceFieldOwnership.updatedBy,
      })
      .from(referenceFieldOwnership)
      .where(eq(referenceFieldOwnership.recordType, recordType))
      .orderBy(
        referenceFieldOwnership.recordKey,
        referenceFieldOwnership.fieldName,
      );
    return records.map((record) => ({
      ...record,
      owner: record.owner as ReferenceFieldOwner,
    }));
  }

  async summarizeDurableData(): Promise<DurableDataSummary> {
    const tableRows = await this.database.execute<{ tableName: string }>(sql`
      select table_name as "tableName"
      from information_schema.tables
      where table_schema = 'public' and table_type = 'BASE TABLE'
      order by table_name
    `);
    if (tableRows.length > 256) {
      throw new Error("Unexpected number of public database tables.");
    }
    const tableCounts: Record<string, number> = {};
    for (const { tableName } of tableRows) {
      if (!SAFE_TABLE_NAME.test(tableName)) {
        throw new Error("Unsafe public database table name.");
      }
      const [count] = await this.database.execute<{ count: number }>(
        sql`select count(*)::int as count from ${sql.identifier(tableName)}`,
      );
      tableCounts[tableName] = count?.count ?? 0;
    }

    const [[auditCount], [userCount], [fileCount]] = await Promise.all([
      this.database
        .select({ count: sql<number>`count(*)::int` })
        .from(auditEvents),
      this.database.select({ count: sql<number>`count(*)::int` }).from(users),
      this.database.execute<{ count: number }>(sql`
        select count(*)::int as count
        from (
          select ${sourceFiles.storageKey} as storage_key from ${sourceFiles}
          union
          select ${generatedFiles.storageKey} as storage_key from ${generatedFiles}
          union
          select ${commentImportBatches.storageKey} as storage_key from ${commentImportBatches}
          union
          select ${styleImages.storageKey} as storage_key from ${styleImages}
        ) referenced_files
      `),
    ]);

    return {
      auditEventCount: auditCount?.count ?? 0,
      publicTableCount: tableRows.length,
      referencedFileCount: fileCount?.count ?? 0,
      tableCounts,
      userCount: userCount?.count ?? 0,
    };
  }

  async listReferencedStorageKeys(): Promise<readonly string[]> {
    const rows = await this.database.execute<{ storageKey: string }>(sql`
      select storage_key as "storageKey"
      from (
        select ${sourceFiles.storageKey} as storage_key from ${sourceFiles}
        union
        select ${generatedFiles.storageKey} as storage_key from ${generatedFiles}
        union
        select ${commentImportBatches.storageKey} as storage_key from ${commentImportBatches}
        union
        select ${styleImages.storageKey} as storage_key from ${styleImages}
      ) referenced_files
      order by storage_key
    `);
    return rows.map(({ storageKey }) => storageKey);
  }

  async recordEnvironmentIdentityEvent(input: {
    action: "system.environment_adopted" | "system.environment_initialized";
    environment: string;
    instanceId: string;
    operator: string;
    reason: string;
  }): Promise<void> {
    assertIdentityInput(input);
    if (input.operator.length < 3 || input.operator.length > 120) {
      throw new RangeError(
        "Environment operator must be between 3 and 120 characters.",
      );
    }
    if (input.reason.length < 12 || input.reason.length > 500) {
      throw new RangeError(
        "Environment reason must be between 12 and 500 characters.",
      );
    }
    await this.database.insert(auditEvents).values({
      action: input.action,
      entityId: input.instanceId,
      entityType: "environment_instance",
      newValue: {
        environment: input.environment,
        operator: input.operator,
      },
      reason: input.reason,
      sourceClient: "ops",
    });
  }

  async recordBackupImportEvent(input: {
    backupId: string;
    environment: string;
    instanceId: string;
    operator: string;
    reason: string;
  }): Promise<void> {
    assertIdentityInput(input);
    if (!/^[0-9]{8}T[0-9]{6}Z-[0-9a-f]{8}$/.test(input.backupId)) {
      throw new RangeError("Backup import identifier is invalid.");
    }
    if (input.operator.trim().length < 3 || input.operator.length > 120) {
      throw new RangeError(
        "Backup import operator must be between 3 and 120 characters.",
      );
    }
    if (input.reason.trim().length < 12 || input.reason.length > 500) {
      throw new RangeError(
        "Backup import reason must be between 12 and 500 characters.",
      );
    }
    await this.database.insert(auditEvents).values({
      action: "system.backup_imported",
      entityId: input.instanceId,
      entityType: "system_operation",
      newValue: {
        backupId: input.backupId,
        environment: input.environment,
        operator: input.operator.trim(),
      },
      reason: input.reason.trim(),
      sourceClient: "ops",
    });
  }

  async recordProductionOperationEvent(input: {
    environment: string;
    instanceId: string;
    operation: "deploy" | "rollback";
    operationId: string;
    operator: string;
    reason: string;
    release: string;
  }): Promise<void> {
    assertIdentityInput(input);
    if (
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        input.operationId,
      ) ||
      !/^[0-9a-f]{7,40}$/.test(input.release)
    ) {
      throw new RangeError("Production operation identity is invalid.");
    }
    if (input.operator.trim().length < 3 || input.operator.length > 120) {
      throw new RangeError("Production operation operator is invalid.");
    }
    if (input.reason.trim().length < 12 || input.reason.length > 500) {
      throw new RangeError("Production operation reason is invalid.");
    }
    await this.database.insert(auditEvents).values({
      action:
        input.operation === "deploy"
          ? "system.production_deployed"
          : "system.production_rolled_back",
      entityId: input.operationId,
      entityType: "system_operation",
      newValue: {
        environment: input.environment,
        operator: input.operator.trim(),
        release: input.release,
        status: "succeeded",
      },
      reason: input.reason.trim(),
      sourceClient: "ops",
    });
  }

  async sanitizeRestoredRuntime(input: {
    now?: Date;
    operator: string;
    reason: string;
  }): Promise<RestoredRuntimeSanitization> {
    const now = input.now ?? new Date();
    return this.database.transaction(async (transaction) => {
      const sourceReview = await transaction
        .update(sourceFiles)
        .set({ state: "review", updatedAt: now })
        .where(inArray(sourceFiles.state, ["queued", "processing"]))
        .returning({ id: sourceFiles.id });
      const failedGenerations = await transaction
        .update(generationBatches)
        .set({
          completedAt: now,
          failureMessage: "Runtime work was cleared during verified restore.",
          state: "failed",
        })
        .where(
          inArray(generationBatches.state, [
            "validating",
            "queued",
            "processing",
          ]),
        )
        .returning({ id: generationBatches.id });
      const failedCommentImports = await transaction
        .update(commentImportBatches)
        .set({
          completedAt: now,
          failureMessage: "Runtime work was cleared during verified restore.",
          state: "failed",
        })
        .where(inArray(commentImportBatches.state, ["queued", "processing"]))
        .returning({ id: commentImportBatches.id });

      const removedHeartbeats = await transaction
        .delete(workerHeartbeats)
        .returning({ workerId: workerHeartbeats.workerId });
      const removedSessions = await transaction
        .delete(sessions)
        .returning({ id: sessions.id });
      const removedThrottleBuckets = await transaction
        .delete(loginThrottleBuckets)
        .returning({ id: loginThrottleBuckets.id });
      const removedIdempotency = await transaction
        .delete(idempotencyRecords)
        .returning({ id: idempotencyRecords.id });
      const removedJobs = await transaction
        .delete(jobs)
        .returning({ id: jobs.id });

      const result: RestoredRuntimeSanitization = {
        commentImportsFailed: failedCommentImports.length,
        generationBatchesFailed: failedGenerations.length,
        idempotencyRecordsRemoved: removedIdempotency.length,
        jobsRemoved: removedJobs.length,
        loginThrottleBucketsRemoved: removedThrottleBuckets.length,
        sessionsRemoved: removedSessions.length,
        sourceFilesMovedToReview: sourceReview.length,
        workerHeartbeatsRemoved: removedHeartbeats.length,
      };
      const identity = await transaction
        .select({ instanceId: environmentInstances.instanceId })
        .from(environmentInstances)
        .where(eq(environmentInstances.key, ENVIRONMENT_KEY))
        .limit(1);
      await transaction.insert(auditEvents).values({
        action: "system.restore_runtime_sanitized",
        entityId: identity[0]?.instanceId ?? null,
        entityType: "system_operation",
        newValue: { ...result, operator: input.operator },
        reason: input.reason,
        sourceClient: "ops",
      });
      return result;
    });
  }
}
