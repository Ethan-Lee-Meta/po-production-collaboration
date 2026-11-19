import { z } from "zod";

export const progressCorrectionChangeSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("value"),
    value: z.union([z.string().trim().min(1).max(2000), z.boolean()]),
  }),
  z.object({
    kind: z.literal("quantity"),
    eventId: z.uuid(),
    amount: z.int().min(0).max(2147483647),
    overproductionConfirmed: z.boolean().optional(),
  }),
  z.object({ kind: z.literal("retract") }),
  z.object({ kind: z.literal("note") }),
]);

export const submitProgressCorrectionSchema = z.object({
  key: z.string().regex(/^[a-zA-Z0-9-]{12,100}$/),
  expectedVersion: z.int().nonnegative(),
  reason: z.string().trim().min(1).max(1000),
  change: progressCorrectionChangeSchema,
});

export const reviewProgressCorrectionSchema = z.object({
  decision: z.enum(["approve", "reject"]),
  note: z.string().trim().min(1).max(1000),
});

export type ProgressCorrectionChange = z.infer<
  typeof progressCorrectionChangeSchema
>;
export type SubmitProgressCorrection = z.infer<
  typeof submitProgressCorrectionSchema
>;
export type ReviewProgressCorrection = z.infer<
  typeof reviewProgressCorrectionSchema
>;

export type ProgressCorrectionStatus = "pending" | "applied" | "rejected";

export interface ProgressCorrectionView {
  id: string;
  taskId: string;
  fieldKey: string;
  stageLabel: string;
  fieldLabel: string;
  roleKey: string;
  status: ProgressCorrectionStatus;
  kind: ProgressCorrectionChange["kind"];
  beforeValue: unknown;
  afterValue: unknown;
  reason: string;
  reviewReason: string | null;
  decisionNote: string | null;
  requester: string;
  reviewer: string | null;
  reviewedAt: string | null;
  createdAt: string;
}

export interface ReportedQuantityEntry {
  id: string;
  fieldKey: string;
  originalAmount: number;
  effectiveAmount: number;
  actor: string;
  createdAt: string;
}
