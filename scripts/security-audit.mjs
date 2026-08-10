#!/usr/bin/env node

import { spawn } from "node:child_process";
import process from "node:process";

export const severityRank = {
  info: 0,
  low: 1,
  moderate: 2,
  high: 3,
  critical: 4,
};

export function unhandledAdvisories(report, options = {}) {
  const minimumSeverity = options.minimumSeverity ?? "moderate";
  const minimumRank = severityRank[minimumSeverity];
  if (minimumRank === undefined) throw new Error("Unknown severity threshold");
  const exceptions = options.exceptions ?? [];
  const today = options.today ?? new Date();
  return Object.values(report.advisories ?? {}).filter((advisory) => {
    if ((severityRank[advisory.severity] ?? Number.POSITIVE_INFINITY) < minimumRank) {
      return false;
    }
    const exception = exceptions.find(
      (candidate) => candidate.githubAdvisoryId === advisory.github_advisory_id,
    );
    if (!exception) return true;
    const reviewOn = new Date(`${exception.reviewOn}T00:00:00.000Z`);
    return Number.isNaN(reviewOn.getTime()) || reviewOn < today;
  });
}

export function packageManagerInvocation(options = {}) {
  const platform = options.platform ?? process.platform;
  if (platform !== "win32") return { args: [], command: "pnpm" };
  const npmExecPath = options.npmExecPath ?? process.env.npm_execpath;
  if (!npmExecPath) {
    throw new Error("Windows dependency audit requires npm_execpath.");
  }
  return {
    args: [npmExecPath],
    command: options.nodeExecutable ?? process.execPath,
  };
}

function runAudit(productionOnly) {
  return new Promise((resolve, reject) => {
    const invocation = packageManagerInvocation();
    const child = spawn(
      invocation.command,
      [
        ...invocation.args,
        "audit",
        ...(productionOnly ? ["--prod"] : []),
        "--json",
      ],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.once("error", reject);
    child.once("exit", (code) => {
      try {
        const report = JSON.parse(stdout);
        resolve({ code, report, stderr });
      } catch {
        reject(new Error(`pnpm audit did not return JSON: ${stderr.trim()}`));
      }
    });
  });
}

if (process.argv[1]?.endsWith("security-audit.mjs")) {
  const productionOnly = process.argv.includes("--prod");
  const { report } = await runAudit(productionOnly);
  const unhandled = unhandledAdvisories(report);
  if (unhandled.length > 0) {
    for (const advisory of unhandled) {
      process.stderr.write(
        `${advisory.severity}: ${advisory.github_advisory_id} ${advisory.module_name} - ${advisory.title}\n`,
      );
    }
    process.exitCode = 1;
  } else {
    process.stdout.write(
      `Dependency audit passed (${productionOnly ? "production" : "full workspace"}).\n`,
    );
  }
}
