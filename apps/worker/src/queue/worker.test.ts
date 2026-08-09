import { type ClaimedJob, JobLeaseLostError } from "@po-flow/database";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { JobHandler, JobQueue, WorkerLogger } from "./worker.js";
import { DurableWorker } from "./worker.js";

const job: ClaimedJob = {
  id: "00000000-0000-4000-8000-000000000001",
  type: "parse_source_file",
  state: "processing",
  payload: { sourceFileId: "source-1" },
  result: null,
  attempts: 1,
  maxAttempts: 3,
  availableAt: new Date(),
  lockedAt: new Date(),
  lockedBy: "worker-1",
  heartbeatAt: new Date(),
  leaseExpiresAt: new Date(Date.now() + 60_000),
  executionToken: "00000000-0000-4000-8000-000000000099",
  lastError: null,
  createdAt: new Date(),
  updatedAt: new Date(),
  completedAt: null,
};

function setup(options: {
  canClaim?: (() => Promise<boolean>) | undefined;
  execute: JobHandler["execute"];
  failState?: "queued" | "dead_letter" | undefined;
  onDeadLetter?: JobHandler["onDeadLetter"] | undefined;
}) {
  const queue: JobQueue = {
    claimNext: vi.fn().mockResolvedValue(job),
    heartbeat: vi.fn().mockResolvedValue(undefined),
    complete: vi.fn().mockResolvedValue(undefined),
    fail: vi.fn().mockResolvedValue(options.failState ?? "queued"),
  };
  const logger: WorkerLogger = {
    info: vi.fn(),
    error: vi.fn(),
  };
  const handler: JobHandler = {
    execute: options.execute,
    ...(options.onDeadLetter ? { onDeadLetter: options.onDeadLetter } : {}),
  };
  const worker = new DurableWorker({
    ...(options.canClaim ? { canClaim: options.canClaim } : {}),
    handlers: new Map([["parse_source_file", handler]]),
    leaseSeconds: 60,
    logger,
    pollMilliseconds: 100,
    queue,
    workerId: "worker-1",
  });
  return { logger, queue, worker };
}

describe("DurableWorker", () => {
  afterEach(() => vi.useRealTimers());

  it("completes a successfully handled job", async () => {
    const { queue, worker } = setup({
      execute: vi.fn().mockResolvedValue({ state: "review" }),
    });

    await expect(worker.runOnce()).resolves.toBe(true);
    expect(queue.complete).toHaveBeenCalledWith({
      id: job.id,
      result: { state: "review" },
      workerId: "worker-1",
      executionToken: job.executionToken,
    });
    expect(queue.fail).not.toHaveBeenCalled();
  });

  it("does not claim a new job while maintenance is active", async () => {
    const canClaim = vi.fn().mockResolvedValue(false);
    const { queue, worker } = setup({
      canClaim,
      execute: vi.fn().mockResolvedValue({}),
    });

    await expect(worker.runOnce()).resolves.toBe(false);
    expect(canClaim).toHaveBeenCalledOnce();
    expect(queue.claimNext).not.toHaveBeenCalled();
  });

  it("finishes the current job before maintenance blocks the next claim", async () => {
    const canClaim = vi
      .fn<() => Promise<boolean>>()
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false);
    const execute = vi.fn().mockResolvedValue({ done: true });
    const { queue, worker } = setup({ canClaim, execute });

    await expect(worker.runOnce()).resolves.toBe(true);
    await expect(worker.runOnce()).resolves.toBe(false);
    expect(execute).toHaveBeenCalledOnce();
    expect(queue.complete).toHaveBeenCalledOnce();
    expect(queue.claimNext).toHaveBeenCalledOnce();
  });

  it("dead-letters exhausted work and invokes cleanup", async () => {
    const onDeadLetter = vi.fn().mockResolvedValue(undefined);
    const { queue, worker } = setup({
      execute: vi.fn().mockRejectedValue(new Error("parse failed")),
      failState: "dead_letter",
      onDeadLetter,
    });

    await expect(worker.runOnce()).resolves.toBe(true);
    expect(queue.fail).toHaveBeenCalledWith({
      error: "parse failed",
      id: job.id,
      retryDelayMs: 1_000,
      workerId: "worker-1",
      executionToken: job.executionToken,
    });
    expect(onDeadLetter).toHaveBeenCalledWith(job, "parse failed");
    expect(queue.complete).not.toHaveBeenCalled();
  });

  it("cancels and discards stale execution when heartbeat loses ownership", async () => {
    vi.useFakeTimers();
    const execute = vi.fn(
      async (
        _job: ClaimedJob,
        context: Parameters<JobHandler["execute"]>[1],
      ) => {
        await new Promise<void>((resolve) =>
          context.signal.addEventListener("abort", () => resolve(), {
            once: true,
          }),
        );
        context.throwIfCancelled();
        return {};
      },
    );
    const { logger, queue, worker } = setup({ execute });
    vi.mocked(queue.heartbeat).mockRejectedValueOnce(new JobLeaseLostError());

    const running = worker.runOnce();
    await vi.advanceTimersByTimeAsync(20_000);
    await expect(running).resolves.toBe(true);

    expect(queue.complete).not.toHaveBeenCalled();
    expect(queue.fail).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ jobId: job.id }),
      "Job lease lost; stale execution discarded",
    );
  });

  it("recovers when the durable queue is temporarily unavailable", async () => {
    const abort = new AbortController();
    const { logger, queue, worker } = setup({
      execute: vi.fn().mockResolvedValue({ state: "review" }),
    });
    vi.mocked(queue.claimNext)
      .mockRejectedValueOnce(new Error("read ECONNRESET"))
      .mockImplementationOnce(async () => {
        abort.abort();
        return null;
      });

    await expect(worker.run(abort.signal)).resolves.toBeUndefined();

    expect(queue.claimNext).toHaveBeenCalledTimes(2);
    expect(logger.error).toHaveBeenCalledWith(
      {
        consecutiveFailures: 1,
        error: "read ECONNRESET",
        retryDelayMs: 250,
      },
      "Worker queue unavailable; retrying",
    );
  });
});
