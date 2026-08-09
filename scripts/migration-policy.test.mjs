import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, mkdir, readFile, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, test } from "node:test";

import {
  checkMigrationPolicy,
  classifyMigrationSql,
  evaluateReleaseCompatibility,
} from "./migration-policy.mjs";

const temporaryRoots = [];
const approval = {
  approvedAt: "2026-08-09T00:00:00.000Z",
  reason: "Fixture migration risk was explicitly reviewed for this isolated test.",
  reviewer: "migration-policy-test",
};

afterEach(async () => {
  await Promise.all(
    temporaryRoots.splice(0).map((root) => rm(root, { force: true, recursive: true })),
  );
});

async function sha256(filePath) {
  return createHash("sha256").update(await readFile(filePath)).digest("hex");
}

async function writeJson(filePath, value) {
  await writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

async function createFixture(sqlStatements = ["CREATE TABLE one (id uuid);", "CREATE TABLE two (id uuid);"]) {
  const root = await mkdtemp(path.join(tmpdir(), "migration-policy-test-"));
  temporaryRoots.push(root);
  const migrationDir = path.join(root, "packages/database/drizzle");
  const metadataDir = path.join(migrationDir, "meta");
  const infraDir = path.join(root, "infra");
  await Promise.all([
    mkdir(metadataDir, { recursive: true }),
    mkdir(infraDir, { recursive: true }),
  ]);

  const entries = [];
  const policyEntries = [];
  let previousId = "00000000-0000-0000-0000-000000000000";
  for (let index = 0; index < sqlStatements.length; index += 1) {
    const prefix = String(index).padStart(4, "0");
    const tag = `${prefix}_fixture_${index}`;
    const sqlPath = path.join(migrationDir, `${tag}.sql`);
    const snapshotPath = path.join(metadataDir, `${prefix}_snapshot.json`);
    const snapshotId = randomUUID();
    await writeFile(sqlPath, `${sqlStatements[index]}\n`, "utf8");
    await writeJson(snapshotPath, {
      dialect: "postgresql",
      id: snapshotId,
      prevId: previousId,
      version: "7",
    });
    const classification = classifyMigrationSql(sqlStatements[index]).classification;
    entries.push({ breakpoints: true, idx: index, tag, version: "7", when: index + 1 });
    policyEntries.push({
      ...(classification === "additive" ? {} : { approval }),
      classification,
      index,
      snapshotSha256: await sha256(snapshotPath),
      sqlSha256: await sha256(sqlPath),
      tag,
    });
    previousId = snapshotId;
  }
  await writeJson(path.join(metadataDir, "_journal.json"), {
    dialect: "postgresql",
    entries,
    version: "7",
  });
  const policy = { migrations: policyEntries, version: 1 };
  const last = policyEntries.at(-1);
  const release = {
    compatiblePreviousReleases: [
      {
        approval,
        maximumDatabaseSchema: last.tag,
        minimumDatabaseSchema: policyEntries[0].tag,
        releaseId: "previous-fixture",
      },
    ],
    currentSchema: last.tag,
    maximumDatabaseSchema: last.tag,
    minimumDatabaseSchema: policyEntries[0].tag,
    releaseId: "fixture-release",
    version: 1,
  };
  const policyPath = path.join(infraDir, "migration-policy.json");
  const releasePath = path.join(infraDir, "release-schema.json");
  await Promise.all([writeJson(policyPath, policy), writeJson(releasePath, release)]);
  return { metadataDir, migrationDir, policy, policyPath, release, releasePath, root };
}

test("accepts a complete immutable additive chain", async () => {
  const fixture = await createFixture();
  const result = await checkMigrationPolicy({ rootDir: fixture.root });
  assert.equal(result.status, "pass");
  assert.equal(result.migrationCount, 2);
});

test("rejects altered SQL hashes and missing snapshots", async () => {
  const altered = await createFixture();
  await writeFile(
    path.join(altered.migrationDir, "0001_fixture_1.sql"),
    "CREATE TABLE changed (id uuid);\n",
  );
  await assert.rejects(
    checkMigrationPolicy({ rootDir: altered.root }),
    /SQL hash differs from immutable policy/u,
  );

  const missing = await createFixture();
  await unlink(path.join(missing.metadataDir, "0001_snapshot.json"));
  await assert.rejects(
    checkMigrationPolicy({ rootDir: missing.root }),
    /Snapshot count differs from journal/u,
  );
});

test("rejects a broken snapshot parent chain", async () => {
  const fixture = await createFixture();
  const snapshotPath = path.join(fixture.metadataDir, "0001_snapshot.json");
  const snapshot = JSON.parse(await readFile(snapshotPath, "utf8"));
  snapshot.prevId = randomUUID();
  await writeJson(snapshotPath, snapshot);
  fixture.policy.migrations[1].snapshotSha256 = await sha256(snapshotPath);
  await writeJson(fixture.policyPath, fixture.policy);
  await assert.rejects(
    checkMigrationPolicy({ rootDir: fixture.root }),
    /snapshot parent chain is broken/u,
  );
});

test("classifies additive, review-required, and destructive SQL fail closed", () => {
  assert.equal(
    classifyMigrationSql('ALTER TABLE "items" ADD COLUMN "name" text;').classification,
    "additive",
  );
  assert.equal(
    classifyMigrationSql('UPDATE "items" SET "name" = \'x\' WHERE "name" IS NULL;')
      .classification,
    "review-required",
  );
  for (const sql of [
    'DROP TABLE "items";',
    'TRUNCATE "items";',
    'ALTER TABLE "items" DROP COLUMN "name";',
    'DELETE FROM "items";',
  ]) {
    assert.equal(classifyMigrationSql(sql).classification, "destructive");
  }
});

test("requires approval metadata for every non-additive migration", async () => {
  const fixture = await createFixture([
    "CREATE TABLE one (id uuid);",
    'UPDATE "one" SET "id" = gen_random_uuid();',
  ]);
  delete fixture.policy.migrations[1].approval;
  await writeJson(fixture.policyPath, fixture.policy);
  await assert.rejects(
    checkMigrationPolicy({ rootDir: fixture.root }),
    /requires explicit risk approval metadata/u,
  );
});

test("rejects inconsistent release compatibility ranges", async () => {
  const fixture = await createFixture();
  fixture.release.minimumDatabaseSchema = "0001_fixture_1";
  fixture.release.currentSchema = "0000_fixture_0";
  await writeJson(fixture.releasePath, fixture.release);
  await assert.rejects(
    checkMigrationPolicy({ rootDir: fixture.root }),
    /compatibility range is inconsistent/u,
  );
});

test("preflight permits compatible rollback and blocks incompatible targets or hashes", () => {
  const knownMigrations = [
    { sqlSha256: "a".repeat(64), tag: "0019_fixture" },
    { sqlSha256: "b".repeat(64), tag: "0020_fixture" },
  ];
  const currentRelease = { releaseId: "current" };
  const compatibleTarget = {
    maximumDatabaseSchema: "0020_fixture",
    minimumDatabaseSchema: "0019_fixture",
    releaseId: "previous",
  };
  assert.equal(
    evaluateReleaseCompatibility({
      appliedMigrations: knownMigrations,
      currentRelease,
      knownMigrations,
      targetRelease: compatibleTarget,
    }).status,
    "pass",
  );
  assert.equal(
    evaluateReleaseCompatibility({
      appliedMigrations: knownMigrations.slice(0, 1),
      currentRelease,
      knownMigrations,
      targetRelease: {
        ...compatibleTarget,
        minimumDatabaseSchema: "0020_fixture",
      },
    }).status,
    "blocked",
  );
  assert.throws(
    () =>
      evaluateReleaseCompatibility({
        appliedMigrations: [{ sqlSha256: "c".repeat(64), tag: "0019_fixture" }],
        currentRelease,
        knownMigrations,
        targetRelease: compatibleTarget,
      }),
    /differs from immutable policy/u,
  );
});
