import assert from "node:assert/strict";
import test from "node:test";

import {
  packageManagerInvocation,
  unhandledAdvisories,
} from "./security-audit.mjs";

const advisory = {
  github_advisory_id: "GHSA-example",
  module_name: "fixture",
  severity: "high",
  title: "Fixture advisory",
};

test("rejects a new moderate-or-higher advisory", () => {
  assert.deepEqual(
    unhandledAdvisories({ advisories: { 1: advisory } }),
    [advisory],
  );
});

test("accepts only an exact exception before its review date", () => {
  const options = {
    exceptions: [
      { githubAdvisoryId: "GHSA-example", reviewOn: "2026-09-01" },
    ],
    today: new Date("2026-08-09T00:00:00.000Z"),
  };
  assert.deepEqual(
    unhandledAdvisories({ advisories: { 1: advisory } }, options),
    [],
  );
  assert.deepEqual(
    unhandledAdvisories(
      { advisories: { 1: advisory } },
      { ...options, today: new Date("2026-09-02T00:00:00.000Z") },
    ),
    [advisory],
  );
});

test("does not fail below the configured severity threshold", () => {
  assert.deepEqual(
    unhandledAdvisories({
      advisories: { 1: { ...advisory, severity: "low" } },
    }),
    [],
  );
});

test("uses the current Node process to launch pnpm on Windows", () => {
  assert.deepEqual(
    packageManagerInvocation({
      platform: "win32",
      npmExecPath: "C:/tools/pnpm.cjs",
      nodeExecutable: "C:/node/node.exe",
    }),
    {
      args: ["C:/tools/pnpm.cjs"],
      command: "C:/node/node.exe",
    },
  );
  assert.deepEqual(packageManagerInvocation({ platform: "linux" }), {
    args: [],
    command: "pnpm",
  });
});
