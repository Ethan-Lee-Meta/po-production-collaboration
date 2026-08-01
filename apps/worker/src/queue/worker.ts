import { setTimeout as delay } from "node:timers/promises";

import type { ClaimedJob } from "@po-flow/database";

export interface JobQueue {
  claimNext(options: {
    workerId: string;
    types: readonly string[];
    leaseSeconds: number;
  }): Promise<ClaimedJob | null>;
  heartbeat(options: {
    id: string;
    workerId: string;
    leaseSeconds: number;
  }): Promise<void>;
  complete(options: {
    id: string;
    workerId: string;
    result: Record<string, unknown>;
  }): Promise<void>;
  fail(options: {
    id: string;
    workerId: string;
    error: string;
    retryDelayMs: number;
  }): Promise<"queued" | "dead_letter">;
}

export interface JobHandler {
  execute(job: ClaimedJob): Promise<Record<string, unknown>>;
  onDeadLetter?(job: ClaimedJob, error: string): Promise<void>;
}

export interface WorkerLogger {
  info(record: Record<string, unknown>, message: string): void;
  error(record: Record<string, unknown>, message: string): void;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Unknown worker error";
}

function retryDelay(attempts: number): number {
  return Math.min(60_000, 1_000 * 2 ** Math.max(0, attempts - 1));
}

function loopRetryDelay(failures: number, pollMilliseconds: number): number {
  return Math.min(
    30_000,
    Math.max(pollMilliseconds, 250 * 2 ** Math.max(0, failures - 1)),
  );
}

async function wait(milliseconds: number, signal: AbortSignal): Promise<void> {
  try {
    await delay(milliseconds, undefined, { signal });
  } catch (error) {
    if (!signal.aborted) {
      throw error;
    }
  }
}

export class DurableWorker {
  private readonly jobTypes: readonly string[];

  constructor(
    private readonly options: {
      handlers: ReadonlyMap<string, JobHandler>;
      leaseSeconds: number;
      logger: WorkerLogger;
      pollMilliseconds: number;
      queue: JobQueue;
      workerId: string;
    },
  ) {
    this.jobTypes = [...options.handlers.keys()];
  }

  async runOnce(): Promise<boolean> {
    const job = await this.options.queue.claimNext({
      workerId: this.options.workerId,
      types: this.jobTypes,
      leaseSeconds: this.options.leaseSeconds,
    });
    if (!job) {
      return false;
    }
    const handler = this.options.handlers.get(job.type);
    if (!handler) {
      throw new Error(`No handler registered for ${job.type}`);
    }

    const heartbeat = setInterval(
      () => {
        void this.options.queue
          .heartbeat({
            id: job.id,
            workerId: this.options.workerId,
            leaseSeconds: this.options.leaseSeconds,
          })
          .catch((error: unknown) => {
            this.options.logger.error(
              { error: errorMessage(error), jobId: job.id },
              "Job heartbeat failed",
            );
          });
      },
      Math.max(1_000, Math.floor((this.options.leaseSeconds * 1_000) / 3)),
    );
    heartbeat.unref();

    try {
      const result = await handler.execute(job);
      await this.options.queue.complete({
        id: job.id,
        workerId: this.options.workerId,
        result,
      });
      this.options.logger.info(
        { jobId: job.id, type: job.type },
        "Job completed",
      );
    } catch (error) {
      const message = errorMessage(error);
      const nextState = await this.options.queue.fail({
        id: job.id,
        workerId: this.options.workerId,
        error: message,
        retryDelayMs: retryDelay(job.attempts),
      });
      if (nextState === "dead_letter") {
        await handler.onDeadLetter?.(job, message);
      }
      this.options.logger.error(
        { error: message, jobId: job.id, nextState, type: job.type },
        "Job failed",
      );
    } finally {
      clearInterval(heartbeat);
    }
    return true;
  }

  async run(signal: AbortSignal): Promise<void> {
    let consecutiveFailures = 0;
    while (!signal.aborted) {
      let processed: boolean;
      try {
        processed = await this.runOnce();
        consecutiveFailures = 0;
      } catch (error) {
        if (signal.aborted) {
          return;
        }
        consecutiveFailures += 1;
        const retryDelayMs = loopRetryDelay(
          consecutiveFailures,
          this.options.pollMilliseconds,
        );
        this.options.logger.error(
          {
            consecutiveFailures,
            error: errorMessage(error),
            retryDelayMs,
          },
          "Worker queue unavailable; retrying",
        );
        await wait(retryDelayMs, signal);
        continue;
      }
      if (!processed) {
        await wait(this.options.pollMilliseconds, signal);
      }
    }
  }
}
