import { describe, expect, it } from "vitest";

import {
  businessDataDocumentSchema,
  businessPurchaseOrderDifferences,
} from "./business-data-import.js";

const formalOrder = {
  customerCode: "wallis",
  poNumber: "PO-2026-001",
  customerStyle: "STYLE-001",
  descriptionZh: "针织上衣",
  colorZh: "藏青",
  destinationCountry: "gb",
  currency: "usd",
  unitPrice: 12.34,
  orderedQuantity: 1_000,
  orderDate: "2026-08-29",
  exFactoryDate: "2026-10-15",
  extraData: { source: "approved-order" },
};

describe("formal business data document", () => {
  it("normalizes codes and activates the formal workflow by default", () => {
    const parsed = businessDataDocumentSchema.parse({
      version: 1,
      purchaseOrders: [formalOrder],
    });

    expect(parsed.purchaseOrders[0]).toMatchObject({
      activateWorkflow: true,
      currency: "USD",
      customerCode: "WALLIS",
      destinationCountry: "GB",
    });
  });

  it("rejects duplicate identities and test markers", () => {
    const result = businessDataDocumentSchema.safeParse({
      version: 1,
      purchaseOrders: [
        { ...formalOrder, extraData: { isTest: true } },
        formalOrder,
      ],
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.map((issue) => issue.message)).toEqual(
        expect.arrayContaining([
          "Formal business imports cannot create test records.",
          "The same customer and PO number may only appear once.",
        ]),
      );
    }
  });

  it("treats numeric formatting and JSON key order as unchanged", () => {
    const proposed = businessDataDocumentSchema.parse({
      version: 1,
      purchaseOrders: [formalOrder],
    }).purchaseOrders[0];
    if (!proposed) throw new Error("Expected a parsed purchase order");
    expect(
      businessPurchaseOrderDifferences(
        {
          batchNumber: "K1",
          colorOriginal: null,
          colorZh: "藏青",
          currency: "USD",
          customerStyle: "STYLE-001",
          descriptionOriginal: null,
          descriptionZh: "针织上衣",
          destinationAddress: null,
          destinationCountry: "GB",
          exFactoryDate: "2026-10-15",
          extraData: { source: "approved-order" },
          freightMethodOriginal: null,
          freightMethodZh: null,
          id: "00000000-0000-4000-8000-000000000001",
          orderDate: "2026-08-29",
          orderedQuantity: 1_000,
          rowVersion: 1,
          unitPrice: "12.3400",
        },
        proposed,
      ),
    ).toEqual([]);
  });

  it("reports conflicting formal fields without overwriting them", () => {
    const proposed = businessDataDocumentSchema.parse({
      version: 1,
      purchaseOrders: [formalOrder],
    }).purchaseOrders[0];
    if (!proposed) throw new Error("Expected a parsed purchase order");
    const differences = businessPurchaseOrderDifferences(
      {
        batchNumber: "K1",
        colorOriginal: null,
        colorZh: "黑色",
        currency: "USD",
        customerStyle: "STYLE-001",
        descriptionOriginal: null,
        descriptionZh: "针织上衣",
        destinationAddress: null,
        destinationCountry: "GB",
        exFactoryDate: "2026-10-15",
        extraData: { source: "approved-order" },
        freightMethodOriginal: null,
        freightMethodZh: null,
        id: "00000000-0000-4000-8000-000000000001",
        orderDate: "2026-08-29",
        orderedQuantity: 900,
        rowVersion: 2,
        unitPrice: "12.3400",
      },
      proposed,
    );

    expect(differences).toEqual(["colorZh", "orderedQuantity"]);
  });
});
