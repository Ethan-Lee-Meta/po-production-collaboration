import { randomUUID } from "node:crypto";
import {
  chmod,
  lstat,
  mkdtemp,
  readFile,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import {
  type BackupCatalog,
  type BackupManifest,
  backupCatalogSchema,
  backupManifestSchema,
  type EnvironmentIdentity,
  environmentIdentitySchema,
  finalizeGateReport,
  gateReportHash,
  type MaintenanceState,
  OperationsFileError,
  readBackupCatalog,
  readEnvironmentIdentity,
  readGateReport,
  readMaintenanceState,
  readMaintenanceStateIfPresent,
  readRestoreReceipt,
  readValidatedJson,
  sanitizeReportText,
  sanitizeReportValue,
  writeBackupCatalog,
  writeEnvironmentIdentity,
  writeGateReport,
  writeMaintenanceState,
  writeRestoreReceipt,
  writeValidatedJson,
} from "./index.js";

async function temporaryRoot(label: string): Promise<string> {
  return mkdtemp(path.join(tmpdir(), `po-flow-${label}-`));
}

const identity: EnvironmentIdentity = {
  createdAt: "2026-08-09T12:00:00.000Z",
  environment: "production",
  instanceId: "10000000-0000-4000-8000-000000000001",
  version: 1,
};

const maintenance: MaintenanceState = {
  environment: "production",
  instanceId: identity.instanceId,
  mode: "read-only",
  operationId: "20000000-0000-4000-8000-000000000001",
  operator: "release-operator",
  reason: "verified deployment",
  startedAt: "2026-08-09T12:01:00.000Z",
  targetRelease: "8011fc9772e23bd03b5df533735de61efed80d29",
  version: 1,
};

const manifest: BackupManifest = {
  archivedFileCount: 3,
  backupId: "20260809T120100Z-deadbeef",
  createdAt: "2026-08-09T12:01:00.000Z",
  durableData: {
    auditEventCount: 53,
    publicTableCount: 24,
    referencedFileCount: 2,
    tableCounts: { audit_events: 53, users: 8 },
    userCount: 8,
  },
  environment: "production",
  excludedTableData: [
    "idempotency_records",
    "jobs",
    "login_throttle_buckets",
    "sessions",
    "worker_heartbeats",
  ],
  instanceId: identity.instanceId,
  migrations: [
    {
      createdAt: 1_754_694_400_000,
      sqlSha256: "a".repeat(64),
      tag: "0020_production_operations",
    },
  ],
  referencedStorageKeys: ["documents/a.pdf", "source/b.xlsx"],
  release: "8011fc9772e23bd03b5df533735de61efed80d29",
  schemaHead: "0020_production_operations",
  version: 1,
};

function catalog(): BackupCatalog {
  return {
    environment: "production",
    lastGate: {
      completedAt: "2026-08-09T12:10:00.000Z",
      operation: "backup",
      operationId: maintenance.operationId,
      status: "succeeded",
    },
    latestBackup: {
      archivedFileCount: 12,
      backupId: "20260809T120100Z-deadbeef",
      consistent: true,
      createdAt: "2026-08-09T12:01:00.000Z",
      durableAuditCount: 53,
      instanceId: identity.instanceId,
      publicTableCount: 24,
      referencedFileCount: 12,
      release: "8011fc9772e23bd03b5df533735de61efed80d29",
      schemaHead: "0020_production_operations",
      userCount: 8,
      verifiedAt: "2026-08-09T12:04:00.000Z",
    },
    latestRehearsal: {
      backupId: "20260809T120100Z-deadbeef",
      completedAt: "2026-08-09T12:09:00.000Z",
      expiresAt: "2026-08-16T12:09:00.000Z",
      reportHash: "a".repeat(64),
      status: "passed",
    },
    maintenance: {
      active: false,
      operationId: null,
      startedAt: null,
    },
    updatedAt: "2026-08-09T12:10:00.000Z",
    version: 1,
  };
}

describe("secure operations JSON files", () => {
  it("rejects inconsistent backup manifests and expiring restore receipts", async () => {
    expect(backupManifestSchema.safeParse(manifest).success).toBe(true);
    expect(
      backupManifestSchema.safeParse({
        ...manifest,
        referencedStorageKeys: ["source/b.xlsx", "documents/a.pdf"],
      }).success,
    ).toBe(false);
    expect(
      backupManifestSchema.safeParse({
        ...manifest,
        durableData: { ...manifest.durableData, referencedFileCount: 1 },
      }).success,
    ).toBe(false);

    const root = await temporaryRoot("restore-receipt");
    const receipt = {
      backupId: manifest.backupId,
      completedAt: "2026-08-09T12:09:00.000Z",
      environment: manifest.environment,
      expiresAt: "2026-08-16T12:09:00.000Z",
      instanceId: manifest.instanceId,
      manifestHash: "b".repeat(64),
      operationId: maintenance.operationId,
      reportHash: "c".repeat(64),
      schemaHead: manifest.schemaHead,
      status: "passed" as const,
      verifierRelease: manifest.release,
      version: 1 as const,
    };
    await writeRestoreReceipt(root, receipt);
    await expect(readRestoreReceipt(root, manifest.backupId)).resolves.toEqual(
      receipt,
    );
    await expect(
      writeRestoreReceipt(root, {
        ...receipt,
        expiresAt: "2026-08-08T12:09:00.000Z",
      }),
    ).rejects.toThrow("invalid operations data");
  });

  it("atomically writes and reads a strict environment identity", async () => {
    const root = await temporaryRoot("identity");
    await writeEnvironmentIdentity(root, identity);

    await expect(readEnvironmentIdentity(root)).resolves.toEqual(identity);
    const filePath = path.join(root, ".po-flow-identity.json");
    if (process.platform !== "win32") {
      expect((await lstat(filePath)).mode & 0o777).toBe(0o640);
    }
    expect((await readFile(filePath, "utf8")).endsWith("\n")).toBe(true);
  });

  it("rejects unknown fields and malformed environment names", () => {
    expect(
      environmentIdentitySchema.safeParse({ ...identity, extra: true }).success,
    ).toBe(false);
    expect(
      environmentIdentitySchema.safeParse({
        ...identity,
        environment: "../production",
      }).success,
    ).toBe(false);
  });

  it("rejects traversal, symbolic links, invalid JSON, and oversized input", async () => {
    const root = await temporaryRoot("unsafe-files");
    const schema = z.object({ value: z.string() }).strict();
    await expect(
      writeValidatedJson({
        relativePath: "../escape.json",
        root,
        schema,
        value: { value: "unsafe" },
      }),
    ).rejects.toBeInstanceOf(OperationsFileError);

    if (process.platform !== "win32") {
      const outside = path.join(await temporaryRoot("outside"), "target.json");
      await writeFile(outside, '{"value":"outside"}\n', "utf8");
      await symlink(outside, path.join(root, "linked.json"));
      await expect(
        readValidatedJson({ relativePath: "linked.json", root, schema }),
      ).rejects.toBeInstanceOf(OperationsFileError);
    }

    await writeFile(path.join(root, "invalid.json"), "not json", {
      encoding: "utf8",
      mode: 0o640,
    });
    await expect(
      readValidatedJson({ relativePath: "invalid.json", root, schema }),
    ).rejects.toThrow("invalid JSON");

    await writeFile(path.join(root, "large.json"), "x".repeat(1_024), {
      encoding: "utf8",
      mode: 0o640,
    });
    await expect(
      readValidatedJson({
        maximumBytes: 128,
        relativePath: "large.json",
        root,
        schema,
      }),
    ).rejects.toThrow("bounded regular file");
  });

  it("does not accept a parent directory redirected outside the root", async () => {
    if (process.platform === "win32") return;
    const root = await temporaryRoot("parent-link");
    const outside = await temporaryRoot("redirect-target");
    await symlink(outside, path.join(root, "reports"));
    await expect(
      writeValidatedJson({
        relativePath: "reports/status.json",
        root,
        schema: z.object({ ok: z.boolean() }).strict(),
        value: { ok: true },
      }),
    ).rejects.toThrow("escapes its configured root");
  });

  it("fails safely when a private file is unreadable", async () => {
    if (process.platform === "win32") return;
    const root = await temporaryRoot("permissions");
    const filePath = path.join(root, "status.json");
    await writeFile(filePath, '{"value":"private"}\n', "utf8");
    await chmod(filePath, 0o000);
    if (process.getuid?.() === 0) return;
    await expect(
      readValidatedJson({
        relativePath: "status.json",
        root,
        schema: z.object({ value: z.string() }).strict(),
      }),
    ).rejects.toBeInstanceOf(OperationsFileError);
  });

  it("rejects control files writable by a group or visible to other users", async () => {
    if (process.platform === "win32") return;
    const root = await temporaryRoot("permissive-file");
    const filePath = path.join(root, "status.json");
    await writeFile(filePath, '{"value":"exposed"}\n', { mode: 0o664 });
    await chmod(filePath, 0o664);
    await expect(
      readValidatedJson({
        relativePath: "status.json",
        root,
        schema: z.object({ value: z.string() }).strict(),
      }),
    ).rejects.toThrow("permissions are too permissive");
  });
});

describe("maintenance and backup catalog contracts", () => {
  it("round-trips maintenance and sanitized backup catalog state", async () => {
    const root = await temporaryRoot("catalog");
    await writeMaintenanceState(root, maintenance);
    await writeBackupCatalog(root, catalog());

    await expect(readMaintenanceState(root)).resolves.toEqual(maintenance);
    await expect(readBackupCatalog(root)).resolves.toEqual(catalog());
  });

  it("distinguishes an absent marker from an invalid marker", async () => {
    const root = await temporaryRoot("optional-maintenance");
    await expect(readMaintenanceStateIfPresent(root)).resolves.toBeNull();
    await writeFile(path.join(root, "maintenance.json"), "invalid", {
      mode: 0o640,
    });
    await expect(readMaintenanceStateIfPresent(root)).rejects.toBeInstanceOf(
      OperationsFileError,
    );
  });

  it("does not permit raw paths or backup download fields", () => {
    expect(
      backupCatalogSchema.safeParse({
        ...catalog(),
        rawBackupPath: "/srv/po-flow/backups/private",
      }).success,
    ).toBe(false);
  });
});

describe("gate reports", () => {
  function report() {
    return {
      checks: [
        {
          key: "database.connection",
          message:
            "Checked postgresql://operator:danger@db/po_flow from /srv/private",
          status: "passed" as const,
        },
      ],
      completedAt: "2026-08-09T12:12:00.000Z",
      environment: "production",
      failure: {
        code: "BACKUP_FAILED",
        message: "password=unsafe Bearer top-secret",
      },
      instanceId: identity.instanceId,
      operation: "backup" as const,
      operationId: randomUUID(),
      release: {
        current: "8011fc9",
        schemaHead: "0020_production_operations",
        target: "8011fc9",
      },
      startedAt: "2026-08-09T12:11:00.000Z",
      status: "failed" as const,
      version: 1 as const,
    };
  }

  it("redacts secrets and absolute paths before hashing", () => {
    const finalized = finalizeGateReport(report());
    expect(finalized.checks[0]?.message).toBe(
      "Checked [REDACTED_CONNECTION] from [REDACTED_PATH]",
    );
    expect(finalized.failure?.message).toBe(
      "password=[REDACTED] Bearer [REDACTED]",
    );
    expect(finalized.reportHash).toBe(gateReportHash(finalized));
    expect(finalized.reportHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("recursively redacts named sensitive values", () => {
    expect(
      sanitizeReportValue({
        nested: { databaseUrl: "postgresql://a:b@db/app" },
        sessionToken: "secret-session",
        visible: sanitizeReportText("safe message"),
      }),
    ).toEqual({
      nested: { databaseUrl: "[REDACTED]" },
      sessionToken: "[REDACTED]",
      visible: "safe message",
    });
  });

  it("detects a report changed after finalization", async () => {
    const root = await temporaryRoot("reports");
    const finalized = finalizeGateReport(report());
    await writeGateReport(root, finalized);
    await expect(readGateReport(root, finalized.operationId)).resolves.toEqual(
      finalized,
    );

    const filePath = path.join(
      root,
      "reports",
      `${finalized.operationId}.json`,
    );
    const changed = JSON.parse(await readFile(filePath, "utf8"));
    changed.status = "succeeded";
    await writeFile(filePath, `${JSON.stringify(changed)}\n`, "utf8");
    await expect(readGateReport(root, finalized.operationId)).rejects.toThrow(
      "hash does not match",
    );
  });

  it("rejects a completed report when its hash is removed", async () => {
    const root = await temporaryRoot("missing-report-hash");
    const finalized = finalizeGateReport(report());
    await writeGateReport(root, finalized);
    const filePath = path.join(
      root,
      "reports",
      `${finalized.operationId}.json`,
    );
    const changed = JSON.parse(await readFile(filePath, "utf8"));
    delete changed.reportHash;
    await writeFile(filePath, `${JSON.stringify(changed)}\n`, "utf8");
    await expect(readGateReport(root, finalized.operationId)).rejects.toThrow(
      "missing its report hash",
    );
  });
});
