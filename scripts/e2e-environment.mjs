#!/usr/bin/env node

import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import { terminateChildren } from "./local-environment.mjs";

const repositoryRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);

export function validateE2eDatabaseUrl(value) {
  if (!value) throw new Error("E2E_DATABASE_URL is required.");
  const parsed = new URL(value);
  const databaseName = parsed.pathname.replace(/^\//, "");
  if (!/(?:^|[_-])e2e(?:[_-]|$)/i.test(databaseName)) {
    throw new Error("E2E database name must contain an isolated e2e segment.");
  }
  return value;
}

export function createE2eBackupCatalog(instanceId, now = new Date()) {
  const verifiedAt = now.toISOString();
  const compactTimestamp = verifiedAt
    .replaceAll("-", "")
    .replaceAll(":", "")
    .replace(/\.\d{3}Z$/u, "Z");
  const backupId = `${compactTimestamp}-e2e00001`;
  const expiresAt = new Date(
    now.getTime() + 7 * 24 * 60 * 60 * 1_000,
  ).toISOString();
  return {
    environment: "e2e",
    lastGate: {
      completedAt: verifiedAt,
      operation: "restore-rehearsal",
      operationId: "30000000-0000-4000-8000-000000000001",
      status: "succeeded",
    },
    latestBackup: {
      archivedFileCount: 3,
      backupId,
      consistent: true,
      createdAt: verifiedAt,
      durableAuditCount: 12,
      instanceId,
      publicTableCount: 37,
      referencedFileCount: 3,
      release: "e2e0000000000000000000000000000000000000",
      schemaHead: "0020_production_operations",
      userCount: 8,
      verifiedAt,
    },
    latestRehearsal: {
      backupId,
      completedAt: verifiedAt,
      expiresAt,
      reportHash: "a".repeat(64),
      status: "passed",
    },
    maintenance: { active: false, operationId: null, startedAt: null },
    updatedAt: verifiedAt,
    version: 1,
  };
}

export async function writeE2eBackupCatalog(controlRoot, storageRoot, now) {
  const identity = JSON.parse(
    await readFile(path.join(storageRoot, ".po-flow-identity.json"), "utf8"),
  );
  const catalog = createE2eBackupCatalog(identity.instanceId, now);
  await writeFile(
    path.join(controlRoot, "backup-catalog.json"),
    `${JSON.stringify(catalog, null, 2)}\n`,
    { encoding: "utf8", mode: 0o640 },
  );
  return catalog;
}

function run(args, env, capture = false) {
  return new Promise((resolve, reject) => {
    const child = spawn("pnpm", args, {
      cwd: repositoryRoot,
      env,
      stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit",
    });
    let stderr = "";
    child.stderr?.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.once("error", reject);
    child.once("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`pnpm ${args.join(" ")} failed: ${stderr.trim()}`));
    });
  });
}

function spawnService(args, env) {
  return spawn("pnpm", args, {
    cwd: repositoryRoot,
    env,
    stdio: "inherit",
  });
}

async function waitForReady(children, url) {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    if (children.some((child) => child.exitCode !== null)) {
      throw new Error("An E2E service exited before readiness.");
    }
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // Services are still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error("E2E environment did not become ready within 60 seconds.");
}

async function main() {
  const databaseUrl = validateE2eDatabaseUrl(process.env.E2E_DATABASE_URL);
  const storageRoot = await mkdtemp(path.join(tmpdir(), "po-flow-e2e-storage-"));
  const controlRoot = await mkdtemp(path.join(tmpdir(), "po-flow-e2e-control-"));
  const apiPort = process.env.E2E_API_PORT ?? "18080";
  const webPort = process.env.E2E_WEB_PORT ?? "14173";
  const env = {
    ...process.env,
    ADMIN_DISPLAY_NAME: "E2E 管理员",
    ADMIN_PASSWORD: process.env.E2E_ADMIN_PASSWORD ?? "E2e-Admin-Password-2026!",
    ADMIN_USERNAME: "admin",
    API_PORT: apiPort,
    CONFIRM_E2E_DATABASE_RESET: "true",
    CONTROL_ROOT: controlRoot,
    DATABASE_URL: databaseUrl,
    E2E_DATABASE_URL: databaseUrl,
    FILE_SCAN_MODE: "structure-only",
    HOST: "127.0.0.1",
    LOG_LEVEL: "warn",
    MIGRATION_MODE: "verify",
    NODE_ENV: "development",
    PORT: apiPort,
    PO_FLOW_ENVIRONMENT: "e2e",
    PUBLIC_ORIGIN: `http://127.0.0.1:${webPort}`,
    ROLE_PREVIEW_ENABLED: "false",
    SESSION_COOKIE_SECURE: "false",
    STORAGE_ROOT: storageRoot,
    WEB_PORT: webPort,
    WORKER_HEARTBEAT_MILLISECONDS: "2000",
    WORKER_ID: "e2e-worker",
    WORKER_POLL_MILLISECONDS: "100",
  };
  const children = [];
  try {
    await run(["--filter", "@po-flow/api", "e2e:reset"], env);
    await run(
      [
        "--filter",
        "@po-flow/api",
        "environment:adopt",
        "--confirm-adopt",
        "--operator",
        "e2e-reset",
        "--reason",
        "Adopt the explicitly reset isolated E2E database and storage.",
      ],
      env,
    );
    await run(
      [
        "--filter",
        "@po-flow/api",
        "reference-data:sync",
        "--apply",
        "--operator",
        "e2e-reset",
        "--reason",
        "Initialize deterministic reference data for isolated E2E tests.",
      ],
      env,
    );
    await writeE2eBackupCatalog(controlRoot, storageRoot);
    await run(["--filter", "@po-flow/api", "admin:create"], env);
    await run(
      ["--filter", "@po-flow/api", "exec", "tsx", "src/cli/create-workflow-users.ts"],
      env,
      true,
    );
    await run(["--filter", "@po-flow/web", "build"], env);
    children.push(
      spawnService(["--filter", "@po-flow/api", "dev"], env),
      spawnService(["--filter", "@po-flow/worker", "dev"], env),
      spawnService(["exec", "node", "scripts/serve-local-web.mjs"], env),
    );
    await waitForReady(
      children,
      `http://127.0.0.1:${apiPort}/api/v1/health/ready`,
    );
    process.stdout.write(`E2E environment ready on http://127.0.0.1:${webPort}\n`);
    await new Promise((resolve) => {
      const stop = () => resolve();
      process.once("SIGINT", stop);
      process.once("SIGTERM", stop);
      for (const child of children) child.once("exit", stop);
    });
  } finally {
    await terminateChildren(children);
    await Promise.all([
      rm(storageRoot, { force: true, recursive: true }),
      rm(controlRoot, { force: true, recursive: true }),
    ]);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    process.stderr.write(
      `E2E environment failed: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  });
}
