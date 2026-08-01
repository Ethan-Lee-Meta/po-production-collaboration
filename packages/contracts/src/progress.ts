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
