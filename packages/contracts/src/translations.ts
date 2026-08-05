import { z } from "zod";

export const translationKindSchema = z.enum([
  "color",
  "style",
  "style_id",
]);

export type TranslationKind = z.infer<typeof translationKindSchema>;

export const translationConfidenceSchema = z.enum([
  "confirmed",
  "review",
]);

export type TranslationConfidence = z.infer<
  typeof translationConfidenceSchema
>;

export const translationEntryInputSchema = z.object({
  kind: translationKindSchema,
  customerCode: z
    .string()
    .trim()
    .min(1)
    .max(30)
    .toUpperCase()
    .nullable()
    .optional(),
  sourceText: z.string().trim().min(1).max(2_000),
  targetText: z.string().trim().min(1).max(2_000),
  confidence: translationConfidenceSchema.default("confirmed"),
  notes: z.string().trim().max(2_000).nullable().optional(),
  active: z.boolean().default(true),
});

export type TranslationEntryInput = z.infer<
  typeof translationEntryInputSchema
>;

export const translationEntrySchema = translationEntryInputSchema.extend({
  id: z.uuid(),
  scope: z.string(),
  sourceNormalized: z.string(),
  createdAt: z.iso.datetime({ offset: true }),
  updatedAt: z.iso.datetime({ offset: true }),
});

export type TranslationEntry = z.infer<typeof translationEntrySchema>;

export const missingTranslationSchema = z.object({
  id: z.uuid(),
  kind: translationKindSchema,
  customerCode: z.string().nullable(),
  scope: z.string(),
  sourceText: z.string(),
  sourceNormalized: z.string(),
  occurrenceCount: z.int().positive(),
  sampleStyleId: z.string().nullable(),
  firstSeenAt: z.iso.datetime({ offset: true }),
  lastSeenAt: z.iso.datetime({ offset: true }),
});

export type MissingTranslation = z.infer<typeof missingTranslationSchema>;
