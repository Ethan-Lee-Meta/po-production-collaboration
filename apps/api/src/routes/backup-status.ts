import { lstat } from "node:fs/promises";
import path from "node:path";

import { type BackupStatus, backupStatusSchema } from "@po-flow/contracts";
import {
  BACKUP_CATALOG_FILE,
  readBackupCatalog,
  readMaintenanceStateIfPresent,
} from "@po-flow/operations";
import type { FastifyInstance } from "fastify";

import type { AuthGuards } from "../auth/guards.js";

interface BackupStatusOptions {
  backupMaxAgeHours: number;
  controlRoot: string;
  environment: string;
  guards: AuthGuards;
  instanceId?: string;
}

type StatusIssue = BackupStatus["issues"][number];

async function maintenanceStatus(
  options: Pick<
    BackupStatusOptions,
    "controlRoot" | "environment" | "instanceId"
  >,
): Promise<BackupStatus["maintenance"]> {
  try {
    const marker = await readMaintenanceStateIfPresent(options.controlRoot);
    if (!marker) return { active: false, state: "inactive" };
    if (
      marker.environment !== options.environment ||
      (options.instanceId && marker.instanceId !== options.instanceId)
    ) {
      return { active: true, state: "invalid" };
    }
    return { active: true, state: "read-only" };
  } catch {
    return { active: true, state: "invalid" };
  }
}

export async function readSanitizedBackupStatus(
  options: Omit<BackupStatusOptions, "guards">,
  now = new Date(),
): Promise<BackupStatus> {
  const checkedAt = now.toISOString();
  const maintenance = await maintenanceStatus(options);
  const catalogPath = path.join(
    path.resolve(options.controlRoot),
    BACKUP_CATALOG_FILE,
  );
  const catalogEntry = await lstat(catalogPath).catch(() => null);
  if (!catalogEntry) {
    return backupStatusSchema.parse({
      checkedAt,
      environment: options.environment,
      issues: [
        {
          code: "catalog_unavailable",
          message: "尚未生成经过验证的生产备份状态。",
          severity: "blocked",
        },
      ],
      lastGate: null,
      latestBackup: null,
      latestRehearsal: null,
      maintenance,
      status: "unavailable",
      version: 1,
    });
  }

  let catalog: Awaited<ReturnType<typeof readBackupCatalog>>;
  try {
    catalog = await readBackupCatalog(options.controlRoot);
  } catch {
    return backupStatusSchema.parse({
      checkedAt,
      environment: options.environment,
      issues: [
        {
          code: "catalog_invalid",
          message: "备份状态记录无法通过完整性校验。",
          severity: "blocked",
        },
      ],
      lastGate: null,
      latestBackup: null,
      latestRehearsal: null,
      maintenance,
      status: "blocked",
      version: 1,
    });
  }

  const issues: StatusIssue[] = [];
  if (catalog.environment !== options.environment) {
    issues.push({
      code: "environment_mismatch",
      message: "备份状态与当前环境身份不一致。",
      severity: "blocked",
    });
  }
  if (maintenance.state === "invalid") {
    issues.push({
      code: "maintenance_invalid",
      message: "维护标记无效，系统已按安全策略阻止上线。",
      severity: "blocked",
    });
  } else if (maintenance.active) {
    issues.push({
      code: "maintenance_active",
      message: "系统当前处于只读维护状态。",
      severity: "warning",
    });
  }

  const latestBackup = catalog.latestBackup
    ? {
        archivedFileCount: catalog.latestBackup.archivedFileCount,
        backupId: catalog.latestBackup.backupId,
        consistent: catalog.latestBackup.consistent,
        createdAt: catalog.latestBackup.createdAt,
        durableAuditCount: catalog.latestBackup.durableAuditCount,
        publicTableCount: catalog.latestBackup.publicTableCount,
        referencedFileCount: catalog.latestBackup.referencedFileCount,
        release: catalog.latestBackup.release,
        schemaHead: catalog.latestBackup.schemaHead,
        userCount: catalog.latestBackup.userCount,
        verifiedAt: catalog.latestBackup.verifiedAt,
      }
    : null;
  if (!latestBackup) {
    issues.push({
      code: "backup_missing",
      message: "没有可用于恢复的已验证备份。",
      severity: "blocked",
    });
  } else {
    if (!latestBackup.consistent) {
      issues.push({
        code: "backup_inconsistent",
        message: "最近备份未通过一致性校验。",
        severity: "blocked",
      });
    }
    if (latestBackup.archivedFileCount < latestBackup.referencedFileCount) {
      issues.push({
        code: "backup_files_incomplete",
        message: "备份文件数量少于数据库引用数量。",
        severity: "blocked",
      });
    }
    if (
      now.getTime() - Date.parse(latestBackup.verifiedAt) >
      options.backupMaxAgeHours * 60 * 60 * 1_000
    ) {
      issues.push({
        code: "backup_stale",
        message: `最近备份已超过 ${options.backupMaxAgeHours} 小时。`,
        severity: "blocked",
      });
    }
  }

  const latestRehearsal = catalog.latestRehearsal
    ? {
        backupId: catalog.latestRehearsal.backupId,
        completedAt: catalog.latestRehearsal.completedAt,
        current:
          catalog.latestRehearsal.backupId === latestBackup?.backupId &&
          Date.parse(catalog.latestRehearsal.expiresAt) > now.getTime(),
        expiresAt: catalog.latestRehearsal.expiresAt,
        status: catalog.latestRehearsal.status,
      }
    : null;
  if (!latestRehearsal) {
    issues.push({
      code: "rehearsal_missing",
      message: "尚无有效的隔离恢复演练凭证。",
      severity: "blocked",
    });
  } else if (!latestRehearsal.current) {
    issues.push({
      code: "rehearsal_stale",
      message: "恢复演练已过期或不属于最近备份。",
      severity: "blocked",
    });
  }
  if (
    catalog.lastGate &&
    (catalog.lastGate.status === "failed" ||
      catalog.lastGate.status === "blocked")
  ) {
    issues.push({
      code: "last_gate_failed",
      message: "最近一次生产门禁未通过。",
      severity: "blocked",
    });
  }

  const status = issues.some(({ severity }) => severity === "blocked")
    ? "blocked"
    : issues.length > 0
      ? "warning"
      : "ready";
  return backupStatusSchema.parse({
    checkedAt,
    environment: options.environment,
    issues,
    lastGate: catalog.lastGate
      ? {
          completedAt: catalog.lastGate.completedAt,
          operation: catalog.lastGate.operation,
          status: catalog.lastGate.status,
        }
      : null,
    latestBackup,
    latestRehearsal,
    maintenance,
    status,
    version: 1,
  });
}

export async function backupStatusRoutes(
  app: FastifyInstance,
  options: BackupStatusOptions,
): Promise<void> {
  app.get(
    "/",
    {
      preHandler: [
        options.guards.authenticate,
        options.guards.requirePermission("system.admin"),
      ],
    },
    async () => readSanitizedBackupStatus(options),
  );
}
