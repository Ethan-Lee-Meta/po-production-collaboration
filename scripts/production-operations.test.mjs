import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));
const library = `${repositoryRoot}/infra/scripts/lib/production-operations.sh`;

test("production operation text validation rejects JSON and line injection", () => {
  const safe = spawnSync(
    "bash",
    ["-c", 'source "$1"; po_validate_operation_text "$2" reason', "test", library, "scheduled verified backup"],
    { encoding: "utf8" },
  );
  assert.equal(safe.status, 0, safe.stderr);

  for (const unsafe of ['contains " quote', "first\nsecond", "contains \\ slash"]) {
    const result = spawnSync(
      "bash",
      ["-c", 'source "$1"; po_validate_operation_text "$2" reason', "test", library, unsafe],
      { encoding: "utf8" },
    );
    assert.notEqual(result.status, 0);
  }
});

test("backup orchestration excludes runtime credentials and publishes atomically", async () => {
  const backup = await readFile(
    `${repositoryRoot}/infra/scripts/backup.sh`,
    "utf8",
  );
  for (const table of [
    "sessions",
    "login_throttle_buckets",
    "jobs",
    "worker_heartbeats",
    "idempotency_records",
  ]) {
    assert.match(backup, new RegExp(`--exclude-table-data=public\\.${table}`));
  }
  assert.match(backup, /temporary_directory=.*\.tmp/);
  assert.match(backup, /mv "\$temporary_directory" "\$destination"/);
  assert.match(backup, /po_wait_for_drain/);
});

test("verification refuses incomplete sets and unsafe storage archives", async () => {
  const verification = await readFile(
    `${repositoryRoot}/infra/scripts/verify-backup.sh`,
    "utf8",
  );
  assert.match(verification, /manifest\.json gate-report\.json SHA256SUMS/);
  assert.match(verification, /storage archive contains path traversal/);
  assert.match(verification, /checksum catalog contains missing or unexpected entries/);
});
