#!/usr/bin/env node

import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

const repositoryRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const composeArguments = [
  "compose",
  "-f",
  "infra/docker/compose.dev.yml",
  "-f",
  "compose.local.yml",
];

export function assertNode22(version = process.versions.node) {
  const major = Number(version.split(".")[0]);
  if (major !== 22) {
    throw new Error(`Node.js 22 is required; received ${version}.`);
  }
}

export function generateLocalAdminPassword() {
  return randomBytes(24).toString("base64url");
}

export async function ensureLocalAdminPassword({
  filePath,
  override,
  generate = generateLocalAdminPassword,
}) {
  if (override) {
    if (override.length < 12) {
      throw new Error("ADMIN_PASSWORD must contain at least 12 characters.");
    }
    return { created: false, password: override, source: "environment" };
  }
  try {
    const password = (await readFile(filePath, "utf8")).trim();
    if (password.length < 12) {
      throw new Error(`Stored local administrator password is invalid: ${filePath}`);
    }
    return { created: false, password, source: "file" };
  } catch (error) {
    if (error && typeof error === "object" && "code" in error) {
      if (error.code !== "ENOENT") throw error;
    } else {
      throw error;
    }
  }

  const password = generate();
  if (password.length < 12) {
    throw new Error("Generated local administrator password is too short.");
  }
  await mkdir(path.dirname(filePath), { mode: 0o700, recursive: true });
  await writeFile(filePath, `${password}\n`, { flag: "wx", mode: 0o600 });
  return { created: true, password, source: "file" };
}

export async function readExistingLocalAdminPassword({ filePath, override }) {
  if (override) {
    if (override.length < 12) {
      throw new Error("ADMIN_PASSWORD must contain at least 12 characters.");
    }
    return { created: false, password: override, source: "environment" };
  }
  try {
    const password = (await readFile(filePath, "utf8")).trim();
    if (password.length < 12) {
      throw new Error(`Stored local administrator password is invalid: ${filePath}`);
    }
    return { created: false, password, source: "file" };
  } catch (error) {
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      error.code === "ENOENT"
    ) {
      return null;
    }
    throw error;
  }
}

export async function chooseLocalPreparation({ initialize, verify }) {
  try {
    await verify();
    return "reuse";
  } catch (verificationError) {
    try {
      await initialize();
      return "initialized";
    } catch (initializationError) {
      throw new Error(
        `Local environment is neither verified nor empty. Run pnpm local:migrate and then pnpm local:adopt with an operator and reason. Verification: ${
          verificationError instanceof Error
            ? verificationError.message
            : "failed"
        }. Initialization: ${
          initializationError instanceof Error
            ? initializationError.message
            : "failed"
        }.`,
      );
    }
  }
}

export function createLocalEnvironment(root = repositoryRoot) {
  return {
    ...process.env,
    DATABASE_URL: "postgresql://po_flow:po_flow@127.0.0.1:5432/po_flow",
    CONTROL_ROOT: path.join(root, ".data", "control"),
    FILE_SCAN_MODE: "structure-only",
    HOST: "127.0.0.1",
    LOG_LEVEL: "debug",
    MIGRATION_MODE: "verify",
    NODE_ENV: "development",
    PORT: "8080",
    PO_FLOW_ENVIRONMENT: "local",
    PUBLIC_ORIGIN: "http://127.0.0.1:4173",
    ROLE_PREVIEW_ENABLED: "true",
    SESSION_COOKIE_SECURE: "false",
    STORAGE_ROOT: path.join(root, ".data", "storage"),
    TRUST_PROXY_CIDRS: "loopback",
    WORKER_LEASE_SECONDS: "60",
    WORKER_HEARTBEAT_MILLISECONDS: "2000",
    WORKER_HEALTH_MAX_AGE_SECONDS: "15",
    WORKER_ID: "local-worker",
    WORKER_POLL_MILLISECONDS: "1000",
  };
}

function executable(name) {
  return process.platform === "win32" ? `${name}.cmd` : name;
}

function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: repositoryRoot,
      env: options.env ?? process.env,
      stdio: options.capture ? ["ignore", "pipe", "pipe"] : "inherit",
    });
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr?.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.once("error", reject);
    child.once("exit", (code, signal) => {
      if (code === 0) {
        resolve({ stderr, stdout });
        return;
      }
      reject(
        new Error(
          `${command} ${args.join(" ")} failed${
            signal ? ` with signal ${signal}` : ` with exit code ${code}`
          }${stderr.trim() ? `: ${stderr.trim()}` : ""}`,
        ),
      );
    });
  });
}

function prefixStream(stream, label, destination) {
  let pending = "";
  stream.on("data", (chunk) => {
    pending += chunk.toString();
    const lines = pending.split(/\r?\n/);
    pending = lines.pop() ?? "";
    for (const line of lines) destination.write(`[${label}] ${line}\n`);
  });
  stream.on("end", () => {
    if (pending) destination.write(`[${label}] ${pending}\n`);
  });
}

function spawnService(label, command, args, env) {
  const child = spawn(command, args, {
    cwd: repositoryRoot,
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (child.stdout) prefixStream(child.stdout, label, process.stdout);
  if (child.stderr) prefixStream(child.stderr, label, process.stderr);
  return child;
}

export async function terminateChildren(children) {
  const running = children.filter(
    (child) => child.exitCode === null && child.signalCode === null,
  );
  if (running.length === 0) return;
  const exitPromises = running.map(
    (child) => new Promise((resolve) => child.once("exit", () => resolve())),
  );
  for (const child of running) child.kill("SIGTERM");
  let timeout;
  await Promise.race([
    Promise.all(exitPromises),
    new Promise((resolve) => {
      timeout = setTimeout(resolve, 5_000);
    }),
  ]);
  clearTimeout(timeout);
  for (const child of running) {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  }
}

async function waitForApi(children) {
  for (let attempt = 1; attempt <= 60; attempt += 1) {
    if (children.some((child) => child.exitCode !== null)) {
      throw new Error("A local service exited before the API became ready.");
    }
    try {
      const response = await fetch(
        "http://127.0.0.1:8080/api/v1/health/ready",
      );
      if (response.ok) return;
    } catch {
      // The API process is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error("The local API did not become ready within 30 seconds.");
}

async function waitForWorker(children, environment) {
  for (let attempt = 1; attempt <= 60; attempt += 1) {
    if (children.some((child) => child.exitCode !== null)) {
      throw new Error("A local service exited before the Worker became healthy.");
    }
    try {
      await run(
        executable("corepack"),
        ["pnpm", "--filter", "@po-flow/worker", "healthcheck:dev"],
        { capture: true, env: environment },
      );
      return;
    } catch {
      // The Worker has not written its first durable heartbeat yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error("The local Worker did not become healthy within 30 seconds.");
}

async function stopOnSignalOrExit(children) {
  let requestedSignal;
  const signalPromise = new Promise((resolve) => {
    const stop = (signal) => {
      requestedSignal = signal;
      resolve({ kind: "signal", signal });
    };
    process.once("SIGINT", () => stop("SIGINT"));
    process.once("SIGTERM", () => stop("SIGTERM"));
  });
  const exitPromises = children.map(
    (child, index) =>
      new Promise((resolve) => {
        child.once("exit", (code, signal) =>
          resolve({ code, index, kind: "exit", signal }),
        );
      }),
  );
  const outcome = await Promise.race([signalPromise, ...exitPromises]);
  await terminateChildren(children);
  if (outcome.kind === "exit" && !requestedSignal) {
    throw new Error(
      `Local service ${outcome.index + 1} exited unexpectedly${
        outcome.signal
          ? ` with signal ${outcome.signal}`
          : ` with exit code ${outcome.code}`
      }.`,
    );
  }
  if (requestedSignal) {
    process.stdout.write(
      `Local application processes stopped after ${requestedSignal}; PostgreSQL remains available.\n`,
    );
  }
}

async function ensureDependencies() {
  try {
    await access(path.join(repositoryRoot, "node_modules", ".pnpm"));
  } catch {
    process.stdout.write("Installing frozen workspace dependencies...\n");
    await run(executable("corepack"), [
      "pnpm",
      "install",
      "--frozen-lockfile",
    ]);
  }
}

async function localUp() {
  assertNode22();
  const { stdout: pnpmVersion } = await run(
    executable("corepack"),
    ["pnpm", "--version"],
    { capture: true },
  );
  if (pnpmVersion.trim() !== "11.18.0") {
    throw new Error(
      `pnpm 11.18.0 is required; Corepack resolved ${pnpmVersion.trim()}.`,
    );
  }
  try {
    await run(executable("docker"), ["info"], { capture: true });
  } catch {
    throw new Error(
      "Docker is installed but its daemon is unavailable. Start Docker Desktop and run pnpm local:up again.",
    );
  }
  await ensureDependencies();
  await run(executable("docker"), [
    ...composeArguments,
    "up",
    "-d",
    "--wait",
  ]);

  const localEnvironment = createLocalEnvironment();
  await mkdir(localEnvironment.CONTROL_ROOT, { mode: 0o750, recursive: true });
  const preparation = await chooseLocalPreparation({
    initialize: () =>
      run(
        executable("corepack"),
        [
          "pnpm",
          "--filter",
          "@po-flow/api",
          "environment:initialize",
          "--confirm-empty",
          "--operator",
          "local-init",
          "--reason",
          "Initialize a genuinely empty local development environment.",
        ],
        { capture: true, env: localEnvironment },
      ),
    verify: () =>
      run(
        executable("corepack"),
        ["pnpm", "--filter", "@po-flow/api", "environment:verify"],
        { capture: true, env: localEnvironment },
      ),
  });
  const passwordFile = path.join(
    repositoryRoot,
    ".data",
    "local",
    "admin-password",
  );
  const admin =
    preparation === "initialized"
      ? await ensureLocalAdminPassword({
          filePath: passwordFile,
          override: process.env.ADMIN_PASSWORD,
        })
      : await readExistingLocalAdminPassword({
          filePath: passwordFile,
          override: process.env.ADMIN_PASSWORD,
        });
  const adminUsername = process.env.ADMIN_USERNAME ?? "admin";
  if (preparation === "initialized") {
    if (!admin) throw new Error("Local administrator password is unavailable.");
    await run(
      executable("corepack"),
      [
        "pnpm",
        "--filter",
        "@po-flow/api",
        "reference-data:sync",
        "--apply",
        "--operator",
        "local-init",
        "--reason",
        "Initialize reference data for a new local development environment.",
      ],
      { env: localEnvironment },
    );
    await run(
      executable("corepack"),
      ["pnpm", "--filter", "@po-flow/api", "admin:create"],
      {
        env: {
          ...localEnvironment,
          ADMIN_DISPLAY_NAME: process.env.ADMIN_DISPLAY_NAME ?? "本地管理员",
          ADMIN_PASSWORD: admin.password,
          ADMIN_USERNAME: adminUsername,
        },
      },
    );
  }
  await run(executable("corepack"), [
    "pnpm",
    "--filter",
    "@po-flow/web",
    "build",
  ]);

  const children = [
    spawnService(
      "api",
      executable("corepack"),
      ["pnpm", "--filter", "@po-flow/api", "dev"],
      localEnvironment,
    ),
    spawnService(
      "worker",
      executable("corepack"),
      ["pnpm", "--filter", "@po-flow/worker", "dev"],
      localEnvironment,
    ),
    spawnService(
      "web",
      process.execPath,
      ["scripts/serve-local-web.mjs"],
      localEnvironment,
    ),
  ];
  try {
    await waitForApi(children);
    await waitForWorker(children, localEnvironment);
    process.stdout.write("\nLocal PO Flow is ready:\n");
    process.stdout.write("  Web:      http://127.0.0.1:4173\n");
    process.stdout.write("  API:      http://127.0.0.1:8080/api/v1\n");
    process.stdout.write(`  Username: ${adminUsername}\n`);
    process.stdout.write("  Uploads:  local structure inspection enabled\n");
    if (admin && (admin.created || admin.source === "environment")) {
      process.stdout.write(`  Password: ${admin.password}\n`);
    } else if (admin) {
      process.stdout.write(`  Password: stored in ${passwordFile}\n`);
    } else {
      process.stdout.write(
        "  Password: not stored locally; rotate it with the explicit admin:create command.\n",
      );
    }
    process.stdout.write("Press Ctrl+C to stop API, Worker, and Web.\n\n");
    await stopOnSignalOrExit(children);
  } catch (error) {
    await terminateChildren(children);
    throw error;
  }
}

async function localDown() {
  assertNode22();
  await run(executable("docker"), [...composeArguments, "down"]);
  process.stdout.write(
    "Local PostgreSQL stopped. The po-flow-postgres volume was preserved.\n",
  );
}

async function localDatabaseCommand(command, extraArguments) {
  assertNode22();
  await ensureDependencies();
  await run(executable("docker"), [
    ...composeArguments,
    "up",
    "-d",
    "--wait",
  ]);
  const environment = createLocalEnvironment();
  await mkdir(environment.CONTROL_ROOT, { mode: 0o750, recursive: true });
  if (command === "migrate") {
    await run(
      executable("corepack"),
      ["pnpm", "--filter", "@po-flow/database", "db:migrate"],
      { env: environment },
    );
    return;
  }
  await run(
    executable("corepack"),
    [
      "pnpm",
      "--filter",
      "@po-flow/api",
      command === "adopt" ? "environment:adopt" : "environment:initialize",
      command === "adopt" ? "--confirm-adopt" : "--confirm-empty",
      ...extraArguments,
    ],
    { env: environment },
  );
}

async function main() {
  const command = process.argv[2];
  if (command === "up") {
    await localUp();
    return;
  }
  if (command === "down") {
    await localDown();
    return;
  }
  if (command === "migrate" || command === "adopt" || command === "init") {
    await localDatabaseCommand(command, process.argv.slice(3));
    return;
  }
  throw new Error(
    "Usage: node scripts/local-environment.mjs <up|down|migrate|adopt|init>",
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    process.stderr.write(
      `Local environment failed: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  });
}
