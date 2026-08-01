import { describe, expect, it } from "vitest";

import {
  groupPurchaseOrdersByCustomer,
  type DocumentPurchaseOrder,
  type DocumentTemplateRule,
  validateDocumentCompatibility,
} from "./compatibility.js";

const invoiceTemplate: DocumentTemplateRule = {
  id: "commercial-invoice",
  title: "Commercial invoice",
  scope: "multi",
  customerPolicy: "single",
  allowedPoStates: ["active", "completed"],
  requiredEqualFields: ["currency", "destinationCountry"],
  requiredFields: ["currency", "destinationCountry", "unitPrice"],
  availability: "available",
};

const purchaseOrders: DocumentPurchaseOrder[] = [
  {
    id: "po-a",
    customerId: "wallis",
    state: "active",
    data: { currency: "GBP", destinationCountry: "GB", unitPrice: 12.5 },
  },
  {
    id: "po-b",
    customerId: "wallis",
    state: "completed",
    data: { currency: "GBP", destinationCountry: "GB", unitPrice: 14 },
  },
];

describe("validateDocumentCompatibility", () => {
  it("accepts compatible same-customer POs", () => {
    expect(
      validateDocumentCompatibility(invoiceTemplate, purchaseOrders),
    ).toEqual({
      compatible: true,
      issues: [],
    });
  });

  it("reports mixed customers and grouping differences together", () => {
    const result = validateDocumentCompatibility(invoiceTemplate, [
      purchaseOrders[0] as DocumentPurchaseOrder,
      {
        ...(purchaseOrders[1] as DocumentPurchaseOrder),
        customerId: "jaded-london",
        data: { currency: "USD", destinationCountry: "US", unitPrice: 14 },
      },
    ]);

    expect(result.compatible).toBe(false);
    expect(result.issues.map(({ code }) => code)).toEqual([
      "MIXED_CUSTOMERS",
      "GROUPING_FIELD_MISMATCH",
      "GROUPING_FIELD_MISMATCH",
    ]);
  });

  it("identifies every PO missing required data", () => {
    const result = validateDocumentCompatibility(invoiceTemplate, [
      {
        ...(purchaseOrders[0] as DocumentPurchaseOrder),
        data: { currency: "GBP", destinationCountry: "GB", unitPrice: "" },
      },
      {
        ...(purchaseOrders[1] as DocumentPurchaseOrder),
        data: { currency: "GBP", destinationCountry: "GB" },
      },
    ]);

    expect(result.issues).toContainEqual({
      code: "MISSING_REQUIRED_FIELD",
      field: "unitPrice",
      poIds: ["po-a", "po-b"],
    });
  });

  it("keeps reserved future templates visible but not generatable", () => {
    const result = validateDocumentCompatibility(
      { ...invoiceTemplate, availability: "reserved" },
      purchaseOrders,
    );

    expect(result.compatible).toBe(false);
    expect(result.issues[0]).toEqual({
      code: "TEMPLATE_UNAVAILABLE",
      availability: "reserved",
    });
  });

  it("enforces exactly one PO for a single-PO template", () => {
    const result = validateDocumentCompatibility(
      { ...invoiceTemplate, scope: "single" },
      purchaseOrders,
    );

    expect(result.issues).toContainEqual({
      code: "SINGLE_PO_ONLY",
      poIds: ["po-a", "po-b"],
    });
  });
});

describe("groupPurchaseOrdersByCustomer", () => {
  it("creates stable customer groups for mixed internal exports", () => {
    const groups = groupPurchaseOrdersByCustomer([
      purchaseOrders[0] as DocumentPurchaseOrder,
      {
        ...(purchaseOrders[1] as DocumentPurchaseOrder),
        customerId: "jaded-london",
      },
    ]);

    expect([...groups.keys()]).toEqual(["wallis", "jaded-london"]);
    expect(groups.get("wallis")?.map(({ id }) => id)).toEqual(["po-a"]);
  });
});
