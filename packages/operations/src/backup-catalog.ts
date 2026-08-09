import { z } from "zod";

import { readValidatedJson, writeValidatedJson } from "./json-file.js";

export const BACKUP_CATALOG_FILE = "backup-catalog.json";

const backupSummarySchema = z
  .object({
    archivedFileCount: z.number().int().nonnegative(),
    backupId: z.string().regex(/^[0-9]{8}T[0-9]{6}Z-[0-9a-f]{8}$/),
    consistent: z.boolean(),
    createdAt: z.iso.datetime({ offset: true }),
    durableAuditCount: z.number().int().nonnegative(),
    instanceId: z.uuid(),
    publicTableCount: z.number().int().nonnegative(),
    referencedFileCount: z.number().int().nonnegative(),
    release: z.string().regex(/^[0-9a-f]{7,40}$/),
    schemaHead: z.string().regex(/^\d{4}_[a-z0-9_]+$/),
    userCount: z.number().int().nonnegative(),
    verifiedAt: z.iso.datetime({ offset: true }),
  })
  .strict();

const rehearsalSummarySchema = z
  .object({
    backupId: z.string().regex(/^[0-9]{8}T[0-9]{6}Z-[0-9a-f]{8}$/),
    completedAt: z.iso.datetime({ offset: true }),
    expiresAt: z.iso.datetime({ offset: true }),
    reportHash: z.string().regex(/^[0-9a-f]{64}$/),
    status: z.literal("passed"),
  })
  .strict();

export const backupCatalogSchema = z
  .object({
    environment: z.string().trim().min(1).max(64),
    lastGate: z
      .object({
        completedAt: z.iso.datetime({ offset: true }).nullable(),
        operation: z.enum([
          "backup",
          "deploy",
          "export",
          "import",
          "restore-rehearsal",
          "rollback",
        ]),
        operationId: z.uuid(),
        status: z.enum(["in-progress", "succeeded", "failed", "blocked"]),
      })
      .strict()
      .nullable(),
    latestBackup: backupSummarySchema.nullable(),
    latestRehearsal: rehearsalSummarySchema.nullable(),
    maintenance: z
      .object({
        active: z.boolean(),
        operationId: z.uuid().nullable(),
        startedAt: z.iso.datetime({ offset: true }).nullable(),
      })
      .strict(),
    updatedAt: z.iso.datetime({ offset: true }),
    version: z.literal(1),
  })
  .strict();

export type BackupCatalog = z.infer<typeof backupCatalogSchema>;

export function readBackupCatalog(root: string): Promise<BackupCatalog> {
  return readValidatedJson({
    relativePath: BACKUP_CATALOG_FILE,
    root,
    schema: backupCatalogSchema,
  });
}

export function writeBackupCatalog(
  root: string,
  catalog: BackupCatalog,
): Promise<void> {
  return writeValidatedJson({
    relativePath: BACKUP_CATALOG_FILE,
    root,
    schema: backupCatalogSchema,
    value: catalog,
  });
}
