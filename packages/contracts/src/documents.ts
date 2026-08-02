import { z } from "zod";

import { businessDocumentTemplateKeySchema } from "./business-documents.js";

export const documentScopeSchema = z.enum(["single", "multi"]);
export const documentCustomerPolicySchema = z.enum(["single", "mixed"]);
export const documentAvailabilitySchema = z.enum([
  "available",
  "reserved",
  "disabled",
]);

export const documentTemplateSchema = z.object({
  id: z.string().trim().min(1).max(100),
  version: z.string().trim().min(1).max(30),
  title: z.string().trim().min(1).max(120),
  scope: documentScopeSchema,
  customerPolicy: documentCustomerPolicySchema,
  allowedPoStates: z.array(z.string().trim().min(1)).min(1),
  requiredEqualFields: z.array(z.string().trim().min(1)).default([]),
  requiredFields: z.array(z.string().trim().min(1)).default([]),
  availability: documentAvailabilitySchema,
});

export type DocumentTemplate = z.infer<typeof documentTemplateSchema>;

export const progressDocumentTemplateKeySchema = z.enum([
  "internal-progress-v1",
  "customer-progress-v1",
]);

export const documentTemplateKeySchema = z.union([
  progressDocumentTemplateKeySchema,
  businessDocumentTemplateKeySchema,
]);

export const createGenerationBatchSchema = z.object({
  templateKey: documentTemplateKeySchema,
  purchaseOrderIds: z.array(z.uuid()).min(1).max(2_000),
  filters: z.record(z.string(), z.unknown()).default({}),
});

export type CreateGenerationBatch = z.infer<typeof createGenerationBatchSchema>;
export type DocumentTemplateKey = z.infer<typeof documentTemplateKeySchema>;

export const generationStateSchema = z.enum([
  "validating",
  "queued",
  "processing",
  "completed",
  "failed",
  "cancelled",
]);

export type GenerationState = z.infer<typeof generationStateSchema>;
