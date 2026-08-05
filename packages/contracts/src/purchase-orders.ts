import { z } from "zod";

export const purchaseOrderStateSchema = z.enum([
  "draft",
  "review",
  "active",
  "completed",
  "cancelled",
]);

export type PurchaseOrderState = z.infer<typeof purchaseOrderStateSchema>;

export const purchaseOrderIdentitySchema = z.object({
  id: z.uuid(),
  customerId: z.uuid(),
  poNumber: z.string().trim().min(1).max(100),
});

export type PurchaseOrderIdentity = z.infer<typeof purchaseOrderIdentitySchema>;

export const purchaseOrderSummarySchema = purchaseOrderIdentitySchema.extend({
  batchNumber: z.string().regex(/^K\d+$/),
  customerCode: z.string().trim().min(1).max(30),
  customerName: z.string().trim().min(1).max(120),
  customerStyle: z.string().trim().min(1).max(120),
  descriptionZh: z.string().trim().min(1).max(500),
  color: z.string().trim().min(1).max(120),
  destinationCountry: z.string().trim().min(1).max(2),
  orderedQuantity: z.int().positive(),
  orderDate: z.iso.date().nullable(),
  exFactoryDate: z.iso.date().nullable(),
  state: purchaseOrderStateSchema,
  version: z.int().positive(),
  updatedAt: z.iso.datetime({ offset: true }),
});

export type PurchaseOrderSummary = z.infer<typeof purchaseOrderSummarySchema>;

export const createPurchaseOrderSchema = z.object({
  customerId: z.uuid(),
  poNumber: z.string().trim().min(1).max(100),
  batchNumber: z
    .string()
    .regex(/^K\d+$/)
    .optional(),
  customerStyle: z.string().trim().min(1).max(120),
  descriptionOriginal: z.string().trim().max(2_000).nullable().optional(),
  descriptionZh: z.string().trim().min(1).max(2_000),
  colorOriginal: z.string().trim().max(120).nullable().optional(),
  colorZh: z.string().trim().min(1).max(120),
  destinationCountry: z.string().trim().length(2).toUpperCase(),
  destinationAddress: z.string().trim().max(2_000).nullable().optional(),
  freightMethodOriginal: z.string().trim().max(120).nullable().optional(),
  freightMethodZh: z.string().trim().max(120).nullable().optional(),
  currency: z.string().trim().length(3).toUpperCase().nullable().optional(),
  unitPrice: z.number().nonnegative().nullable().optional(),
  orderedQuantity: z.int().positive(),
  orderDate: z.iso.date(),
  exFactoryDate: z.iso.date(),
  extraData: z.record(z.string(), z.unknown()).optional(),
});

export type CreatePurchaseOrder = z.infer<typeof createPurchaseOrderSchema>;

export const purchaseOrderMutationSchema = z.object({
  rowVersion: z.int().positive(),
  reason: z.string().trim().min(2).max(1_000),
  customerStyle: z.string().trim().min(1).max(120).optional(),
  descriptionOriginal: z.string().trim().max(2_000).nullable().optional(),
  descriptionZh: z.string().trim().min(1).max(2_000).optional(),
  colorOriginal: z.string().trim().max(120).nullable().optional(),
  colorZh: z.string().trim().min(1).max(120).optional(),
  destinationCountry: z.string().trim().length(2).toUpperCase().optional(),
  destinationAddress: z.string().trim().max(2_000).nullable().optional(),
  freightMethodOriginal: z.string().trim().max(120).nullable().optional(),
  freightMethodZh: z.string().trim().max(120).nullable().optional(),
  currency: z.string().trim().length(3).toUpperCase().nullable().optional(),
  unitPrice: z.number().nonnegative().nullable().optional(),
  orderedQuantity: z.int().positive().optional(),
  orderDate: z.iso.date().nullable().optional(),
  exFactoryDate: z.iso.date().nullable().optional(),
  extraData: z.record(z.string(), z.unknown()).optional(),
});

export type PurchaseOrderMutation = z.infer<typeof purchaseOrderMutationSchema>;

export const cancelPurchaseOrderSchema = z.object({
  rowVersion: z.int().positive(),
  reason: z.string().trim().min(2).max(1_000),
});

export type CancelPurchaseOrder = z.infer<typeof cancelPurchaseOrderSchema>;

export const deleteTestPurchaseOrderSchema = z.object({
  rowVersion: z.int().positive(),
  confirmationPoNumber: z.string().trim().min(1).max(100),
  reason: z.string().trim().min(2).max(1_000),
});
export type DeleteTestPurchaseOrderInput = z.infer<
  typeof deleteTestPurchaseOrderSchema
>;
