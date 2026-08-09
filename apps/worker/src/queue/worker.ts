import { setTimeout as delay } from "node:timers/promises";

import {
  type ClaimedJob,
  type JobExecutionFence,
  JobLeaseLostError,
} from "@po-flow/database";

export interface JobQueue {
  claimNext(options: {
    workerId: string;
    types: readonly string[];
    leaseSeconds: number;
  }): Promise<ClaimedJob | null>;
  heartbeat(options: {
    id: string;
    workerId: string;
    executionToken: string;
    leaseSeconds: number;
  }): Promise<void>;
  complete(options: {
    id: string;
    workerId: string;
    executionToken: string;
    result: Record<string, unknown>;
  }): Promise<void>;
  fail(options: {
    id: string;
    workerId: string;
    executionToken: string;
    error: string;
    retryDelayMs: number;
  }): Promise<"queued" | "dead_letter">;
}

export interface JobHandler {
  execute(
    job: ClaimedJob,
    context: JobExecutionContext,
  ): Promise<Record<string, unknown>>;
  onDeadLetter?(job: ClaimedJob, error: string): Promise<void>;
}

export interface JobExecutionContext {
  fence: JobExecutionFence;
  signal: AbortSignal;
  throwIfCancelled(): void;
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
      canClaim?: (() => Promise<boolean>) | undefined;
      onJobChange?: ((job: ClaimedJob | null) => void) | undefined;
      pollMilliseconds: number;
      queue: JobQueue;
      workerId: string;
    },
  ) {
    this.jobTypes = [...options.handlers.keys()];
  }

  async runOnce(parentSignal?: AbortSignal): Promise<boolean> {
    if (this.options.canClaim && !(await this.options.canClaim())) {
      return false;
    }
    const job = await this.options.queue.claimNext({
      workerId: this.options.workerId,
      types: this.jobTypes,
      leaseSeconds: this.options.leaseSeconds,
    });
    if (!job) {
      return false;
    }
    this.options.onJobChange?.(job);
    const handler = this.options.handlers.get(job.type);
    if (!handler) {
      throw new Error(`No handler registered for ${job.type}`);
    }

    const executionController = new AbortController();
    let leaseFailure: unknown;
    const abortFromParent = () =>
      executionController.abort(parentSignal?.reason);
    if (parentSignal?.aborted) abortFromParent();
    parentSignal?.addEventListener("abort", abortFromParent, { once: true });
    const fence: JobExecutionFence = {
      executionToken: job.executionToken,
      jobId: job.id,
      workerId: this.options.workerId,
    };
    const context: JobExecutionContext = {
      fence,
      signal: executionController.signal,
      throwIfCancelled: () => executionController.signal.throwIfAborted(),
    };
    const pendingHeartbeats = new Set<Promise<void>>();
    const heartbeat = setInterval(
      () => {
        if (pendingHeartbeats.size > 0 || executionController.signal.aborted) {
          return;
        }
        const operation = this.options.queue
          .heartbeat({
            id: job.id,
            workerId: this.options.workerId,
            executionToken: job.executionToken,
            leaseSeconds: this.options.leaseSeconds,
          })
          .catch((error: unknown) => {
            leaseFailure = error;
            executionController.abort(error);
            this.options.logger.error(
              { error: errorMessage(error), jobId: job.id },
              "Job heartbeat failed",
            );
          })
          .finally(() => pendingHeartbeats.delete(operation));
        pendingHeartbeats.add(operation);
      },
      Math.max(1_000, Math.floor((this.options.leaseSeconds * 1_000) / 3)),
    );
    heartbeat.unref();

    try {
      const result = await handler.execute(job, context);
      clearInterval(heartbeat);
      await Promise.all(pendingHeartbeats);
      context.throwIfCancelled();
      await this.options.queue.complete({
        id: job.id,
        workerId: this.options.workerId,
        executionToken: job.executionToken,
        result,
      });
      this.options.logger.info(
        { jobId: job.id, type: job.type },
        "Job completed",
      );
    } catch (error) {
      const message = errorMessage(error);
      if (leaseFailure || error instanceof JobLeaseLostError) {
        this.options.logger.error(
          { error: message, jobId: job.id, type: job.type },
          "Job lease lost; stale execution discarded",
        );
        return true;
      }
      let nextState: "queued" | "dead_letter";
      try {
        nextState = await this.options.queue.fail({
          id: job.id,
          workerId: this.options.workerId,
          executionToken: job.executionToken,
          error: message,
          retryDelayMs: retryDelay(job.attempts),
        });
      } catch (failureError) {
        if (failureError instanceof JobLeaseLostError) {
          this.options.logger.error(
            { error: message, jobId: job.id, type: job.type },
            "Job lease lost before failure could be recorded",
          );
          return true;
        }
        throw failureError;
      }
      if (nextState === "dead_letter") {
        await handler.onDeadLetter?.(job, message);
      }
      this.options.logger.error(
        { error: message, jobId: job.id, nextState, type: job.type },
        "Job failed",
      );
    } finally {
      clearInterval(heartbeat);
      parentSignal?.removeEventListener("abort", abortFromParent);
      this.options.onJobChange?.(null);
    }
    return true;
  }

  async run(signal: AbortSignal): Promise<void> {
    let consecutiveFailures = 0;
    while (!signal.aborted) {
      let processed: boolean;
      try {
        processed = await this.runOnce(signal);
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
