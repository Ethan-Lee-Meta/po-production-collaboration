import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

const ZERO_UUID = "00000000-0000-0000-0000-000000000000";
const SHA256 = /^[0-9a-f]{64}$/;
const TAG = /^\d{4}_[a-z0-9_]+$/;

function invariant(condition, message) {
  if (!condition) throw new Error(message);
}

async function readJson(filePath) {
  return JSON.parse(await readFile(filePath, "utf8"));
}

async function sha256File(filePath) {
  return createHash("sha256").update(await readFile(filePath)).digest("hex");
}

function statements(sql) {
  return sql
    .split(/-->\s*statement-breakpoint|;/u)
    .map((statement) => statement.replace(/--.*$/gmu, " ").trim())
    .filter(Boolean);
}

export function classifyMigrationSql(sql) {
  const findings = [];
  let classification = "additive";
  const raise = (next, statement, reason) => {
    if (next === "destructive" || classification === "additive") {
      classification = next;
    }
    findings.push({ reason, statement: statement.slice(0, 180) });
  };

  for (const statement of statements(sql)) {
    const normalized = statement.replace(/\s+/gu, " ").trim();
    if (/^TRUNCATE\b/iu.test(normalized)) {
      raise("destructive", normalized, "TRUNCATE removes durable rows");
    } else if (/^DROP\s+TABLE\b/iu.test(normalized)) {
      raise("destructive", normalized, "DROP TABLE removes durable schema and rows");
    } else if (
      /^ALTER\s+TABLE\b[\s\S]*\bDROP\s+COLUMN\b/iu.test(normalized)
    ) {
      raise("destructive", normalized, "DROP COLUMN removes durable fields");
    } else if (/^DELETE\s+FROM\b/iu.test(normalized)) {
      raise(
        /\bWHERE\b/iu.test(normalized) ? "review-required" : "destructive",
        normalized,
        /\bWHERE\b/iu.test(normalized)
          ? "DELETE rewrites durable rows"
          : "Unqualified DELETE removes all rows",
      );
    } else if (/^UPDATE\b/iu.test(normalized)) {
      raise("review-required", normalized, "UPDATE rewrites existing rows");
    } else if (
      /^DROP\s+(INDEX|TYPE|VIEW|SCHEMA)\b/iu.test(normalized) ||
      /^ALTER\s+TABLE\b[\s\S]*\b(DROP\s+CONSTRAINT|DROP\s+NOT\s+NULL|RENAME)\b/iu.test(
        normalized,
      )
    ) {
      raise("review-required", normalized, "Schema relaxation/removal requires review");
    } else if (/^(DROP|TRUNCATE|DELETE|UPDATE)\b/iu.test(normalized)) {
      raise("destructive", normalized, "Unknown destructive syntax fails closed");
    }
  }

  return { classification, findings };
}

function validateApproval(entry) {
  invariant(
    entry.approval && typeof entry.approval === "object",
    `${entry.tag} requires explicit risk approval metadata.`,
  );
  invariant(
    typeof entry.approval.approvedAt === "string" &&
      !Number.isNaN(Date.parse(entry.approval.approvedAt)),
    `${entry.tag} approval timestamp is invalid.`,
  );
  invariant(
    typeof entry.approval.reviewer === "string" &&
      entry.approval.reviewer.length >= 3 &&
      entry.approval.reviewer.length <= 120,
    `${entry.tag} approval reviewer is invalid.`,
  );
  invariant(
    typeof entry.approval.reason === "string" &&
      entry.approval.reason.length >= 12 &&
      entry.approval.reason.length <= 500,
    `${entry.tag} approval reason is invalid.`,
  );
}

function validateReleaseManifest(release, knownTags) {
  invariant(release?.version === 1, "Release schema manifest version is unsupported.");
  invariant(
    typeof release.releaseId === "string" && /^[a-z0-9][a-z0-9._-]{2,79}$/u.test(release.releaseId),
    "Release ID is invalid.",
  );
  for (const key of [
    "currentSchema",
    "minimumDatabaseSchema",
    "maximumDatabaseSchema",
  ]) {
    invariant(knownTags.has(release[key]), `Release ${key} is not in migration policy.`);
  }
  const indexOf = (tag) => knownTags.get(tag);
  invariant(
    indexOf(release.minimumDatabaseSchema) <= indexOf(release.currentSchema) &&
      indexOf(release.currentSchema) <= indexOf(release.maximumDatabaseSchema),
    "Release database compatibility range is inconsistent.",
  );
  invariant(
    Array.isArray(release.compatiblePreviousReleases),
    "Release previous compatibility reviews are required.",
  );
  for (const review of release.compatiblePreviousReleases) {
    invariant(
      typeof review.releaseId === "string" && review.releaseId.length >= 3,
      "Previous release ID is invalid.",
    );
    invariant(
      knownTags.has(review.minimumDatabaseSchema) &&
        knownTags.has(review.maximumDatabaseSchema) &&
        indexOf(review.minimumDatabaseSchema) <= indexOf(review.maximumDatabaseSchema),
      `Previous release ${review.releaseId} has an invalid database range.`,
    );
    validateApproval({ approval: review.approval, tag: review.releaseId });
  }
}

export async function checkMigrationPolicy({
  rootDir,
  policyPath = path.join(rootDir, "infra/migration-policy.json"),
  releasePath = path.join(rootDir, "infra/release-schema.json"),
} = {}) {
  invariant(rootDir, "Repository root is required.");
  const migrationsDir = path.join(rootDir, "packages/database/drizzle");
  const metadataDir = path.join(migrationsDir, "meta");
  const [policy, release, journal, migrationNames, metadataNames] = await Promise.all([
    readJson(policyPath),
    readJson(releasePath),
    readJson(path.join(metadataDir, "_journal.json")),
    readdir(migrationsDir),
    readdir(metadataDir),
  ]);

  invariant(policy?.version === 1, "Migration policy version is unsupported.");
  invariant(Array.isArray(policy.migrations), "Migration policy entries are required.");
  invariant(journal?.version === "7" && journal?.dialect === "postgresql", "Drizzle journal is unsupported.");
  invariant(Array.isArray(journal.entries), "Drizzle journal entries are missing.");
  invariant(
    policy.migrations.length === journal.entries.length,
    "Migration policy and journal lengths differ.",
  );

  const sqlFiles = migrationNames.filter((name) => name.endsWith(".sql")).sort();
  const snapshotFiles = metadataNames
    .filter((name) => /^\d{4}_snapshot\.json$/u.test(name))
    .sort();
  invariant(sqlFiles.length === journal.entries.length, "SQL migration count differs from journal.");
  invariant(snapshotFiles.length === journal.entries.length, "Snapshot count differs from journal.");

  let previousSnapshotId = ZERO_UUID;
  const checked = [];
  for (let index = 0; index < journal.entries.length; index += 1) {
    const journalEntry = journal.entries[index];
    const policyEntry = policy.migrations[index];
    invariant(journalEntry.idx === index, `Journal index ${index} is not contiguous.`);
    invariant(TAG.test(journalEntry.tag), `Journal tag ${index} is invalid.`);
    invariant(policyEntry.index === index, `Policy index ${index} is not contiguous.`);
    invariant(policyEntry.tag === journalEntry.tag, `Policy tag ${index} differs from journal.`);
    const expectedSql = `${journalEntry.tag}.sql`;
    const expectedSnapshot = `${String(index).padStart(4, "0")}_snapshot.json`;
    invariant(sqlFiles[index] === expectedSql, `Migration SQL ${index} is missing or renamed.`);
    invariant(snapshotFiles[index] === expectedSnapshot, `Migration snapshot ${index} is missing or renamed.`);

    const [actualSqlHash, actualSnapshotHash, sql, snapshot] = await Promise.all([
      sha256File(path.join(migrationsDir, expectedSql)),
      sha256File(path.join(metadataDir, expectedSnapshot)),
      readFile(path.join(migrationsDir, expectedSql), "utf8"),
      readJson(path.join(metadataDir, expectedSnapshot)),
    ]);
    invariant(SHA256.test(policyEntry.sqlSha256), `${journalEntry.tag} SQL policy hash is invalid.`);
    invariant(SHA256.test(policyEntry.snapshotSha256), `${journalEntry.tag} snapshot policy hash is invalid.`);
    invariant(actualSqlHash === policyEntry.sqlSha256, `${journalEntry.tag} SQL hash differs from immutable policy.`);
    invariant(
      actualSnapshotHash === policyEntry.snapshotSha256,
      `${journalEntry.tag} snapshot hash differs from immutable policy.`,
    );
    invariant(snapshot.prevId === previousSnapshotId, `${journalEntry.tag} snapshot parent chain is broken.`);
    invariant(typeof snapshot.id === "string" && snapshot.id !== previousSnapshotId, `${journalEntry.tag} snapshot ID is invalid.`);
    previousSnapshotId = snapshot.id;

    const analysis = classifyMigrationSql(sql);
    invariant(
      policyEntry.classification === analysis.classification,
      `${journalEntry.tag} classification must be ${analysis.classification}.`,
    );
    if (analysis.classification !== "additive") validateApproval(policyEntry);
    checked.push({
      classification: analysis.classification,
      sqlSha256: actualSqlHash,
      tag: journalEntry.tag,
    });
  }

  const knownTags = new Map(checked.map((entry, index) => [entry.tag, index]));
  validateReleaseManifest(release, knownTags);
  invariant(
    release.currentSchema === checked.at(-1)?.tag,
    "Current release schema must equal the migration head.",
  );
  return {
    currentSchema: release.currentSchema,
    migrationCount: checked.length,
    migrations: checked,
    releaseId: release.releaseId,
    status: "pass",
  };
}

export function evaluateReleaseCompatibility({
  appliedMigrations,
  currentRelease,
  knownMigrations,
  targetRelease,
}) {
  invariant(Array.isArray(appliedMigrations) && appliedMigrations.length > 0, "Applied migrations are required.");
  if (knownMigrations) {
    invariant(
      appliedMigrations.length <= knownMigrations.length,
      "Database contains migrations unknown to this release.",
    );
    for (let index = 0; index < appliedMigrations.length; index += 1) {
      invariant(
        appliedMigrations[index]?.tag === knownMigrations[index]?.tag &&
          appliedMigrations[index]?.sqlSha256 === knownMigrations[index]?.sqlSha256,
        `Applied migration ${index} differs from immutable policy.`,
      );
    }
  }
  const head = appliedMigrations.at(-1);
  invariant(head && TAG.test(head.tag) && SHA256.test(head.sqlSha256), "Applied migration head is invalid.");
  const schemaIndex = (tag) => Number.parseInt(tag.slice(0, 4), 10);
  const targetMinimum = schemaIndex(targetRelease.minimumDatabaseSchema);
  const targetMaximum = schemaIndex(targetRelease.maximumDatabaseSchema);
  const headIndex = schemaIndex(head.tag);
  const compatible =
    targetMinimum >= 0 && targetMaximum >= targetMinimum && headIndex >= targetMinimum && headIndex <= targetMaximum;
  return {
    checks: [
      {
        code: "database_schema_supported",
        status: compatible ? "pass" : "blocked",
      },
    ],
    currentRelease: currentRelease.releaseId,
    databaseSchema: head.tag,
    direction:
      currentRelease.releaseId === targetRelease.releaseId ? "same" : "change",
    status: compatible ? "pass" : "blocked",
    targetRelease: targetRelease.releaseId,
  };
}

function parseArguments(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index];
    if (!key?.startsWith("--")) throw new Error(`Unexpected argument: ${key}`);
    if (key === "--preflight") {
      options.preflight = true;
      continue;
    }
    const value = argv[index + 1];
    if (!value || value.startsWith("--")) throw new Error(`${key} requires a value.`);
    options[key.slice(2)] = value;
    index += 1;
  }
  return options;
}

async function main() {
  const options = parseArguments(process.argv.slice(2));
  const rootDir = path.resolve(options.root ?? process.cwd());
  if (options.preflight) {
    for (const required of ["applied", "current-release", "target-release"]) {
      invariant(options[required], `--${required} is required for preflight.`);
    }
    const [policyReport, appliedMigrations, currentRelease, targetRelease] = await Promise.all([
      checkMigrationPolicy({ rootDir }),
      readJson(path.resolve(options.applied)),
      readJson(path.resolve(options["current-release"])),
      readJson(path.resolve(options["target-release"])),
    ]);
    const knownTags = new Map(
      policyReport.migrations.map((migration, index) => [migration.tag, index]),
    );
    validateReleaseManifest(currentRelease, knownTags);
    validateReleaseManifest(targetRelease, knownTags);
    const report = evaluateReleaseCompatibility({
      appliedMigrations,
      currentRelease,
      knownMigrations: policyReport.migrations,
      targetRelease,
    });
    process.stdout.write(`${JSON.stringify(report)}\n`);
    if (report.status !== "pass") process.exitCode = 1;
    return;
  }
  const report = await checkMigrationPolicy({ rootDir });
  process.stdout.write(`${JSON.stringify(report)}\n`);
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : "Migration policy check failed."}\n`);
    process.exitCode = 1;
  });
}
