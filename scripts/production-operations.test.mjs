import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));
const library = path.join(
  repositoryRoot,
  "infra",
  "scripts",
  "lib",
  "production-operations.sh",
);

function toBashPath(filePath) {
  if (process.platform !== "win32") return filePath;
  const result = spawnSync("wsl.exe", ["-e", "wslpath", "-a", filePath], {
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

function spawnBash(args) {
  return process.platform === "win32"
    ? spawnSync("wsl.exe", ["-e", "bash", ...args], { encoding: "utf8" })
    : spawnSync("bash", args, { encoding: "utf8" });
}

test("production operation text validation rejects JSON and line injection", () => {
  const bashLibrary = toBashPath(library);
  const safe = spawnBash([
    "-c",
    'source "$1"; po_validate_operation_text "$2" reason',
    "test",
    bashLibrary,
    "scheduled verified backup",
  ]);
  assert.equal(safe.status, 0, safe.stderr);

  for (const unsafe of ['contains " quote', "first\nsecond", "contains \\ slash"]) {
    const result = spawnBash(
      ["-c", 'source "$1"; po_validate_operation_text "$2" reason', "test", bashLibrary, unsafe],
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

test("portable export is age-encrypted without a plaintext archive", async () => {
  const exportScript = await readFile(
    `${repositoryRoot}/infra/scripts/export-backup.sh`,
    "utf8",
  );
  assert.match(exportScript, /PO_FLOW_AGE_RECIPIENT/);
  assert.match(exportScript, /tar --create --file=-/);
  assert.match(exportScript, /age --recipient/);
  assert.doesNotMatch(exportScript, /\.tar[^.a-zA-Z_-]/);
});

test("portable import refuses in-place production restore and requires an empty target", async () => {
  const [importScript, operationLibrary] = await Promise.all([
    readFile(`${repositoryRoot}/infra/scripts/import-backup.sh`, "utf8"),
    readFile(library, "utf8"),
  ]);
  assert.match(importScript, /--confirm-empty/);
  assert.match(operationLibrary, /import database target is not empty/);
  assert.match(operationLibrary, /import target directory is not empty/);
  assert.match(importScript, /target_postgres.*!=.*production_postgres/);
  assert.match(importScript, /age --decrypt --identity/);
  assert.match(importScript, /sanitize-restored-runtime\.js --backup-id/);
  assert.match(importScript, /po_create_maintenance_marker/);
  assert.match(importScript, /po_remove_maintenance_marker/);
  assert.match(importScript, /po_assert_empty_import_target/);
});

test("recovery evidence injects every backup corruption and portability failure", async () => {
  const evidence = await readFile(
    `${repositoryRoot}/infra/scripts/ci-recovery-evidence.sh`,
    "utf8",
  );
  for (const marker of [
    "tampered checksum fixture was accepted",
    "corrupt PostgreSQL dump fixture was accepted",
    "missing referenced storage fixture was accepted",
    "mismatched environment identity fixture was accepted",
    "nonempty import directory fixture was accepted",
    "nonempty import database fixture was accepted",
    "wrong age identity fixture decrypted the portable backup",
    "stale restore receipt fixture was accepted",
    "restored target retained excluded runtime rows",
    "restored durable row counts differ from the source",
  ]) {
    assert.match(evidence, new RegExp(marker));
  }
});

test("restore rehearsal verifies the backup before migrating only the isolated database", async () => {
  const [rehearsal, verifier] = await Promise.all([
    readFile(`${repositoryRoot}/infra/scripts/restore-rehearsal.sh`, "utf8"),
    readFile(
      `${repositoryRoot}/apps/api/src/cli/verify-restored-backup.ts`,
      "utf8",
    ),
  ]);
  const orderedMarkers = [
    "pg_restore --exit-on-error",
    "--schema-mode backup",
    "restored backup retained excluded runtime state",
    "node node_modules/@po-flow/database/dist/migrate.js",
    "--schema-mode upgraded",
    "record-rehearsal",
  ];
  let previous = -1;
  for (const marker of orderedMarkers) {
    const index = rehearsal.indexOf(marker, previous + 1);
    assert.ok(
      index > previous,
      `missing or out-of-order restore rehearsal gate: ${marker}`,
    );
    previous = index;
  }
  assert.match(rehearsal, /--network "container:\$rehearsal_container"/);
  assert.match(verifier, /requireCurrent: false/);
  assert.match(verifier, /minimumSupportedTag: manifest\.schemaHead/);
  assert.match(verifier, /maximumSupportedTag: manifest\.schemaHead/);
});
test("deployment gates run in fail-closed order", async () => {
  const deployment = await readFile(
    `${repositoryRoot}/infra/scripts/deploy.sh`,
    "utf8",
  );
  const orderedMarkers = [
    "run_release_preflight \"$current_manifest\"",
    "po_create_maintenance_marker",
    "po_wait_for_drain",
    'bash "$release_directory/infra/scripts/backup.sh"',
    'bash "$release_directory/infra/scripts/restore-rehearsal.sh"',
    "po_verify_restore_receipt",
    "node node_modules/@po-flow/database/dist/migrate.js",
    'up -d api',
    'bash "$release_directory/infra/scripts/health-check.sh"',
    'node dist/cli/record-production-operation.js',
    'po_remove_maintenance_marker "$maintenance_operation_id"',
  ];
  let previous = -1;
  for (const marker of orderedMarkers) {
    const index = deployment.indexOf(marker, previous + 1);
    assert.ok(index > previous, `missing or out-of-order deploy gate: ${marker}`);
    previous = index;
  }
  assert.match(deployment, /po_acquire_lock/);
  assert.match(deployment, /Rollback refused.*Maintenance remains enabled/);
  assert.match(deployment, /Database migrations were retained/);
});

test("production environment preparation separates empty initialization from backed-up adoption", async () => {
  const preparation = await readFile(
    `${repositoryRoot}/infra/scripts/prepare-environment.sh`,
    "utf8",
  );
  assert.match(preparation, /initialize\|adopt/);
  assert.match(preparation, /CONFIRM_EXISTING_ENVIRONMENT_BACKUP/);
  assert.match(preparation, /initialize-environment\.js/);
  assert.match(preparation, /adopt-environment\.js/);
  assert.match(preparation, /verify-environment\.js/);
  assert.match(preparation, /image revision does not match/);
  assert.match(preparation, /raw database components/);
  assert.doesNotMatch(preparation, /reference-data:sync/);
  assert.doesNotMatch(preparation, /admin:create/);
});

test("CI bounds public image pulls so retries cannot hang forever", async () => {
  const workflow = await readFile(
    `${repositoryRoot}/.github/workflows/ci.yml`,
    "utf8",
  );
  const boundedPulls = workflow.match(
    /timeout --signal=TERM --kill-after=15s 180 \\\n\s+docker pull "\$image_ref"/g,
  );
  assert.equal(boundedPulls?.length, 2);
});

test("production deploy bundles Linux x64 native dependencies", async () => {
  const preparation = await readFile(
    `${repositoryRoot}/infra/scripts/prepare-pnpm-bootstrap-image.sh`,
    "utf8",
  );
  const targetFlags = preparation.match(/--cpu x64 --os linux/g);
  assert.equal(targetFlags?.length, 2);
});

test("public web verification waits for the target release after Nginx reload", async () => {
  const deployment = await readFile(
    `${repositoryRoot}/infra/scripts/deploy.sh`,
    "utf8",
  );
  const verification = deployment.slice(
    deployment.indexOf("verify_public_web()"),
    deployment.indexOf('export APP_IMAGE="$image_tag"'),
  );
  const retryEnd = verification.indexOf("  done");
  assert.ok(retryEnd > 0);
  for (const marker of [
    "public_web_ready=false",
    "id=\"app\"",
    "id=\"translation-app\"",
    "$release_sha",
    "public_web_ready=true",
  ]) {
    const index = verification.indexOf(marker);
    assert.ok(index >= 0 && index < retryEnd, `marker is not retried: ${marker}`);
  }
  assert.match(verification, /Public web did not switch to the target release in time/);
});

test("Nginx keeps the public company portal separate from the workspace", async () => {
  const nginx = await readFile(
    `${repositoryRoot}/infra/nginx/po-flow.conf`,
    "utf8",
  );
  assert.match(nginx, /location = \/ \{[\s\S]*root \/var\/www\/jianyi-icp;/);
  assert.match(nginx, /location = \/portal\.css \{/);
  assert.match(nginx, /location = \/system \{[\s\S]*return 308 \/system\//);
});
