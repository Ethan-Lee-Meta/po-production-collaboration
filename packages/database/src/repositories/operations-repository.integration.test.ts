import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createDatabase, type DatabaseConnection } from "../client.js";
import { migrateDatabase } from "../migration.js";
import { auditEvents } from "../schema/audit.js";
import {
  commentImportBatches,
  documentTemplates,
  generationBatches,
} from "../schema/documents.js";
import { loginThrottleBuckets, sessions, users } from "../schema/identity.js";
import { idempotencyRecords, jobs, workerHeartbeats } from "../schema/jobs.js";
import {
  environmentInstances,
  referenceFieldOwnership,
} from "../schema/operations.js";
import { sourceFiles } from "../schema/purchase-orders.js";
import {
  EnvironmentIdentityError,
  OperationsRepository,
} from "./operations-repository.js";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

function requiredRow<T>(rows: readonly T[]): T {
  const row = rows[0];
  if (!row) throw new Error("Expected the insert to return a row");
  return row;
}

describeWithDatabase("OperationsRepository", () => {
  let connection: DatabaseConnection;
  let repository: OperationsRepository;

  beforeAll(async () => {
    connection = createDatabase(testDatabaseUrl as string, 4);
    await migrateDatabase(connection.db);
    repository = new OperationsRepository(connection.db);
  });

  beforeEach(async () => {
    await connection.client.unsafe(
      'TRUNCATE TABLE "environment_instances", "reference_field_ownership", "users", "document_templates", "source_files", "jobs", "worker_heartbeats", "idempotency_records", "login_throttle_buckets", "audit_events" CASCADE',
    );
  });

  afterAll(async () => connection.close());

  it("creates and strictly verifies a singleton environment identity", async () => {
    const instanceId = "90000000-0000-4000-8000-000000000001";
    const createdAt = new Date("2026-08-09T08:00:00.000Z");

    await expect(
      repository.createEnvironmentIdentity({
        adopted: false,
        createdAt,
        environment: "production",
        instanceId,
      }),
    ).resolves.toEqual({
      adoptedAt: null,
      createdAt,
      environment: "production",
      instanceId,
      updatedAt: createdAt,
    });
    await expect(
      repository.verifyEnvironmentIdentity({
        environment: "production",
        instanceId,
      }),
    ).resolves.toMatchObject({ environment: "production", instanceId });
    await expect(
      repository.verifyEnvironmentIdentity({
        environment: "staging",
        instanceId,
      }),
    ).rejects.toThrow("does not match");
    await expect(
      repository.createEnvironmentIdentity({
        adopted: true,
        environment: "production",
        instanceId: "90000000-0000-4000-8000-000000000002",
      }),
    ).rejects.toBeInstanceOf(EnvironmentIdentityError);
  });

  it("records a secret-safe durable audit event for a clean-target import", async () => {
    const instanceId = "90000000-0000-4000-8000-000000000009";
    await repository.createEnvironmentIdentity({
      adopted: false,
      environment: "production",
      instanceId,
    });

    await repository.recordBackupImportEvent({
      backupId: "20260809T120100Z-deadbeef",
      environment: "production",
      instanceId,
      operator: "recovery-operator",
      reason: "Verified clean-target disaster recovery import",
    });

    expect(await connection.db.select().from(auditEvents)).toEqual([
      expect.objectContaining({
        action: "system.backup_imported",
        entityId: instanceId,
        entityType: "system_operation",
        newValue: {
          backupId: "20260809T120100Z-deadbeef",
          environment: "production",
          operator: "recovery-operator",
        },
        reason: "Verified clean-target disaster recovery import",
        sourceClient: "ops",
      }),
    ]);
  });

  it("records a durable production deployment or rollback audit event", async () => {
    const instanceId = "90000000-0000-4000-8000-000000000010";
    await repository.createEnvironmentIdentity({
      adopted: false,
      environment: "production",
      instanceId,
    });

    await repository.recordProductionOperationEvent({
      environment: "production",
      instanceId,
      operation: "deploy",
      operationId: "80000000-0000-4000-8000-000000000001",
      operator: "release-operator",
      reason: "Verified gated production deployment",
      release: "8011fc9772e23bd03b5df533735de61efed80d29",
    });

    expect(await connection.db.select().from(auditEvents)).toEqual([
      expect.objectContaining({
        action: "system.production_deployed",
        entityId: "80000000-0000-4000-8000-000000000001",
        newValue: {
          environment: "production",
          operator: "release-operator",
          release: "8011fc9772e23bd03b5df533735de61efed80d29",
          status: "succeeded",
        },
        sourceClient: "ops",
      }),
    ]);
  });

  it("tracks seed-owned and administrator-owned reference fields", async () => {
    const user = requiredRow(
      await connection.db
        .insert(users)
        .values({
          displayName: "Reference Admin",
          passwordHash: "unused",
          username: "reference-admin",
        })
        .returning({ id: users.id }),
    );
    await repository.setReferenceFieldOwnership({
      fieldName: "name",
      owner: "seed",
      recordKey: "BURTON",
      recordType: "customer",
      seedValueHash: "a".repeat(64),
    });
    await repository.setReferenceFieldOwnership({
      fieldName: "name",
      owner: "administrator",
      recordKey: "BURTON",
      recordType: "customer",
      seedValueHash: "a".repeat(64),
      updatedBy: user.id,
    });

    await expect(
      repository.listReferenceFieldOwnership({
        recordKey: "BURTON",
        recordType: "customer",
      }),
    ).resolves.toEqual([
      expect.objectContaining({
        fieldName: "name",
        owner: "administrator",
        seedValueHash: "a".repeat(64),
        updatedBy: user.id,
      }),
    ]);
    await expect(
      repository.setReferenceFieldOwnership({
        fieldName: "currency",
        owner: "seed",
        recordKey: "BURTON",
        recordType: "customer",
        seedValueHash: "not-a-digest",
      }),
    ).rejects.toThrow("lowercase SHA-256");
  });

  it("summarizes durable rows and unique referenced storage objects", async () => {
    const user = requiredRow(
      await connection.db
        .insert(users)
        .values({
          displayName: "Backup Admin",
          passwordHash: "unused",
          username: "backup-admin",
        })
        .returning({ id: users.id }),
    );
    await connection.db.insert(sourceFiles).values({
      mediaType: "application/pdf",
      originalName: "po.pdf",
      sha256: "b".repeat(64),
      sizeBytes: 100,
      storageKey: "sources/po.pdf",
      storedName: "po.pdf",
      uploadedBy: user.id,
    });
    await connection.db.insert(auditEvents).values({
      action: "test.summary",
      entityType: "system_operation",
      sourceClient: "ops",
    });

    const summary = await repository.summarizeDurableData();
    expect(summary.publicTableCount).toBeGreaterThan(20);
    expect(summary.userCount).toBe(1);
    expect(summary.auditEventCount).toBe(1);
    expect(summary.referencedFileCount).toBe(1);
    expect(summary.tableCounts.users).toBe(1);
    expect(summary.tableCounts.source_files).toBe(1);
  });

  it("clears restored runtime state while preserving durable users, files, and audit", async () => {
    const now = new Date("2026-08-09T09:00:00.000Z");
    const user = requiredRow(
      await connection.db
        .insert(users)
        .values({
          displayName: "Restore Admin",
          passwordHash: "preserved-hash",
          username: "restore-admin",
        })
        .returning({ id: users.id }),
    );
    const source = requiredRow(
      await connection.db
        .insert(sourceFiles)
        .values({
          mediaType: "application/pdf",
          originalName: "restore.pdf",
          sha256: "c".repeat(64),
          sizeBytes: 200,
          state: "processing",
          storageKey: "sources/restore.pdf",
          storedName: "restore.pdf",
          uploadedBy: user.id,
        })
        .returning({ id: sourceFiles.id }),
    );
    const template = requiredRow(
      await connection.db
        .insert(documentTemplates)
        .values({
          category: "test",
          key: "restore-test",
          rules: {},
          title: "Restore Test",
          version: 1,
        })
        .returning({ id: documentTemplates.id }),
    );
    const generation = requiredRow(
      await connection.db
        .insert(generationBatches)
        .values({
          customerScope: [],
          dataCutoffAt: now,
          filterSnapshot: {},
          requestedBy: user.id,
          state: "processing",
          templateId: template.id,
          validationResult: {},
        })
        .returning({ id: generationBatches.id }),
    );
    const commentImport = requiredRow(
      await connection.db
        .insert(commentImportBatches)
        .values({
          generationBatchId: generation.id,
          importedBy: user.id,
          originalName: "comments.xlsx",
          sha256: "d".repeat(64),
          sizeBytes: 10,
          state: "queued",
          storageKey: "comments/comments.xlsx",
        })
        .returning({ id: commentImportBatches.id }),
    );
    await connection.db.insert(sessions).values({
      csrfTokenHash: "e".repeat(64),
      expiresAt: new Date(now.getTime() + 60_000),
      tokenHash: "f".repeat(64),
      userId: user.id,
    });
    await connection.db.insert(loginThrottleBuckets).values({
      dimension: "username",
      keyHash: "1".repeat(64),
    });
    await connection.db.insert(idempotencyRecords).values({
      expiresAt: new Date(now.getTime() + 60_000),
      key: "restore",
      principalKey: `user:${user.id}`,
      requestHash: "2".repeat(64),
      scope: "restore-test",
    });
    await connection.db
      .insert(jobs)
      .values({ payload: {}, type: "restore-test" });
    await connection.db.insert(workerHeartbeats).values({
      heartbeatAt: now,
      processStartedAt: new Date(now.getTime() - 60_000),
      workerId: "restore-worker",
    });

    await expect(
      repository.sanitizeRestoredRuntime({
        now,
        operator: "local-test",
        reason: "Verified restore rehearsal",
      }),
    ).resolves.toEqual({
      commentImportsFailed: 1,
      generationBatchesFailed: 1,
      idempotencyRecordsRemoved: 1,
      jobsRemoved: 1,
      loginThrottleBucketsRemoved: 1,
      sessionsRemoved: 1,
      sourceFilesMovedToReview: 1,
      workerHeartbeatsRemoved: 1,
    });

    expect(await connection.db.select().from(users)).toHaveLength(1);
    expect(
      await connection.db
        .select()
        .from(sourceFiles)
        .where(eq(sourceFiles.id, source.id)),
    ).toEqual([expect.objectContaining({ state: "review" })]);
    expect(
      await connection.db
        .select()
        .from(generationBatches)
        .where(eq(generationBatches.id, generation.id)),
    ).toEqual([expect.objectContaining({ state: "failed", completedAt: now })]);
    expect(
      await connection.db
        .select()
        .from(commentImportBatches)
        .where(eq(commentImportBatches.id, commentImport.id)),
    ).toEqual([expect.objectContaining({ state: "failed", completedAt: now })]);
    expect(await connection.db.select().from(sessions)).toEqual([]);
    expect(await connection.db.select().from(jobs)).toEqual([]);
    expect(await connection.db.select().from(workerHeartbeats)).toEqual([]);
    expect(await connection.db.select().from(environmentInstances)).toEqual([]);
    expect(await connection.db.select().from(referenceFieldOwnership)).toEqual(
      [],
    );
    expect(await connection.db.select().from(auditEvents)).toEqual([
      expect.objectContaining({
        action: "system.restore_runtime_sanitized",
        entityId: null,
        sourceClient: "ops",
      }),
    ]);
  });
});
