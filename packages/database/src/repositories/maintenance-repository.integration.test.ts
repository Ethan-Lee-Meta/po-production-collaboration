import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createDatabase, type DatabaseConnection } from "../client.js";
import { migrateDatabase } from "../migration.js";
import { sessions, users } from "../schema/identity.js";
import { idempotencyRecords, jobs, workerHeartbeats } from "../schema/jobs.js";
import { MaintenanceRepository } from "./maintenance-repository.js";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

describeWithDatabase("MaintenanceRepository", () => {
  let connection: DatabaseConnection;
  let repository: MaintenanceRepository;

  beforeAll(async () => {
    connection = createDatabase(testDatabaseUrl as string, 4);
    await migrateDatabase(connection.db);
    repository = new MaintenanceRepository(connection.db);
  });

  beforeEach(async () => {
    await connection.client.unsafe(
      'TRUNCATE TABLE "users", "jobs", "worker_heartbeats", "idempotency_records" CASCADE',
    );
  });

  afterAll(async () => connection.close());

  it("records freshness and reports actionable queue counts", async () => {
    const now = new Date("2026-08-09T08:00:00.000Z");
    await repository.heartbeatWorker({
      heartbeatAt: now,
      processStartedAt: new Date(now.getTime() - 60_000),
      workerId: "worker-primary",
    });
    expect(
      await repository.isWorkerFresh(
        "worker-primary",
        new Date(now.getTime() - 30_000),
      ),
    ).toBe(true);
    expect(
      await repository.isWorkerFresh(
        "worker-primary",
        new Date(now.getTime() + 1),
      ),
    ).toBe(false);

    await connection.db.insert(jobs).values([
      { payload: {}, state: "queued", type: "queued" },
      {
        attempts: 1,
        executionToken: "80000000-0000-4000-8000-000000000001",
        leaseExpiresAt: new Date(now.getTime() - 1),
        lockedBy: "worker-old",
        payload: {},
        state: "processing",
        type: "stale",
      },
      { payload: {}, state: "dead_letter", type: "dead" },
    ]);
    await expect(repository.queueHealth(now)).resolves.toEqual({
      deadLetters: 1,
      processing: 1,
      queued: 1,
      staleProcessing: 1,
    });
  });

  it("records fresh maintenance acknowledgements without weakening heartbeat checks", async () => {
    const operationId = "90000000-0000-4000-8000-000000000001";
    const observedAt = new Date("2026-08-09T08:00:00.000Z");
    await repository.heartbeatWorker({
      heartbeatAt: observedAt,
      maintenanceObservedAt: observedAt,
      maintenanceOperationId: operationId,
      processStartedAt: new Date(observedAt.getTime() - 60_000),
      workerId: "worker-primary",
    });
    await repository.heartbeatWorker({
      heartbeatAt: new Date(observedAt.getTime() - 60_000),
      maintenanceOperationId: operationId,
      processStartedAt: new Date(observedAt.getTime() - 120_000),
      workerId: "worker-stale",
    });

    await expect(
      repository.listWorkerMaintenanceAcknowledgements(
        operationId,
        new Date(observedAt.getTime() - 30_000),
      ),
    ).resolves.toEqual([
      {
        currentJobId: null,
        heartbeatAt: observedAt,
        maintenanceObservedAt: observedAt,
        workerId: "worker-primary",
      },
    ]);
    await expect(
      repository.heartbeatWorker({
        maintenanceObservedAt: observedAt,
        processStartedAt: observedAt,
        workerId: "invalid-worker",
      }),
    ).rejects.toThrow("requires an operation ID");
  });

  it("deletes only expired ephemeral state and old completed jobs", async () => {
    const now = new Date("2026-08-09T08:00:00.000Z");
    const [user] = await connection.db
      .insert(users)
      .values({
        displayName: "Maintenance Test",
        passwordHash: "unused",
        username: "maintenance-test",
      })
      .returning({ id: users.id });
    if (!user) throw new Error("Expected maintenance test user");
    await connection.db.insert(sessions).values([
      {
        csrfTokenHash: "a".repeat(64),
        expiresAt: new Date(now.getTime() - 31 * 24 * 60 * 60 * 1_000),
        tokenHash: "b".repeat(64),
        userId: user.id,
      },
      {
        csrfTokenHash: "c".repeat(64),
        expiresAt: new Date(now.getTime() - 1),
        tokenHash: "d".repeat(64),
        userId: user.id,
      },
      {
        csrfTokenHash: "e".repeat(64),
        expiresAt: new Date(now.getTime() + 60_000),
        revokedAt: new Date(now.getTime() - 31 * 24 * 60 * 60 * 1_000),
        tokenHash: "f".repeat(64),
        userId: user.id,
      },
      {
        csrfTokenHash: "1".repeat(64),
        expiresAt: new Date(now.getTime() + 60_000),
        tokenHash: "2".repeat(64),
        userId: user.id,
      },
    ]);
    await connection.db.insert(idempotencyRecords).values([
      {
        expiresAt: new Date(now.getTime() - 1),
        key: "expired",
        principalKey: "user:test",
        requestHash: "e".repeat(64),
        scope: "test",
      },
      {
        expiresAt: new Date(now.getTime() + 60_000),
        key: "active",
        principalKey: "user:test",
        requestHash: "f".repeat(64),
        scope: "test",
      },
    ]);
    await connection.db.insert(jobs).values([
      {
        completedAt: new Date(now.getTime() - 100 * 24 * 60 * 60 * 1_000),
        payload: {},
        state: "completed",
        type: "old-completed",
      },
      {
        completedAt: new Date(now.getTime() - 100 * 24 * 60 * 60 * 1_000),
        payload: {},
        state: "dead_letter",
        type: "visible-dead-letter",
      },
      { payload: {}, state: "queued", type: "active" },
    ]);

    await expect(
      repository.cleanupRetainedState({
        completedJobsBefore: new Date(
          now.getTime() - 90 * 24 * 60 * 60 * 1_000,
        ),
        expiredSessionsBefore: new Date(
          now.getTime() - 30 * 24 * 60 * 60 * 1_000,
        ),
        now,
      }),
    ).resolves.toEqual({
      completedJobsRemoved: 1,
      expiredIdempotencyRecordsRemoved: 1,
      expiredSessionsRemoved: 2,
    });
    expect(await connection.db.select().from(sessions)).toHaveLength(2);
    expect(await connection.db.select().from(idempotencyRecords)).toHaveLength(
      1,
    );
    expect(await connection.db.select().from(jobs)).toHaveLength(2);
    expect(await connection.db.select().from(workerHeartbeats)).toEqual([]);
  });
});
