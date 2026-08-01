import { z } from "zod";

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
