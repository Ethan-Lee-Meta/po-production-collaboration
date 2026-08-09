import { and, eq, gt, sql } from "drizzle-orm";

import type { Database } from "../client.js";
import { commentImportBatches, generatedFiles } from "../schema/documents.js";
import { sessions } from "../schema/identity.js";
import { idempotencyRecords, jobs, workerHeartbeats } from "../schema/jobs.js";
import { sourceFiles } from "../schema/purchase-orders.js";
import { styleImages } from "../schema/style-images.js";

export interface QueueHealth {
  deadLetters: number;
  processing: number;
  queued: number;
  staleProcessing: number;
}

export interface MaintenanceResult {
  completedJobsRemoved: number;
  expiredIdempotencyRecordsRemoved: number;
  expiredSessionsRemoved: number;
}

export interface WorkerMaintenanceAcknowledgement {
  currentJobId: string | null;
  heartbeatAt: Date;
  maintenanceObservedAt: Date | null;
  workerId: string;
}

function boundedLimit(limit: number): number {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 10_000) {
    throw new RangeError("Maintenance limit must be between 1 and 10000");
  }
  return limit;
}

export class MaintenanceRepository {
  constructor(private readonly database: Database) {}

  async heartbeatWorker(input: {
    currentExecutionToken?: string | null;
    currentJobId?: string | null;
    heartbeatAt?: Date;
    maintenanceObservedAt?: Date | null;
    maintenanceOperationId?: string | null;
    processStartedAt: Date;
    workerId: string;
  }): Promise<void> {
    const heartbeatAt = input.heartbeatAt ?? new Date();
    if (input.maintenanceObservedAt && !input.maintenanceOperationId) {
      throw new Error(
        "A Worker maintenance acknowledgement requires an operation ID.",
      );
    }
    const maintenanceOperationId = input.maintenanceOperationId ?? null;
    const maintenanceObservedAt = maintenanceOperationId
      ? (input.maintenanceObservedAt ?? heartbeatAt)
      : null;
    await this.database
      .insert(workerHeartbeats)
      .values({
        currentExecutionToken: input.currentExecutionToken ?? null,
        currentJobId: input.currentJobId ?? null,
        heartbeatAt,
        maintenanceObservedAt,
        maintenanceOperationId,
        processStartedAt: input.processStartedAt,
        workerId: input.workerId,
      })
      .onConflictDoUpdate({
        target: workerHeartbeats.workerId,
        set: {
          currentExecutionToken: input.currentExecutionToken ?? null,
          currentJobId: input.currentJobId ?? null,
          heartbeatAt,
          maintenanceObservedAt,
          maintenanceOperationId,
          processStartedAt: input.processStartedAt,
        },
      });
  }

  async listWorkerMaintenanceAcknowledgements(
    operationId: string,
    freshAfter: Date,
  ): Promise<readonly WorkerMaintenanceAcknowledgement[]> {
    return this.database
      .select({
        currentJobId: workerHeartbeats.currentJobId,
        heartbeatAt: workerHeartbeats.heartbeatAt,
        maintenanceObservedAt: workerHeartbeats.maintenanceObservedAt,
        workerId: workerHeartbeats.workerId,
      })
      .from(workerHeartbeats)
      .where(
        and(
          eq(workerHeartbeats.maintenanceOperationId, operationId),
          gt(workerHeartbeats.heartbeatAt, freshAfter),
        ),
      )
      .orderBy(workerHeartbeats.workerId);
  }

  async isWorkerFresh(workerId: string, freshAfter: Date): Promise<boolean> {
    const [record] = await this.database
      .select({ workerId: workerHeartbeats.workerId })
      .from(workerHeartbeats)
      .where(
        and(
          eq(workerHeartbeats.workerId, workerId),
          gt(workerHeartbeats.heartbeatAt, freshAfter),
        ),
      )
      .limit(1);
    return Boolean(record);
  }

  async queueHealth(now = new Date()): Promise<QueueHealth> {
    const nowIso = now.toISOString();
    const [record] = await this.database
      .select({
        deadLetters: sql<number>`count(*) filter (where ${jobs.state} = 'dead_letter')::int`,
        processing: sql<number>`count(*) filter (where ${jobs.state} = 'processing')::int`,
        queued: sql<number>`count(*) filter (where ${jobs.state} = 'queued')::int`,
        staleProcessing: sql<number>`count(*) filter (where ${jobs.state} = 'processing' and ${jobs.leaseExpiresAt} <= ${nowIso})::int`,
      })
      .from(jobs);
    return (
      record ?? {
        deadLetters: 0,
        processing: 0,
        queued: 0,
        staleProcessing: 0,
      }
    );
  }

  async cleanupRetainedState(input: {
    completedJobsBefore: Date;
    expiredSessionsBefore: Date;
    now?: Date;
    limit?: number;
  }): Promise<MaintenanceResult> {
    const now = input.now ?? new Date();
    const nowIso = now.toISOString();
    const completedJobsBeforeIso = input.completedJobsBefore.toISOString();
    const expiredSessionsBeforeIso = input.expiredSessionsBefore.toISOString();
    const limit = boundedLimit(input.limit ?? 500);
    const expiredSessions = await this.database.execute<{ id: string }>(sql`
      with targets as (
        select ${sessions.id} from ${sessions}
        where ${sessions.expiresAt} < ${expiredSessionsBeforeIso}
          or (${sessions.revokedAt} is not null and ${sessions.revokedAt} < ${expiredSessionsBeforeIso})
        order by least(${sessions.expiresAt}, coalesce(${sessions.revokedAt}, ${sessions.expiresAt}))
        limit ${limit}
      )
      delete from ${sessions} using targets
      where ${sessions.id} = targets.id
      returning ${sessions.id} as id
    `);
    const expiredIdempotency = await this.database.execute<{ id: string }>(sql`
      with targets as (
        select ${idempotencyRecords.id} from ${idempotencyRecords}
        where ${idempotencyRecords.expiresAt} < ${nowIso}
        order by ${idempotencyRecords.expiresAt}
        limit ${limit}
      )
      delete from ${idempotencyRecords} using targets
      where ${idempotencyRecords.id} = targets.id
      returning ${idempotencyRecords.id} as id
    `);
    const completedJobs = await this.database.execute<{ id: string }>(sql`
      with targets as (
        select ${jobs.id} from ${jobs}
        where ${jobs.state} = 'completed'
          and ${jobs.completedAt} < ${completedJobsBeforeIso}
        order by ${jobs.completedAt}
        limit ${limit}
      )
      delete from ${jobs} using targets
      where ${jobs.id} = targets.id
      returning ${jobs.id} as id
    `);
    return {
      completedJobsRemoved: completedJobs.length,
      expiredIdempotencyRecordsRemoved: expiredIdempotency.length,
      expiredSessionsRemoved: expiredSessions.length,
    };
  }

  async listKnownStorageKeys(): Promise<ReadonlySet<string>> {
    const [sources, generated, importedComments, images] = await Promise.all([
      this.database
        .select({ storageKey: sourceFiles.storageKey })
        .from(sourceFiles),
      this.database
        .select({ storageKey: generatedFiles.storageKey })
        .from(generatedFiles),
      this.database
        .select({ storageKey: commentImportBatches.storageKey })
        .from(commentImportBatches),
      this.database
        .select({ storageKey: styleImages.storageKey })
        .from(styleImages),
    ]);
    return new Set(
      [...sources, ...generated, ...importedComments, ...images].map(
        ({ storageKey }) => storageKey,
      ),
    );
  }
}
