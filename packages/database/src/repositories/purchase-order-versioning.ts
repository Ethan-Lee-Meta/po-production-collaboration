import { createHash } from "node:crypto";

import type { purchaseOrders } from "../schema/purchase-orders.js";

type PurchaseOrderRow = typeof purchaseOrders.$inferSelect;

export function purchaseOrderSnapshot(
  row: PurchaseOrderRow,
): Record<string, unknown> {
  return {
    customerId: row.customerId,
    poNumber: row.poNumber,
    batchNumber: row.batchNumber,
    customerStyle: row.customerStyle,
    descriptionOriginal: row.descriptionOriginal,
    descriptionZh: row.descriptionZh,
    colorOriginal: row.colorOriginal,
    colorZh: row.colorZh,
    destinationCountry: row.destinationCountry,
    destinationAddress: row.destinationAddress,
    freightMethodOriginal: row.freightMethodOriginal,
    freightMethodZh: row.freightMethodZh,
    currency: row.currency,
    unitPrice: row.unitPrice,
    orderedQuantity: row.orderedQuantity,
    orderDate: row.orderDate,
    exFactoryDate: row.exFactoryDate,
    state: row.state,
    extraData: row.extraData,
  };
}

export function purchaseOrderFingerprint(
  value: Record<string, unknown>,
): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}
