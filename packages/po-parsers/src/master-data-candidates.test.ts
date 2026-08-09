import { describe, expect, it } from "vitest";

import type { ExtractedField } from "./contracts.js";
import {
  extractExplicitPdfMasterDataFields,
  extractMasterDataCandidates,
} from "./master-data-candidates.js";
import type { PdfContent } from "./readers/pdf-reader.js";

function field(
  key: string,
  value: string,
  options: Partial<ExtractedField> = {},
): ExtractedField {
  return {
    confidence: 0.98,
    key,
    originalValue: value,
    provenance: { sheet: "Reference", sourceText: `${key}: ${value}` },
    ...options,
  };
}

describe("extractMasterDataCandidates", () => {
  it("rejects an adjacent PDF label flattened into a master-data value", () => {
    const text = "Ship To: Ship via : OCEAN";
    const content: PdfContent = {
      fragments: [],
      lines: [{ page: 1, text, x: 0, y: 100 }],
      pageCount: 1,
      text,
    };

    expect(extractExplicitPdfMasterDataFields(content)).toEqual([]);
  });

  it("groups explicit bill-to, consignee, and notify-party fields", () => {
    const candidates = extractMasterDataCandidates(
      [
        field("customerCode", "demo", { normalizedValue: "DEMO" }),
        field("billToLegalName", " Demo Retail Ltd "),
        field("billToAddress", "1 Example Road\nLondon"),
        field("billToTaxNumber", "GB-000000"),
        field("consigneeLegalName", "Demo Warehouse", {
          groupKey: "delivery-a",
        }),
        field("consigneeAddress", "2 Sample Park", {
          groupKey: "delivery-a",
        }),
        field("notifyPartyLegalName", "Demo Forwarder", {
          groupKey: "notify-a",
        }),
      ],
      { confidence: 0.99, customerCode: "DEMO", reasons: ["fixture"] },
    );

    expect(candidates).toHaveLength(3);
    expect(candidates).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          customerCode: "DEMO",
          proposedData: expect.objectContaining({
            address: "1 Example Road London",
            legalName: "Demo Retail Ltd",
            taxNumber: "GB-000000",
          }),
          role: "customer",
        }),
        expect.objectContaining({
          proposedData: expect.objectContaining({
            legalName: "Demo Warehouse",
          }),
          role: "consignee",
        }),
        expect.objectContaining({ role: "notify_party" }),
      ]),
    );
  });

  it("ignores transaction, bank, unprovenanced, and low-confidence fields", () => {
    const candidates = extractMasterDataCandidates(
      [
        field("destinationAddress", "Transaction destination"),
        field("customerBankAccountNumber", "00000000"),
        field("billToAddress", "No source", { provenance: {} }),
        field("billToTaxNumber", "Uncertain", { confidence: 0.74 }),
      ],
      { confidence: 0.9, reasons: ["fixture"] },
    );

    expect(candidates).toEqual([]);
  });

  it("keeps an unmatched explicit party as an auditable unassigned candidate", () => {
    const [candidate] = extractMasterDataCandidates(
      [field("billToLegalName", "Unmapped Trading Ltd")],
      { confidence: 0.82, reasons: ["explicit source"] },
    );

    expect(candidate).toMatchObject({
      customerReferences: ["Unmapped Trading Ltd"],
      proposedData: { legalName: "Unmapped Trading Ltd" },
      role: "customer",
    });
    expect(candidate?.fieldSources[0]).toMatchObject({
      key: "legalName",
      sheet: "Reference",
    });
  });
});
