import { describe, expect, it } from "vitest";

import {
  ACCEPTANCE_DATA_DOCUMENT,
  acceptancePurchaseOrderSchema,
} from "./acceptance-data.js";

describe("production acceptance data", () => {
  it("uses unique PO identities and explicit removable test markers", () => {
    const identities = ACCEPTANCE_DATA_DOCUMENT.purchaseOrders.map(
      (purchaseOrder) =>
        `${purchaseOrder.customerCode}:${purchaseOrder.poNumber}`,
    );

    expect(new Set(identities).size).toBe(identities.length);
    expect(ACCEPTANCE_DATA_DOCUMENT.purchaseOrders).toHaveLength(3);
    for (const purchaseOrder of ACCEPTANCE_DATA_DOCUMENT.purchaseOrders) {
      expect(
        acceptancePurchaseOrderSchema.parse(purchaseOrder).extraData,
      ).toMatchObject({
        acceptanceDataset: "miniapp-v1",
        isTest: true,
      });
      expect(purchaseOrder.activateWorkflow).toBe(true);
    }
  });

  it("rejects acceptance records without the removable test marker", () => {
    const purchaseOrder = ACCEPTANCE_DATA_DOCUMENT.purchaseOrders[0];
    if (!purchaseOrder) throw new Error("Expected acceptance PO");

    expect(
      acceptancePurchaseOrderSchema.safeParse({
        ...purchaseOrder,
        extraData: {
          acceptanceDataset: "miniapp-v1",
          isTest: false,
          purpose: "invalid",
        },
      }).success,
    ).toBe(false);
  });
});
