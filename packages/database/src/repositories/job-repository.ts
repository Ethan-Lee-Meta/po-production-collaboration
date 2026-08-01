import { and, eq, gte, lte, sql } from "drizzle-orm";

import type { Database } from "../client.js";
import { jobs } from "../schema/jobs.js";

export class JobLeaseLostError extends Error {
  constructor() {
    super("The worker no longer owns this job lease.");
    this.name = "JobLeaseLostError";
  }
}

export type ClaimedJob = typeof jobs.$inferSelect;

export class JobRepository {
  constructor(private readonly database: Database) {}

  async claimNext(options: {
    workerId: string;
    types: readonly string[];
    leaseSeconds: number;
    now?: Date | undefined;
  }): Promise<ClaimedJob | null> {
    if (options.types.length === 0) {
      return null;
    }
    if (
      !Number.isSafeInteger(options.leaseSeconds) ||
      options.leaseSeconds < 5
    ) {
      throw new RangeError("leaseSeconds must be an integer of at least 5");
    }
    const now = options.now ?? new Date();
    const leaseExpiresAt = new Date(
      now.getTime() + options.leaseSeconds * 1_000,
    );
    const nowIso = now.toISOString();
    const leaseExpiresAtIso = leaseExpiresAt.toISOString();

    return this.database.transaction(async (transaction) => {
      await transaction
        .update(jobs)
        .set({
          state: "dead_letter",
          completedAt: now,
          lockedAt: null,
          lockedBy: null,
          heartbeatAt: null,
          leaseExpiresAt: null,
          updatedAt: now,
          lastError: "Worker lease expired after maximum attempts.",
        })
        .where(
          and(
            eq(jobs.state, "processing"),
            lte(jobs.leaseExpiresAt, now),
            gte(jobs.attempts, jobs.maxAttempts),
          ),
        );

      const typeValues = options.types.map((type) => sql`${type}`);
      const claimedRows = await transaction.execute<{ id: string }>(
        sql`
          with candidate as (
            select ${jobs.id} as id
            from ${jobs}
            where ${jobs.type} in (${sql.join(typeValues, sql.raw(", "))})
              and ${jobs.attempts} < ${jobs.maxAttempts}
              and (
                (${jobs.state} = 'queued' and ${jobs.availableAt} <= ${nowIso})
                or (${jobs.state} = 'processing' and ${jobs.leaseExpiresAt} <= ${nowIso})
              )
            order by ${jobs.availableAt}, ${jobs.createdAt}, ${jobs.id}
            for update skip locked
            limit 1
          )
          update ${jobs}
          set
            state = 'processing',
            attempts = ${jobs.attempts} + 1,
            locked_at = ${nowIso},
            locked_by = ${options.workerId},
            heartbeat_at = ${nowIso},
            lease_expires_at = ${leaseExpiresAtIso},
            last_error = null,
            updated_at = ${nowIso}
          from candidate
          where ${jobs.id} = candidate.id
          returning ${jobs.id} as id
        `,
      );
      const claimedId = claimedRows[0]?.id;
      if (!claimedId) {
        return null;
      }
      const [claimed] = await transaction
        .select()
        .from(jobs)
        .where(eq(jobs.id, claimedId))
        .limit(1);
      return claimed ?? null;
    });
  }

  async heartbeat(options: {
    id: string;
    workerId: string;
    leaseSeconds: number;
    now?: Date | undefined;
  }): Promise<void> {
    const now = options.now ?? new Date();
    const [record] = await this.database
      .update(jobs)
      .set({
        heartbeatAt: now,
        leaseExpiresAt: new Date(now.getTime() + options.leaseSeconds * 1_000),
        updatedAt: now,
      })
      .where(
        and(
          eq(jobs.id, options.id),
          eq(jobs.state, "processing"),
          eq(jobs.lockedBy, options.workerId),
        ),
      )
      .returning({ id: jobs.id });
    if (!record) {
      throw new JobLeaseLostError();
    }
  }

  async complete(options: {
    id: string;
    workerId: string;
    result: Record<string, unknown>;
    now?: Date | undefined;
  }): Promise<void> {
    const now = options.now ?? new Date();
    const [record] = await this.database
      .update(jobs)
      .set({
        state: "completed",
        result: options.result,
        completedAt: now,
        lockedAt: null,
        lockedBy: null,
        heartbeatAt: null,
        leaseExpiresAt: null,
        updatedAt: now,
      })
      .where(
        and(
          eq(jobs.id, options.id),
          eq(jobs.state, "processing"),
          eq(jobs.lockedBy, options.workerId),
        ),
      )
      .returning({ id: jobs.id });
    if (!record) {
      throw new JobLeaseLostError();
    }
  }

  async fail(options: {
    id: string;
    workerId: string;
    error: string;
    retryDelayMs: number;
    now?: Date | undefined;
  }): Promise<"queued" | "dead_letter"> {
    const now = options.now ?? new Date();
    return this.database.transaction(async (transaction) => {
      const [current] = await transaction
        .select()
        .from(jobs)
        .where(
          and(
            eq(jobs.id, options.id),
            eq(jobs.state, "processing"),
            eq(jobs.lockedBy, options.workerId),
          ),
        )
        .for("update")
        .limit(1);
      if (!current) {
        throw new JobLeaseLostError();
      }
      const exhausted = current.attempts >= current.maxAttempts;
      const nextState = exhausted ? "dead_letter" : "queued";
      await transaction
        .update(jobs)
        .set({
          state: nextState,
          availableAt: exhausted
            ? current.availableAt
            : new Date(now.getTime() + Math.max(0, options.retryDelayMs)),
          completedAt: exhausted ? now : null,
          lockedAt: null,
          lockedBy: null,
          heartbeatAt: null,
          leaseExpiresAt: null,
          lastError: options.error.slice(0, 4_000),
          updatedAt: now,
        })
        .where(eq(jobs.id, current.id));
      return nextState;
    });
  }

  async release(id: string, workerId: string): Promise<void> {
    const now = new Date();
    await this.database
      .update(jobs)
      .set({
        state: "queued",
        availableAt: now,
        lockedAt: null,
        lockedBy: null,
        heartbeatAt: null,
        leaseExpiresAt: null,
        updatedAt: now,
      })
      .where(
        and(
          eq(jobs.id, id),
          eq(jobs.state, "processing"),
          eq(jobs.lockedBy, workerId),
        ),
      );
  }
}
