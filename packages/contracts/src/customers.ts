import { z } from "zod";

import {
  tradeProfileDataSchema,
  tradeProfileKindSchema,
  tradeProfileSchema,
} from "./business-documents.js";

const currencySchema = z
  .string()
  .trim()
  .length(3)
  .transform((value) => value.toUpperCase());

export const customerSchema = z.object({
  id: z.uuid(),
  code: z.string().trim().min(1).max(30),
  name: z.string().trim().min(1).max(120),
  aliases: z.array(z.string()),
  defaultCurrency: currencySchema.nullable(),
  active: z.boolean(),
  version: z.number().int().positive(),
});

export const updateCustomerSchema = z.object({
  name: z.string().trim().min(1).max(120),
  aliases: z
    .array(z.string().trim().min(1).max(120))
    .max(30)
    .transform((values) => [...new Set(values)]),
  defaultCurrency: currencySchema.nullable(),
  active: z.boolean(),
  expectedVersion: z.number().int().positive(),
  reason: z.string().trim().min(2).max(500),
});

export const customerProfileRoleSchema = tradeProfileKindSchema.exclude([
  "company",
]);

export const customerCandidateDataSchema = z
  .object({
    legalName: tradeProfileDataSchema.shape.legalName.optional(),
    address: tradeProfileDataSchema.shape.address.optional(),
    countryCode: tradeProfileDataSchema.shape.countryCode.optional(),
    contactName: z.string().trim().max(160).nullable().optional(),
    contactEmail: z.email().nullable().optional(),
    contactPhone: z.string().trim().max(80).nullable().optional(),
    registrationNumber: z.string().trim().max(120).nullable().optional(),
    taxNumber: z.string().trim().max(120).nullable().optional(),
    defaultCurrency: z
      .string()
      .trim()
      .length(3)
      .toUpperCase()
      .nullable()
      .optional(),
    defaultIncoterm: z.string().trim().max(30).nullable().optional(),
    defaultPaymentTerms: z.string().trim().max(240).nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "候选资料至少包含一个字段",
  });

export const customerCandidateFieldSourceSchema = z.object({
  key: z.string().trim().min(1).max(120),
  confidence: z.number().min(0).max(1),
  page: z.int().positive().optional(),
  sheet: z.string().trim().min(1).max(240).optional(),
  cell: z.string().trim().min(1).max(40).optional(),
  sourceText: z.string().max(2_000).optional(),
});

export const customerProfileCandidateStatusSchema = z.enum([
  "pending",
  "accepted",
  "merged",
  "rejected",
]);

export const customerProfileCandidateSchema = z.object({
  id: z.uuid(),
  customerId: z.uuid().nullable(),
  customerCode: z.string().trim().max(30).nullable(),
  role: customerProfileRoleSchema,
  proposedData: customerCandidateDataSchema,
  deduplicationKey: z.string().length(64),
  confidence: z.number().min(0).max(1),
  status: customerProfileCandidateStatusSchema,
  sourceFileId: z.uuid().nullable(),
  sourceOriginalName: z.string().max(500).nullable(),
  parserKey: z.string().max(100).nullable(),
  parserVersion: z.string().max(50).nullable(),
  fieldSources: z.array(customerCandidateFieldSourceSchema).max(100),
  matchEvidence: z.record(z.string(), z.unknown()),
  targetProfileId: z.uuid().nullable(),
  decisionReason: z.string().max(1_000).nullable(),
  decidedBy: z.uuid().nullable(),
  decidedAt: z.iso.datetime({ offset: true }).nullable(),
  version: z.int().positive(),
  createdAt: z.iso.datetime({ offset: true }),
  updatedAt: z.iso.datetime({ offset: true }),
});

const candidateDecisionBaseSchema = z.object({
  expectedCandidateVersion: z.int().positive(),
  reason: z.string().trim().min(2).max(1_000),
});

export const customerProfileCandidateDecisionSchema = z.discriminatedUnion(
  "action",
  [
    candidateDecisionBaseSchema.extend({
      action: z.literal("assign"),
      customerId: z.uuid(),
    }),
    candidateDecisionBaseSchema.extend({
      action: z.literal("accept"),
      customerId: z.uuid(),
      isDefault: z.boolean().default(false),
    }),
    candidateDecisionBaseSchema.extend({
      action: z.literal("merge"),
      customerId: z.uuid(),
      targetProfileId: z.uuid(),
      expectedProfileVersion: z.int().positive(),
      isDefault: z.boolean().optional(),
    }),
    candidateDecisionBaseSchema.extend({
      action: z.literal("reject"),
    }),
  ],
);

export const customerMasterCompletenessSchema = z.object({
  score: z.int().min(0).max(100),
  missing: z.array(z.string().trim().min(1).max(120)),
});

export const customerMasterSummarySchema = customerSchema.extend({
  profileCount: z.int().nonnegative(),
  pendingCandidateCount: z.int().nonnegative(),
  completeness: customerMasterCompletenessSchema,
});

export const customerAuditEntrySchema = z.object({
  id: z.uuid(),
  action: z.string().min(1).max(120),
  entityType: z.string().min(1).max(120),
  entityId: z.uuid().nullable(),
  actorName: z.string().max(160).nullable(),
  oldValue: z.unknown().nullable(),
  newValue: z.unknown().nullable(),
  reason: z.string().max(1_000).nullable(),
  createdAt: z.iso.datetime({ offset: true }),
});

export const customerMasterWorkspaceSchema = z.object({
  customer: customerMasterSummarySchema,
  profiles: z.array(tradeProfileSchema),
  candidates: z.array(customerProfileCandidateSchema),
  history: z.array(customerAuditEntrySchema),
});

export type Customer = z.infer<typeof customerSchema>;
export type UpdateCustomer = z.infer<typeof updateCustomerSchema>;
export type CustomerCandidateData = z.infer<typeof customerCandidateDataSchema>;
export type CustomerMasterCompleteness = z.infer<
  typeof customerMasterCompletenessSchema
>;
export type CustomerMasterSummary = z.infer<typeof customerMasterSummarySchema>;
export type CustomerMasterWorkspace = z.infer<
  typeof customerMasterWorkspaceSchema
>;
export type CustomerProfileCandidate = z.infer<
  typeof customerProfileCandidateSchema
>;
export type CustomerProfileCandidateDecision = z.infer<
  typeof customerProfileCandidateDecisionSchema
>;
export type CustomerProfileRole = z.infer<typeof customerProfileRoleSchema>;
