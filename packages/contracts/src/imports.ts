import { z } from "zod";

export const sourceFileStateSchema = z.enum([
  "uploaded",
  "queued",
  "processing",
  "review",
  "accepted",
  "rejected",
]);

export type SourceFileState = z.infer<typeof sourceFileStateSchema>;

export const sourceFileSummarySchema = z.object({
  id: z.uuid(),
  customerId: z.uuid().nullable(),
  customerCode: z.string().nullable(),
  customerName: z.string().nullable(),
  purchaseOrderId: z.uuid().nullable(),
  originalName: z.string(),
  mediaType: z.string(),
  sizeBytes: z.int().nonnegative(),
  sha256: z.string().length(64),
  state: sourceFileStateSchema,
  parserKey: z.string().nullable(),
  parserVersion: z.string().nullable(),
  metadata: z.record(z.string(), z.unknown()),
  createdAt: z.iso.datetime({ offset: true }),
  updatedAt: z.iso.datetime({ offset: true }),
});

export type SourceFileSummary = z.infer<typeof sourceFileSummarySchema>;

export const queuedImportSchema = z.object({
  sourceFile: sourceFileSummarySchema,
  jobId: z.uuid(),
});

export type QueuedImport = z.infer<typeof queuedImportSchema>;
