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

export const importStyleImageDecisionSchema = z.enum(["accept", "exclude"]);

export type ImportStyleImageDecision = z.infer<
  typeof importStyleImageDecisionSchema
>;

export const importReviewDraftSchema = z.object({
  batchNumber: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^K[1-9][0-9]{0,14}$/)
    .optional(),
  draftKey: z.string().trim().min(1).max(150),
  customerCode: z.string().trim().min(1).max(30).toUpperCase(),
  poNumber: z.string().trim().min(1).max(100),
  customerStyle: z.string().trim().min(1).max(120),
  descriptionOriginal: z.string().trim().max(2_000).nullable().optional(),
  descriptionZh: z.string().trim().max(2_000).nullable().optional(),
  colorOriginal: z.string().trim().max(120).nullable().optional(),
  colorZh: z.string().trim().max(120).nullable().optional(),
  destinationCountry: z.string().trim().length(2).toUpperCase(),
  destinationAddress: z.string().trim().max(2_000).nullable().optional(),
  freightMethodOriginal: z.string().trim().max(120).nullable().optional(),
  freightMethodZh: z.string().trim().max(120).nullable().optional(),
  currency: z.string().trim().length(3).toUpperCase().nullable().optional(),
  unitPrice: z.number().nonnegative().nullable().optional(),
  orderedQuantity: z.int().positive(),
  orderDate: z.iso.date().nullable().optional(),
  exFactoryDate: z.iso.date().nullable().optional(),
  styleImageCandidateKey: z.string().trim().min(1).max(180).optional(),
  styleImageDecision: importStyleImageDecisionSchema.optional(),
  extraData: z.record(z.string(), z.unknown()).optional(),
});

export type ImportReviewDraft = z.infer<typeof importReviewDraftSchema>;

export const acceptImportReviewSchema = z.object({
  reason: z.string().trim().min(2).max(1_000),
  drafts: z.array(importReviewDraftSchema).min(1).max(200),
});

export type AcceptImportReview = z.infer<typeof acceptImportReviewSchema>;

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
