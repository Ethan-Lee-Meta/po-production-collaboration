import { z } from "zod";

export const progressNodeStateSchema = z.enum([
  "locked",
  "ready",
  "partial",
  "complete",
  "closed",
  "skipped",
]);

export type ProgressNodeState = z.infer<typeof progressNodeStateSchema>;

export const workflowFieldTypeSchema = z.enum([
  "text",
  "number",
  "boolean",
  "date",
  "datetime",
  "image",
]);

export type WorkflowFieldType = z.infer<typeof workflowFieldTypeSchema>;

export const workflowTaskBucketSchema = z.enum([
  "ready",
  "waiting",
  "completed",
  "all",
]);

export type WorkflowTaskBucket = z.infer<typeof workflowTaskBucketSchema>;

export const activatePurchaseOrderWorkflowRequestSchema = z.object({
  expectedRowVersion: z.int().positive(),
});

export type ActivatePurchaseOrderWorkflowRequest = z.infer<
  typeof activatePurchaseOrderWorkflowRequestSchema
>;

export const responsibilityVariantSchema = z.enum(["default", "odd", "even"]);

export type ResponsibilityVariant = z.infer<typeof responsibilityVariantSchema>;

const workflowFieldUpdateBaseSchema = z.object({
  expectedVersion: z.int().nonnegative(),
  note: z.string().trim().max(1000).optional(),
});

export const workflowFieldUpdateRequestSchema = z.discriminatedUnion("kind", [
  workflowFieldUpdateBaseSchema.extend({
    kind: z.literal("value"),
    value: z.union([z.string().trim().min(1).max(2000), z.boolean()]),
  }),
  workflowFieldUpdateBaseSchema.extend({
    kind: z.literal("quantity"),
    addition: z.int().positive(),
    overproductionConfirmed: z.boolean().default(false),
  }),
  workflowFieldUpdateBaseSchema.extend({
    kind: z.literal("complete"),
    reason: z.string().trim().min(1).max(1000),
  }),
]);

export type WorkflowFieldUpdateRequest = z.infer<
  typeof workflowFieldUpdateRequestSchema
>;

export const specialProcessDecisionRequestSchema = z
  .object({
    expectedVersion: z.int().nonnegative(),
    frontRequired: z.boolean(),
    backRequired: z.boolean(),
    reason: z.string().trim().max(1000).optional(),
  })
  .refine(
    ({ frontRequired, backRequired, reason }) =>
      frontRequired || backRequired || Boolean(reason),
    { message: "不需要特殊工序时必须填写说明", path: ["reason"] },
  );

export type SpecialProcessDecisionRequest = z.infer<
  typeof specialProcessDecisionRequestSchema
>;

export const quantityUpdateRequestSchema = z.object({
  addition: z.int().positive(),
  expectedVersion: z.int().nonnegative(),
  overproductionConfirmed: z.boolean().default(false),
  note: z.string().trim().max(1000).optional(),
});

export type QuantityUpdateRequest = z.infer<typeof quantityUpdateRequestSchema>;

export const quantityUpdateResponseSchema = z.object({
  eventId: z.uuid(),
  cumulativeQuantity: z.int().nonnegative(),
  releasedQuantity: z.int().nonnegative(),
  state: progressNodeStateSchema,
  version: z.int().positive(),
  replayed: z.boolean(),
});

export type QuantityUpdateResponse = z.infer<
  typeof quantityUpdateResponseSchema
>;
