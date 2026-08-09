import { createDatabase, MaintenanceRepository } from "@po-flow/database";

import { loadWorkerConfig } from "./config.js";

const config = loadWorkerConfig(process.env);
const maxAgeSeconds = Number(process.env.WORKER_HEALTH_MAX_AGE_SECONDS ?? 45);
if (!Number.isSafeInteger(maxAgeSeconds) || maxAgeSeconds < 10) {
  throw new Error("WORKER_HEALTH_MAX_AGE_SECONDS must be at least 10");
}
const database = createDatabase(config.databaseUrl, 1);
try {
  const maintenance = new MaintenanceRepository(database.db);
  const healthy = await maintenance.isWorkerFresh(
    config.workerId,
    new Date(Date.now() - maxAgeSeconds * 1_000),
  );
  const operationsMode = process.argv.includes("--operations");
  const queue = operationsMode ? await maintenance.queueHealth() : null;
  if (operationsMode) {
    process.stdout.write(
      `${JSON.stringify({ queue, workerFresh: healthy })}\n`,
    );
  }
  const queueDepthLimit = Number(process.env.QUEUE_DEPTH_LIMIT ?? 100);
  const deadLetterLimit = Number(process.env.DEAD_LETTER_LIMIT ?? 0);
  if (
    !Number.isSafeInteger(queueDepthLimit) ||
    queueDepthLimit < 0 ||
    !Number.isSafeInteger(deadLetterLimit) ||
    deadLetterLimit < 0
  ) {
    throw new Error("Queue health limits must be nonnegative integers");
  }
  if (!healthy) {
    process.stderr.write(`Worker heartbeat is stale: ${config.workerId}\n`);
    process.exitCode = 1;
  } else if (
    queue &&
    (queue.staleProcessing > 0 ||
      queue.queued > queueDepthLimit ||
      queue.deadLetters > deadLetterLimit)
  ) {
    process.stderr.write("Worker queue health thresholds were exceeded.\n");
    process.exitCode = 1;
  }
} finally {
  await database.close();
}
