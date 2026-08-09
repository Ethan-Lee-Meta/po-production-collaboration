import { z } from "zod";

import { readValidatedJson, writeValidatedJson } from "./json-file.js";

export const restoreReceiptSchema = z
  .object({
    backupId: z.string().regex(/^[0-9]{8}T[0-9]{6}Z-[0-9a-f]{8}$/),
    completedAt: z.iso.datetime({ offset: true }),
    environment: z.string().trim().min(1).max(64),
    expiresAt: z.iso.datetime({ offset: true }),
    instanceId: z.uuid(),
    manifestHash: z.string().regex(/^[0-9a-f]{64}$/),
    operationId: z.uuid(),
    reportHash: z.string().regex(/^[0-9a-f]{64}$/),
    schemaHead: z.string().regex(/^\d{4}_[a-z0-9_]+$/),
    status: z.literal("passed"),
    verifierRelease: z.string().regex(/^[0-9a-f]{7,40}$/),
    version: z.literal(1),
  })
  .strict()
  .superRefine((receipt, context) => {
    if (Date.parse(receipt.expiresAt) <= Date.parse(receipt.completedAt)) {
      context.addIssue({
        code: "custom",
        message: "Restore receipt expiry must follow completion.",
        path: ["expiresAt"],
      });
    }
  });

export type RestoreReceipt = z.infer<typeof restoreReceiptSchema>;

export function readRestoreReceipt(
  root: string,
  backupId: string,
): Promise<RestoreReceipt> {
  return readValidatedJson({
    relativePath: `receipts/${backupId}.json`,
    root,
    schema: restoreReceiptSchema,
  });
}

export function writeRestoreReceipt(
  root: string,
  receipt: RestoreReceipt,
): Promise<void> {
  return writeValidatedJson({
    relativePath: `receipts/${receipt.backupId}.json`,
    root,
    schema: restoreReceiptSchema,
    value: receipt,
  });
}
