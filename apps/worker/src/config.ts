import { hostname } from "node:os";
import path from "node:path";
import { createPostgresConnectionString } from "@po-flow/database";

export interface WorkerConfig {
  completedJobRetentionDays: number;
  controlRoot: string;
  databaseUrl: string;
  heartbeatMilliseconds: number;
  storageRoot: string;
  workerId: string;
  maintenanceIntervalMinutes: number;
  migrationMode: "verify";
  nodeEnv: "development" | "production" | "test";
  orphanFileGraceHours: number;
  pollMilliseconds: number;
  poFlowEnvironment: string;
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

function requiredPositiveInteger(
  environment: NodeJS.ProcessEnv,
  name: string,
  minimum: number,
): number {
  const raw = required(environment, name);
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < minimum) {
    throw new Error(`Invalid worker configuration: ${name}`);
  }
  return value;
}

function databaseUrl(environment: NodeJS.ProcessEnv): string {
  const directUrl = environment.DATABASE_URL?.trim();
  if (directUrl) return directUrl;

  return createPostgresConnectionString({
    database: required(environment, "DATABASE_NAME"),
    host: required(environment, "DATABASE_HOST"),
    password: required(environment, "DATABASE_PASSWORD"),
    port: requiredPositiveInteger(environment, "DATABASE_PORT", 1),
    username: required(environment, "DATABASE_USER"),
  });
}

export function loadWorkerConfig(environment: NodeJS.ProcessEnv): WorkerConfig {
  const nodeEnv = environment.NODE_ENV?.trim() || "development";
  if (
    nodeEnv !== "development" &&
    nodeEnv !== "production" &&
    nodeEnv !== "test"
  ) {
    throw new Error("Invalid worker configuration: NODE_ENV");
  }
  const migrationMode = environment.MIGRATION_MODE?.trim() || "verify";
  if (migrationMode !== "verify") {
    throw new Error("Invalid worker configuration: MIGRATION_MODE");
  }
  const storageRoot = environment.STORAGE_ROOT?.trim() || "storage";
  const controlRoot = environment.CONTROL_ROOT?.trim() || ".data/control";
  const poFlowEnvironment = environment.PO_FLOW_ENVIRONMENT?.trim() || "local";
  if (!/^[a-z][a-z0-9-]{0,63}$/.test(poFlowEnvironment)) {
    throw new Error("Invalid worker configuration: PO_FLOW_ENVIRONMENT");
  }
  if (nodeEnv === "production") {
    for (const field of [
      "CONTROL_ROOT",
      "PO_FLOW_ENVIRONMENT",
      "MIGRATION_MODE",
    ]) {
      required(environment, field);
    }
    if (!path.isAbsolute(storageRoot) || !path.isAbsolute(controlRoot)) {
      throw new Error(
        "Invalid worker configuration: STORAGE_ROOT, CONTROL_ROOT",
      );
    }
    const storageToControl = path.relative(storageRoot, controlRoot);
    const controlToStorage = path.relative(controlRoot, storageRoot);
    if (
      storageToControl === "" ||
      (!storageToControl.startsWith("..") &&
        !path.isAbsolute(storageToControl)) ||
      (!controlToStorage.startsWith("..") && !path.isAbsolute(controlToStorage))
    ) {
      throw new Error(
        "Invalid worker configuration: STORAGE_ROOT, CONTROL_ROOT",
      );
    }
  }
  return {
    completedJobRetentionDays: positiveInteger(
      environment,
      "COMPLETED_JOB_RETENTION_DAYS",
      90,
      1,
    ),
    controlRoot,
    databaseUrl: databaseUrl(environment),
    heartbeatMilliseconds: positiveInteger(
      environment,
      "WORKER_HEARTBEAT_MILLISECONDS",
      10_000,
      1_000,
    ),
    storageRoot,
    workerId:
      environment.WORKER_ID?.trim() ||
      `${hostname()}:${process.pid.toString()}`,
    maintenanceIntervalMinutes: positiveInteger(
      environment,
      "MAINTENANCE_INTERVAL_MINUTES",
      60,
      1,
    ),
    migrationMode: "verify",
    nodeEnv,
    orphanFileGraceHours: positiveInteger(
      environment,
      "ORPHAN_FILE_GRACE_HOURS",
      24,
      1,
    ),
    pollMilliseconds: positiveInteger(
      environment,
      "WORKER_POLL_MILLISECONDS",
      1_000,
      100,
    ),
    poFlowEnvironment,
    leaseSeconds: positiveInteger(environment, "WORKER_LEASE_SECONDS", 60, 10),
  };
}
