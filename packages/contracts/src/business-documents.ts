import { z } from "zod";

export const decimalStringSchema = z
  .string()
  .trim()
  .regex(/^\d{1,12}(?:\.\d{1,6})?$/, "必须是最多 6 位小数的非负数字");

export const tradeProfileKindSchema = z.enum([
  "company",
  "customer",
  "consignee",
  "notify_party",
]);

export const tradeProfileDataSchema = z.object({
  legalName: z.string().trim().min(1).max(240),
  address: z.string().trim().min(1).max(2_000),
  countryCode: z.string().trim().length(2).toUpperCase(),
  contactName: z.string().trim().max(160).nullable().default(null),
  contactEmail: z.email().nullable().default(null),
  contactPhone: z.string().trim().max(80).nullable().default(null),
  registrationNumber: z.string().trim().max(120).nullable().default(null),
  taxNumber: z.string().trim().max(120).nullable().default(null),
  defaultCurrency: z
    .string()
    .trim()
    .length(3)
    .toUpperCase()
    .nullable()
    .default(null),
  defaultIncoterm: z.string().trim().max(30).nullable().default(null),
  defaultPaymentTerms: z.string().trim().max(240).nullable().default(null),
  bankName: z.string().trim().max(240).nullable().default(null),
  bankAccountName: z.string().trim().max(240).nullable().default(null),
  bankAccountNumber: z.string().trim().max(160).nullable().default(null),
  swiftCode: z.string().trim().max(40).nullable().default(null),
});

export const tradeProfileSchema = z.object({
  id: z.uuid(),
  kind: tradeProfileKindSchema,
  customerId: z.uuid().nullable(),
  version: z.int().positive(),
  active: z.boolean(),
  isDefault: z.boolean(),
  data: tradeProfileDataSchema,
  updatedAt: z.iso.datetime({ offset: true }),
});

export const createTradeProfileSchema = z
  .object({
    kind: tradeProfileKindSchema,
    customerId: z.uuid().nullable(),
    active: z.boolean().default(true),
    isDefault: z.boolean().default(false),
    data: tradeProfileDataSchema,
    reason: z.string().trim().min(2).max(1_000),
  })
  .refine(
    ({ customerId, kind }) =>
      kind === "company" ? customerId === null : customerId !== null,
    { message: "主体资料与客户范围不匹配", path: ["customerId"] },
  );

export const updateTradeProfileSchema = z.object({
  expectedVersion: z.int().positive(),
  reason: z.string().trim().min(2).max(1_000),
  active: z.boolean(),
  isDefault: z.boolean(),
  data: tradeProfileDataSchema,
});

export const sizeLineSchema = z.object({
  size: z.string().trim().min(1).max(60),
  quantity: z.int().nonnegative(),
});

export const packingLineSchema = z
  .object({
    cartonFrom: z.int().positive(),
    cartonTo: z.int().positive(),
    quantity: z.int().nonnegative(),
    size: z.string().trim().max(60).nullable().default(null),
    lengthCm: decimalStringSchema.nullable().default(null),
    widthCm: decimalStringSchema.nullable().default(null),
    heightCm: decimalStringSchema.nullable().default(null),
    netWeightKg: decimalStringSchema.nullable().default(null),
    grossWeightKg: decimalStringSchema.nullable().default(null),
  })
  .refine(({ cartonFrom, cartonTo }) => cartonTo >= cartonFrom, {
    message: "结束箱号不能小于开始箱号",
    path: ["cartonTo"],
  });

export const yarnLineSchema = z.object({
  name: z.string().trim().min(1).max(240),
  composition: z.string().trim().min(1).max(240),
  color: z.string().trim().min(1).max(120),
  count: z.string().trim().min(1).max(120),
  consumptionPerUnit: decimalStringSchema,
  wastagePercent: decimalStringSchema,
  unit: z.enum(["kg", "g", "lb"]),
  supplier: z.string().trim().max(240).nullable().default(null),
});

export const purchaseOrderDocumentDataSchema = z.object({
  companyProfileId: z.uuid().nullable().default(null),
  customerProfileId: z.uuid().nullable().default(null),
  consigneeProfileId: z.uuid().nullable().default(null),
  notifyPartyProfileId: z.uuid().nullable().default(null),
  currency: z.string().trim().length(3).toUpperCase().nullable().default(null),
  unitPrice: decimalStringSchema.nullable().default(null),
  incoterm: z.string().trim().max(30).nullable().default(null),
  paymentTerms: z.string().trim().max(240).nullable().default(null),
  countryOfOrigin: z
    .string()
    .trim()
    .length(2)
    .toUpperCase()
    .nullable()
    .default(null),
  hsCode: z.string().trim().max(40).nullable().default(null),
  materialComposition: z.string().trim().max(500).nullable().default(null),
  invoiceDescription: z.string().trim().max(1_000).nullable().default(null),
  cartonCount: z.int().nonnegative().nullable().default(null),
  netWeightKg: decimalStringSchema.nullable().default(null),
  grossWeightKg: decimalStringSchema.nullable().default(null),
  volumeCbm: decimalStringSchema.nullable().default(null),
  sizeLines: z.array(sizeLineSchema).max(200).default([]),
  packingLines: z.array(packingLineSchema).max(2_000).default([]),
  packingVarianceReason: z.string().trim().max(1_000).nullable().default(null),
  yarnLines: z.array(yarnLineSchema).max(100).default([]),
  customsDescription: z.string().trim().max(1_000).nullable().default(null),
  customsUnitPrice: decimalStringSchema.nullable().default(null),
  customsCurrency: z
    .string()
    .trim()
    .length(3)
    .toUpperCase()
    .nullable()
    .default(null),
  customsNotes: z.string().trim().max(2_000).nullable().default(null),
  extra: z.record(z.string(), z.unknown()).default({}),
});

export const updatePurchaseOrderDocumentDataSchema = z.object({
  expectedVersion: z.int().nonnegative(),
  reason: z.string().trim().min(2).max(1_000),
  data: purchaseOrderDocumentDataSchema,
});

const commonDocumentDefaultsSchema = purchaseOrderDocumentDataSchema.pick({
  companyProfileId: true,
  customerProfileId: true,
  consigneeProfileId: true,
  notifyPartyProfileId: true,
  currency: true,
  incoterm: true,
  paymentTerms: true,
  countryOfOrigin: true,
  customsCurrency: true,
});

export const bulkDocumentDataSchema = z.object({
  purchaseOrderIds: z.array(z.uuid()).min(1).max(500),
  reason: z.string().trim().min(2).max(1_000),
  defaults: commonDocumentDefaultsSchema.partial(),
});

export const businessDocumentTemplateKeySchema = z.enum([
  "commercial-invoice-v1",
  "packing-list-v1",
  "customs-invoice-v1",
  "yarn-calculation-v1",
  "source-archive-v1",
]);

export const documentPreflightSchema = z.object({
  templateKey: businessDocumentTemplateKeySchema,
  purchaseOrderIds: z.array(z.uuid()).min(1).max(2_000),
});

export const documentDataSelectionSchema = z.object({
  purchaseOrderIds: z.array(z.uuid()).min(1).max(500),
});

export type BusinessDocumentTemplateKey = z.infer<
  typeof businessDocumentTemplateKeySchema
>;
export type BulkDocumentData = z.infer<typeof bulkDocumentDataSchema>;
export type CreateTradeProfile = z.infer<typeof createTradeProfileSchema>;
export type DocumentPreflight = z.infer<typeof documentPreflightSchema>;
export type DocumentDataSelection = z.infer<typeof documentDataSelectionSchema>;
export type PackingLine = z.infer<typeof packingLineSchema>;
export type PurchaseOrderDocumentData = z.infer<
  typeof purchaseOrderDocumentDataSchema
>;
export type TradeProfile = z.infer<typeof tradeProfileSchema>;
export type TradeProfileData = z.infer<typeof tradeProfileDataSchema>;
export type UpdateTradeProfile = z.infer<typeof updateTradeProfileSchema>;
export type UpdatePurchaseOrderDocumentData = z.infer<
  typeof updatePurchaseOrderDocumentDataSchema
>;
export type YarnLine = z.infer<typeof yarnLineSchema>;
