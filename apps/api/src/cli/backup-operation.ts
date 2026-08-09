import { lstat, readFile } from "node:fs/promises";
import path from "node:path";

import {
  type BackupCatalog,
  backupManifestHash,
  finalizeGateReport,
  gateReportHash,
  gateReportSchema,
  readBackupCatalog,
  readBackupManifest,
  readGateReport,
  readMaintenanceStateIfPresent,
  readRestoreReceipt,
  writeBackupCatalog,
  writeGateReport,
  writeRestoreReceipt,
} from "@po-flow/operations";

function argument(name: string): string {
  const index = process.argv.indexOf(name);
  const value = index >= 0 ? process.argv[index + 1] : undefined;
  if (!value) throw new Error(`Missing ${name}.`);
  return value;
}

async function existingCatalog(
  controlRoot: string,
  environment: string,
): Promise<BackupCatalog> {
  const catalogPath = path.join(controlRoot, "backup-catalog.json");
  const entry = await lstat(catalogPath).catch((error: unknown) => {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "ENOENT"
    ) {
      return null;
    }
    throw error;
  });
  if (entry) return readBackupCatalog(controlRoot);
  return {
    environment,
    lastGate: null,
    latestBackup: null,
    latestRehearsal: null,
    maintenance: { active: false, operationId: null, startedAt: null },
    updatedAt: new Date().toISOString(),
    version: 1,
  };
}

async function maintenanceSummary(controlRoot: string) {
  const marker = await readMaintenanceStateIfPresent(controlRoot);
  return marker
    ? {
        active: true,
        operationId: marker.operationId,
        startedAt: marker.startedAt,
      }
    : { active: false, operationId: null, startedAt: null };
}

const command = process.argv[2];
const manifestPath = path.resolve(argument("--manifest"));
const manifest = await readBackupManifest(manifestPath);
const operationId =
  command === "verify-receipt" || command === "refresh-maintenance"
    ? ""
    : argument("--operation-id");

if (command === "refresh-maintenance") {
  const controlRoot = path.resolve(argument("--control-root"));
  const catalog = await existingCatalog(controlRoot, manifest.environment);
  await writeBackupCatalog(controlRoot, {
    ...catalog,
    maintenance: await maintenanceSummary(controlRoot),
    updatedAt: new Date().toISOString(),
  });
  process.stdout.write(
    `${JSON.stringify({ backupId: manifest.backupId, status: "refreshed" })}\n`,
  );
} else if (command === "record-deployment") {
  const controlRoot = path.resolve(argument("--control-root"));
  const operation = argument("--operation");
  const targetRelease = argument("--target-release").toLowerCase();
  const schemaHeadIndex = process.argv.indexOf("--schema-head");
  const schemaHead =
    schemaHeadIndex >= 0
      ? process.argv[schemaHeadIndex + 1]
      : manifest.schemaHead;
  if (operation !== "deploy" && operation !== "rollback") {
    throw new Error("Deployment operation must be deploy or rollback.");
  }
  const completedAt = new Date().toISOString();
  const report = finalizeGateReport({
    backupId: manifest.backupId,
    checks: [
      {
        key: "preflight",
        message: "Release compatibility passed.",
        status: "passed",
      },
      {
        key: "backup",
        message: "Backup and restore receipt passed.",
        status: "passed",
      },
      {
        key: "health",
        message: "Release health verification passed.",
        status: "passed",
      },
    ],
    completedAt,
    environment: manifest.environment,
    instanceId: manifest.instanceId,
    operation,
    operationId,
    release: {
      current: manifest.release,
      schemaHead: schemaHead ?? null,
      target: targetRelease,
    },
    startedAt: argument("--started-at"),
    status: "succeeded",
    version: 1,
  });
  const catalog = await existingCatalog(controlRoot, manifest.environment);
  await writeGateReport(controlRoot, report);
  await writeBackupCatalog(controlRoot, {
    ...catalog,
    lastGate: {
      completedAt,
      operation,
      operationId,
      status: "succeeded",
    },
    maintenance: await maintenanceSummary(controlRoot),
    updatedAt: completedAt,
  });
  process.stdout.write(`${JSON.stringify(report)}\n`);
} else if (command === "verify-receipt") {
  const controlRoot = path.resolve(argument("--control-root"));
  const receipt = await readRestoreReceipt(controlRoot, manifest.backupId);
  const rehearsalReport = await readGateReport(
    controlRoot,
    receipt.operationId,
  );
  if (
    receipt.environment !== manifest.environment ||
    receipt.instanceId !== manifest.instanceId ||
    receipt.schemaHead !== manifest.schemaHead ||
    receipt.manifestHash !== (await backupManifestHash(manifestPath)) ||
    rehearsalReport.operation !== "restore-rehearsal" ||
    rehearsalReport.backupId !== manifest.backupId ||
    rehearsalReport.reportHash !== receipt.reportHash ||
    Date.parse(receipt.expiresAt) <= Date.now()
  ) {
    throw new Error("Restore rehearsal receipt is stale or mismatched.");
  }
  process.stdout.write(
    `${JSON.stringify({ backupId: manifest.backupId, expiresAt: receipt.expiresAt, status: "verified" })}\n`,
  );
} else if (command === "report") {
  const report = finalizeGateReport({
    backupId: manifest.backupId,
    checks: [
      {
        key: "identity",
        message: "Environment identity matched.",
        status: "passed",
      },
      { key: "schema", message: "Migration chain matched.", status: "passed" },
      {
        key: "database",
        message: "Database dump completed.",
        status: "passed",
      },
      {
        key: "storage",
        message: "Referenced storage files were present.",
        status: "passed",
      },
      {
        key: "checksums",
        message: "Backup checksums were written.",
        status: "passed",
      },
    ],
    completedAt: new Date().toISOString(),
    environment: manifest.environment,
    instanceId: manifest.instanceId,
    operation: "backup",
    operationId,
    release: {
      current: manifest.release,
      schemaHead: manifest.schemaHead,
      target: manifest.release,
    },
    startedAt: manifest.createdAt,
    status: "succeeded",
    version: 1,
  });
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
} else if (command === "verify" || command === "record") {
  const reportPath = path.resolve(argument("--report"));
  const report = gateReportSchema.parse(
    JSON.parse(await readFile(reportPath, "utf8")) as unknown,
  );
  if (
    report.reportHash !== gateReportHash(report) ||
    report.operation !== "backup" ||
    report.operationId !== operationId ||
    report.backupId !== manifest.backupId ||
    report.status !== "succeeded"
  ) {
    throw new Error("Backup gate report does not match the manifest.");
  }
  if (command === "verify") {
    process.stdout.write(
      `${JSON.stringify({ backupId: manifest.backupId, status: "verified" })}\n`,
    );
  } else {
    const controlRoot = path.resolve(argument("--control-root"));
    const verifiedAt = argument("--verified-at");
    const catalog = await existingCatalog(controlRoot, manifest.environment);
    await writeGateReport(controlRoot, report);
    await writeBackupCatalog(controlRoot, {
      ...catalog,
      environment: manifest.environment,
      lastGate: {
        completedAt: verifiedAt,
        operation: "backup",
        operationId,
        status: "succeeded",
      },
      latestBackup: {
        archivedFileCount: manifest.archivedFileCount,
        backupId: manifest.backupId,
        consistent: true,
        createdAt: manifest.createdAt,
        durableAuditCount: manifest.durableData.auditEventCount,
        instanceId: manifest.instanceId,
        publicTableCount: manifest.durableData.publicTableCount,
        referencedFileCount: manifest.durableData.referencedFileCount,
        release: manifest.release,
        schemaHead: manifest.schemaHead,
        userCount: manifest.durableData.userCount,
        verifiedAt,
      },
      maintenance: await maintenanceSummary(controlRoot),
      updatedAt: verifiedAt,
    });
    process.stdout.write(
      `${JSON.stringify({ backupId: manifest.backupId, status: "recorded" })}\n`,
    );
  }
} else if (command === "record-rehearsal") {
  const completedAt = argument("--completed-at");
  const controlRoot = path.resolve(argument("--control-root"));
  const verifierRelease = argument("--verifier-release").toLowerCase();
  const expiresAt = new Date(
    Date.parse(completedAt) + 7 * 24 * 60 * 60 * 1_000,
  ).toISOString();
  const report = finalizeGateReport({
    backupId: manifest.backupId,
    checks: [
      {
        key: "dump",
        message: "Database restored in isolation.",
        status: "passed",
      },
      {
        key: "durable-data",
        message: "Durable counts matched the manifest.",
        status: "passed",
      },
      {
        key: "storage",
        message: "All referenced storage files matched.",
        status: "passed",
      },
      {
        key: "runtime",
        message: "Transient runtime state was sanitizable.",
        status: "passed",
      },
    ],
    completedAt,
    environment: manifest.environment,
    instanceId: manifest.instanceId,
    operation: "restore-rehearsal",
    operationId,
    release: {
      current: manifest.release,
      schemaHead: manifest.schemaHead,
      target: verifierRelease,
    },
    startedAt: completedAt,
    status: "succeeded",
    version: 1,
  });
  const reportHash = report.reportHash as string;
  const receipt = {
    backupId: manifest.backupId,
    completedAt,
    environment: manifest.environment,
    expiresAt,
    instanceId: manifest.instanceId,
    manifestHash: await backupManifestHash(manifestPath),
    operationId,
    reportHash,
    schemaHead: manifest.schemaHead,
    status: "passed" as const,
    verifierRelease,
    version: 1 as const,
  };
  const catalog = await existingCatalog(controlRoot, manifest.environment);
  await writeGateReport(controlRoot, report);
  await writeRestoreReceipt(controlRoot, receipt);
  await writeBackupCatalog(controlRoot, {
    ...catalog,
    environment: manifest.environment,
    lastGate: {
      completedAt,
      operation: "restore-rehearsal",
      operationId,
      status: "succeeded",
    },
    latestRehearsal: {
      backupId: manifest.backupId,
      completedAt,
      expiresAt,
      reportHash,
      status: "passed",
    },
    maintenance: await maintenanceSummary(controlRoot),
    updatedAt: completedAt,
  });
  process.stdout.write(`${JSON.stringify(receipt)}\n`);
} else {
  throw new Error(
    "Expected report, verify, verify-receipt, refresh-maintenance, record, record-deployment, or record-rehearsal command.",
  );
}
