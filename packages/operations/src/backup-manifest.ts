import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

import { z } from "zod";

const backupIdSchema = z.string().regex(/^[0-9]{8}T[0-9]{6}Z-[0-9a-f]{8}$/);
const hashSchema = z.string().regex(/^[0-9a-f]{64}$/);

export const RUNTIME_TABLES_EXCLUDED_FROM_BACKUP = [
  "idempotency_records",
  "jobs",
  "login_throttle_buckets",
  "sessions",
  "worker_heartbeats",
] as const;

export const backupManifestSchema = z
  .object({
    archivedFileCount: z.number().int().nonnegative(),
    backupId: backupIdSchema,
    createdAt: z.iso.datetime({ offset: true }),
    durableData: z
      .object({
        auditEventCount: z.number().int().nonnegative(),
        publicTableCount: z.number().int().positive(),
        referencedFileCount: z.number().int().nonnegative(),
        tableCounts: z.record(
          z.string().regex(/^[a-z][a-z0-9_]*$/),
          z.number().int().nonnegative(),
        ),
        userCount: z.number().int().nonnegative(),
      })
      .strict(),
    environment: z.string().trim().min(1).max(64),
    excludedTableData: z
      .array(z.enum(RUNTIME_TABLES_EXCLUDED_FROM_BACKUP))
      .length(RUNTIME_TABLES_EXCLUDED_FROM_BACKUP.length),
    instanceId: z.uuid(),
    migrations: z.array(
      z
        .object({
          createdAt: z.number().int().nonnegative(),
          sqlSha256: hashSchema,
          tag: z.string().regex(/^\d{4}_[a-z0-9_]+$/),
        })
        .strict(),
    ),
    referencedStorageKeys: z.array(z.string().min(1).max(1_000)),
    release: z.string().regex(/^[0-9a-f]{7,40}$/),
    schemaHead: z.string().regex(/^\d{4}_[a-z0-9_]+$/),
    version: z.literal(1),
  })
  .strict()
  .superRefine((manifest, context) => {
    if (
      manifest.referencedStorageKeys.length !==
      manifest.durableData.referencedFileCount
    ) {
      context.addIssue({
        code: "custom",
        message: "Referenced file count does not match the key list.",
        path: ["referencedStorageKeys"],
      });
    }
    const sorted = [...new Set(manifest.referencedStorageKeys)].sort();
    if (
      JSON.stringify(sorted) !== JSON.stringify(manifest.referencedStorageKeys)
    ) {
      context.addIssue({
        code: "custom",
        message: "Referenced storage keys must be unique and sorted.",
        path: ["referencedStorageKeys"],
      });
    }
    if (manifest.migrations.at(-1)?.tag !== manifest.schemaHead) {
      context.addIssue({
        code: "custom",
        message: "Schema head does not match the migration chain.",
        path: ["schemaHead"],
      });
    }
  });

export type BackupManifest = z.infer<typeof backupManifestSchema>;

export async function readBackupManifest(
  filePath: string,
): Promise<BackupManifest> {
  const text = await readFile(filePath, "utf8");
  return backupManifestSchema.parse(JSON.parse(text) as unknown);
}

export async function backupManifestHash(filePath: string): Promise<string> {
  return createHash("sha256")
    .update(await readFile(filePath))
    .digest("hex");
}
