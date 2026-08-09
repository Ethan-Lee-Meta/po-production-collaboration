import { z } from "zod";

const backupIdSchema = z.string().regex(/^[0-9]{8}T[0-9]{6}Z-[0-9a-f]{8}$/);

export const backupReadinessStatusSchema = z.enum([
  "ready",
  "warning",
  "blocked",
  "unavailable",
]);

export const backupStatusSchema = z
  .object({
    checkedAt: z.iso.datetime({ offset: true }),
    environment: z.string().min(1).max(64),
    issues: z.array(
      z
        .object({
          code: z.string().regex(/^[a-z][a-z0-9_]{0,79}$/),
          message: z.string().min(1).max(300),
          severity: z.enum(["warning", "blocked"]),
        })
        .strict(),
    ),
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
        status: z.enum(["in-progress", "succeeded", "failed", "blocked"]),
      })
      .strict()
      .nullable(),
    latestBackup: z
      .object({
        archivedFileCount: z.number().int().nonnegative(),
        backupId: backupIdSchema,
        consistent: z.boolean(),
        createdAt: z.iso.datetime({ offset: true }),
        durableAuditCount: z.number().int().nonnegative(),
        publicTableCount: z.number().int().nonnegative(),
        referencedFileCount: z.number().int().nonnegative(),
        release: z.string().regex(/^[0-9a-f]{7,40}$/),
        schemaHead: z.string().regex(/^\d{4}_[a-z0-9_]+$/),
        userCount: z.number().int().nonnegative(),
        verifiedAt: z.iso.datetime({ offset: true }),
      })
      .strict()
      .nullable(),
    latestRehearsal: z
      .object({
        backupId: backupIdSchema,
        completedAt: z.iso.datetime({ offset: true }),
        current: z.boolean(),
        expiresAt: z.iso.datetime({ offset: true }),
        status: z.literal("passed"),
      })
      .strict()
      .nullable(),
    maintenance: z
      .object({
        active: z.boolean(),
        state: z.enum(["inactive", "invalid", "read-only"]),
      })
      .strict(),
    status: backupReadinessStatusSchema,
    version: z.literal(1),
  })
  .strict();

export type BackupStatus = z.infer<typeof backupStatusSchema>;
