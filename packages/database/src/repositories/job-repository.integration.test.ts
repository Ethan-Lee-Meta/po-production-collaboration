import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createDatabase, type DatabaseConnection } from "../client.js";
import { migrateDatabase } from "../migration.js";
import { jobs } from "../schema/jobs.js";
import { JobLeaseLostError, JobRepository } from "./job-repository.js";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = testDatabaseUrl ? describe : describe.skip;

describeWithDatabase("JobRepository", () => {
  let connection: DatabaseConnection;
  let repository: JobRepository;

  beforeAll(async () => {
    connection = createDatabase(testDatabaseUrl as string, 6);
    await migrateDatabase(connection.db);
    repository = new JobRepository(connection.db);
  });

  beforeEach(async () => {
    await connection.db.delete(jobs);
  });

  afterAll(async () => {
    await connection.close();
  });

  it("claims different jobs for concurrent workers", async () => {
    await connection.db.insert(jobs).values([
      { type: "parse_source_file", payload: { sourceFileId: "one" } },
      { type: "parse_source_file", payload: { sourceFileId: "two" } },
    ]);

    const [first, second] = await Promise.all([
      repository.claimNext({
        workerId: "worker-a",
        types: ["parse_source_file"],
        leaseSeconds: 30,
      }),
      repository.claimNext({
        workerId: "worker-b",
        types: ["parse_source_file"],
        leaseSeconds: 30,
      }),
    ]);

    expect(first?.id).toEqual(expect.any(String));
    expect(second?.id).toEqual(expect.any(String));
    expect(first?.id).not.toBe(second?.id);
    expect(first?.attempts).toBe(1);
    expect(second?.attempts).toBe(1);
  });

  it("reclaims an expired lease without exceeding maximum attempts", async () => {
    const now = new Date("2026-08-01T10:00:00.000Z");
    const [inserted] = await connection.db
      .insert(jobs)
      .values({
        type: "parse_source_file",
        payload: { sourceFileId: "one" },
        state: "processing",
        attempts: 1,
        lockedBy: "dead-worker",
        lockedAt: new Date(now.getTime() - 60_000),
        leaseExpiresAt: new Date(now.getTime() - 1_000),
      })
      .returning({ id: jobs.id });

    const reclaimed = await repository.claimNext({
      workerId: "worker-b",
      types: ["parse_source_file"],
      leaseSeconds: 30,
      now,
    });

    expect(reclaimed).toMatchObject({
      id: inserted?.id,
      attempts: 2,
      lockedBy: "worker-b",
      state: "processing",
    });
    expect(reclaimed?.executionToken).toEqual(expect.any(String));
  });

  it("retries with a delay and dead-letters an exhausted job", async () => {
    const now = new Date("2026-08-01T10:00:00.000Z");
    const [inserted] = await connection.db
      .insert(jobs)
      .values({
        type: "parse_source_file",
        payload: { sourceFileId: "one" },
        maxAttempts: 2,
        availableAt: now,
      })
      .returning({ id: jobs.id });
    if (!inserted) {
      throw new Error("Expected a job");
    }

    const first = await repository.claimNext({
      workerId: "worker-a",
      types: ["parse_source_file"],
      leaseSeconds: 30,
      now,
    });
    expect(first?.id).toBe(inserted.id);
    await expect(
      repository.fail({
        id: inserted.id,
        workerId: "worker-a",
        executionToken: first?.executionToken ?? "",
        error: "temporary failure",
        retryDelayMs: 5_000,
        now,
      }),
    ).resolves.toBe("queued");
    await expect(
      repository.claimNext({
        workerId: "worker-b",
        types: ["parse_source_file"],
        leaseSeconds: 30,
        now: new Date(now.getTime() + 4_999),
      }),
    ).resolves.toBeNull();

    const second = await repository.claimNext({
      workerId: "worker-b",
      types: ["parse_source_file"],
      leaseSeconds: 30,
      now: new Date(now.getTime() + 5_000),
    });
    expect(second?.attempts).toBe(2);
    await expect(
      repository.fail({
        id: inserted.id,
        workerId: "worker-b",
        executionToken: second?.executionToken ?? "",
        error: "permanent failure",
        retryDelayMs: 5_000,
        now: new Date(now.getTime() + 5_001),
      }),
    ).resolves.toBe("dead_letter");

    const [deadLetter] = await connection.db
      .select()
      .from(jobs)
      .where(and(eq(jobs.id, inserted.id), eq(jobs.state, "dead_letter")));
    expect(deadLetter?.lastError).toBe("permanent failure");
  });

  it("rejects completion by a worker that does not own the lease", async () => {
    const [inserted] = await connection.db
      .insert(jobs)
      .values({ type: "parse_source_file", payload: { sourceFileId: "one" } })
      .returning({ id: jobs.id });
    if (!inserted) {
      throw new Error("Expected a job");
    }
    const claimed = await repository.claimNext({
      workerId: "worker-a",
      types: ["parse_source_file"],
      leaseSeconds: 30,
    });

    await expect(
      repository.complete({
        id: inserted.id,
        workerId: "worker-b",
        executionToken: claimed?.executionToken ?? "",
        result: {},
      }),
    ).rejects.toBeInstanceOf(JobLeaseLostError);
  });

  it("rejects a stale execution token after another worker reclaims the job", async () => {
    const now = new Date("2026-08-01T10:00:00.000Z");
    await connection.db.insert(jobs).values({
      availableAt: now,
      payload: { sourceFileId: "one" },
      type: "parse_source_file",
    });
    const first = await repository.claimNext({
      leaseSeconds: 5,
      now,
      types: ["parse_source_file"],
      workerId: "worker-a",
    });
    const second = await repository.claimNext({
      leaseSeconds: 30,
      now: new Date(now.getTime() + 5_001),
      types: ["parse_source_file"],
      workerId: "worker-b",
    });
    if (!first || !second) throw new Error("Expected both claims");
    expect(second.id).toBe(first.id);
    expect(second.executionToken).not.toBe(first.executionToken);

    await expect(
      repository.complete({
        executionToken: first.executionToken,
        id: first.id,
        now: new Date(now.getTime() + 5_002),
        result: {},
        workerId: "worker-a",
      }),
    ).rejects.toBeInstanceOf(JobLeaseLostError);
    await expect(
      repository.complete({
        executionToken: second.executionToken,
        id: second.id,
        now: new Date(now.getTime() + 5_002),
        result: {},
        workerId: "worker-b",
      }),
    ).resolves.toBeUndefined();
  });
});
