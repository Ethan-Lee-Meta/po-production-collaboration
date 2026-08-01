import { hostname } from "node:os";

export interface WorkerConfig {
  databaseUrl: string;
  storageRoot: string;
  workerId: string;
  pollMilliseconds: number;
  leaseSeconds: number;
}

function required(environment: NodeJS.ProcessEnv, name: string): string {
  const value = environment[name]?.trim();
  if (!value) {
    throw new Error(`Missing worker configuration: ${name}`);
  }
  return value;
}

function positiveInteger(
  environment: NodeJS.ProcessEnv,
  name: string,
  fallback: number,
  minimum: number,
): number {
  const raw = environment[name];
  if (raw === undefined) {
    return fallback;
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < minimum) {
    throw new Error(`Invalid worker configuration: ${name}`);
  }
  return value;
}

export function loadWorkerConfig(environment: NodeJS.ProcessEnv): WorkerConfig {
  return {
    databaseUrl: required(environment, "DATABASE_URL"),
    storageRoot: environment.STORAGE_ROOT?.trim() || "storage",
    workerId:
      environment.WORKER_ID?.trim() ||
      `${hostname()}:${process.pid.toString()}`,
    pollMilliseconds: positiveInteger(
      environment,
      "WORKER_POLL_MILLISECONDS",
      1_000,
      100,
    ),
    leaseSeconds: positiveInteger(environment, "WORKER_LEASE_SECONDS", 60, 10),
  };
}
