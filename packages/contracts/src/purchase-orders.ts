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
  orderDate: z.iso.date(),
  exFactoryDate: z.iso.date(),
  state: purchaseOrderStateSchema,
  version: z.int().positive(),
  updatedAt: z.iso.datetime({ offset: true }),
});

export type PurchaseOrderSummary = z.infer<typeof purchaseOrderSummarySchema>;
