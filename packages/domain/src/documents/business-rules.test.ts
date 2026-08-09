import { describe, expect, it } from "vitest";

import {
  applyCustomerProfileSelectionDefaults,
  type BusinessDocumentPurchaseOrder,
  calculateLineAmount,
  calculateYarnRequirement,
  escapeSpreadsheetFormula,
  preflightBusinessDocument,
  sanitizeArchiveFilename,
} from "./business-rules.js";

function purchaseOrder(
  overrides: Partial<BusinessDocumentPurchaseOrder> = {},
): BusinessDocumentPurchaseOrder {
  return {
    customerId: "customer-1",
    destinationCountry: "GB",
    documentData: {
      cartonCount: 10,
      companyProfileId: "company-profile",
      countryOfOrigin: "CN",
      currency: "USD",
      grossWeightKg: "120",
      hsCode: "61102000",
      incoterm: "FOB",
      customerProfileId: "customer-profile",
      netWeightKg: "110",
      packingLines: [{ cartonFrom: 1, cartonTo: 10, quantity: 100 }],
      unitPrice: "12.3456",
      yarnLines: [
        {
          color: "Navy",
          composition: "100% Cotton",
          consumptionPerUnit: "0.35",
          count: "2/30NM",
          name: "Cotton yarn",
          unit: "kg",
          wastagePercent: "5",
        },
      ],
    },
    id: "po-1",
    orderedQuantity: 100,
    state: "active",
    ...overrides,
  };
}

describe("business document calculations", () => {
  it("fills blank role selections without overwriting explicit document choices", () => {
    expect(
      applyCustomerProfileSelectionDefaults(
        {
          consigneeProfileId: "temporary-consignee",
          customerProfileId: null,
        },
        {
          consigneeProfileId: "default-consignee",
          customerProfileId: "default-customer",
          notifyPartyProfileId: "default-notify",
        },
      ),
    ).toEqual({
      consigneeProfileId: "temporary-consignee",
      customerProfileId: "default-customer",
      notifyPartyProfileId: "default-notify",
    });
  });

  it("calculates money without floating point accumulation", () => {
    expect(calculateLineAmount(3, "12.3456")).toBe("37.0368");
  });

  it("calculates yarn requirement with wastage", () => {
    expect(calculateYarnRequirement(251, "0.35", "5")).toBe("92.2425");
  });
});

describe("business document preflight", () => {
  it("rejects mixed customers and incompatible invoice currencies", () => {
    const result = preflightBusinessDocument("commercial-invoice-v1", [
      purchaseOrder(),
      purchaseOrder({
        customerId: "customer-2",
        documentData: {
          ...purchaseOrder().documentData,
          currency: "GBP",
        },
        id: "po-2",
      }),
    ]);

    expect(result.ready).toBe(false);
    expect(result.issues.map(({ code }) => code)).toEqual(
      expect.arrayContaining(["MIXED_CUSTOMERS", "GROUPING_FIELD_MISMATCH"]),
    );
  });

  it("requires a reason when packed quantity differs from PO quantity", () => {
    const invalid = purchaseOrder({
      documentData: {
        ...purchaseOrder().documentData,
        packingLines: [{ cartonFrom: 1, cartonTo: 9, quantity: 90 }],
      },
    });
    expect(
      preflightBusinessDocument("packing-list-v1", [invalid]).issues.map(
        ({ code }) => code,
      ),
    ).toContain("PACKING_QUANTITY_MISMATCH");

    const explained = purchaseOrder({
      documentData: {
        ...invalid.documentData,
        packingVarianceReason: "客户要求分批出货",
      },
    });
    expect(
      preflightBusinessDocument("packing-list-v1", [explained]).ready,
    ).toBe(true);
  });

  it("rejects equivalent yarn lines that use different units", () => {
    const second = purchaseOrder({
      documentData: {
        ...purchaseOrder().documentData,
        yarnLines: [
          {
            ...purchaseOrder().documentData.yarnLines?.[0],
            color: "Navy",
            composition: "100% Cotton",
            consumptionPerUnit: "350",
            count: "2/30NM",
            name: "Cotton yarn",
            unit: "g",
            wastagePercent: "5",
          },
        ],
      },
      id: "po-2",
    });
    expect(
      preflightBusinessDocument("yarn-calculation-v1", [
        purchaseOrder(),
        second,
      ]).issues.map(({ code }) => code),
    ).toContain("YARN_UNIT_MISMATCH");
  });
});

describe("document output sanitization", () => {
  it("removes paths and unsafe filename characters", () => {
    expect(sanitizeArchiveFilename("../../PO:3079?.pdf")).toBe("PO_3079_.pdf");
  });

  it("protects spreadsheet cells from formula injection", () => {
    expect(escapeSpreadsheetFormula('=HYPERLINK("x")')).toBe(
      '\'=HYPERLINK("x")',
    );
    expect(escapeSpreadsheetFormula("Normal text")).toBe("Normal text");
  });
});
