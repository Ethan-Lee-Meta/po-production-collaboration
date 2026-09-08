import { describe, expect, it } from "vitest";
import { extractMasterDataCandidates } from "../master-data-candidates.js";
import type { PdfContent } from "../readers/pdf-reader.js";
import type { XlsxCell, XlsxContent } from "../readers/xlsx-reader.js";
import {
  BoohooPurchaseOrderParser,
  extractBoohooFields,
} from "./boohoo-parser.js";
import {
  extractJadedFields,
  JadedLondonPurchaseOrderParser,
} from "./jaded-parser.js";
import { extractNextFields, NextPurchaseOrderParser } from "./next-parser.js";
import {
  extractUrbanOutfittersFields,
  UrbanOutfittersPurchaseOrderParser,
} from "./urban-outfitters-parser.js";

function pdf(text: string): PdfContent {
  const lines = text.split("\n").map((line, index) => ({
    page: 1,
    text: line,
    x: 0,
    y: 1000 - index * 10,
  }));
  return { fragments: [], lines, pageCount: 1, text };
}

function cell(
  address: string,
  row: number,
  column: number,
  text: string,
): XlsxCell {
  return {
    address,
    column,
    isMerged: false,
    rawValue: text,
    row,
    text,
  };
}

describe("verified customer parsers", () => {
  it("normalizes the Boohoo-group PO fields without matching an email brand", async () => {
    const content = pdf(`Exported by person@debenhams.com
wallis Purchase Order
boohoo.com UK Limited
Destination Country GB
Purchase Order No 0003446123
Freight Method Sea
Date Order Placed 19/03/2026
Ex Factory Date 15/06/2026
All Amounts in USD
Longline
BYY15526- Seam
1 REF Knitted S 1234567890123 50 Each 11.00 550.00
148-30 Cardigan
navy
TOTAL UNITS BY COLOUR TOTAL UNITS 251
TOTAL NET 2761.00
navy 251`);
    const parser = new BoohooPurchaseOrderParser();

    const drafts = await parser.normalize(extractBoohooFields(content));

    expect(drafts[0]).toMatchObject({
      colorZh: "藏青色",
      customerCode: "WALLIS",
      customerStyle: "BYY15526",
      exFactoryDate: "2026-06-15",
      orderedQuantity: 251,
      poNumber: "0003446123",
    });
  });

  it("handles Jaded descriptions whether the size dash is on the same line", async () => {
    const content = pdf(`Purchase Order
Jaded London
Transport Method: Air
Created Date Ex Factory Date Ref Supplier Inv. No.
01/07/2026 11/09/2026 PO-3079723
SKUs Barcode Product Description Size Qty Unit Price Currency PO Line Total
JMKW6865_X 5057171443285 STARS AND STRIPE APPLIQUE DORNAN KNIT XXS 10 15.5 155.00
XS - XXS
Tax Invoice Total (GBP): 3115.50
Total Unit Qty: 201`);
    const parser = new JadedLondonPurchaseOrderParser();

    const drafts = await parser.normalize(extractJadedFields(content));

    expect(drafts[0]).toMatchObject({
      customerStyle: "JMKW6865",
      descriptionOriginal: "STARS AND STRIPE APPLIQUE DORNAN KNIT",
      orderedQuantity: 201,
      unitPrice: 15.5,
    });
  });

  it("uses the standalone Urban Outfitters description row", async () => {
    const content = pdf(`Purchase Order #: EU0000801796
URBAN EU
Order date : January 19, 2026 Currency : USD
Ship date : July 10, 2026
Ship via : OCEAN
Pack Type Vendor Style Item Number Size SKU Qty Qty UM Pack Qty Total Units Unit Retail Unit Cost
No Color Color Cost
LOOM ZIP THRU LOOSE KNIT
1 LOOSE LMZIPTHRU 0231-95060 YELLOW YELLOW XS 1 35 65.00 16.50 577.50
Totals : 500`);
    const parser = new UrbanOutfittersPurchaseOrderParser();

    const drafts = await parser.normalize(
      extractUrbanOutfittersFields(content),
    );

    expect(drafts[0]).toMatchObject({
      colorZh: "黄色",
      customerStyle: "LMZIPTHRU",
      descriptionOriginal: "LOOM ZIP THRU LOOSE KNIT",
      orderedQuantity: 500,
    });
  });

  it("creates one NEXT draft per item block and retains partial dates", async () => {
    const cells = [
      cell("C1", 1, 3, "Contract Confirmation Report"),
      cell("C3", 3, 3, "Item Number"),
      cell("D3", 3, 4, "V89146"),
      cell("C4", 4, 3, "Item Description"),
      cell("D4", 4, 4, "P SQN BW XMS JM RED"),
      cell("D6", 6, 4, "Destination"),
      cell("E6", 6, 5, "Transport Mode"),
      cell("F6", 6, 6, "Contract No"),
      cell("H6", 6, 8, "Ex-Factory Date"),
      cell("I6", 6, 9, "Total"),
      cell("D7", 7, 4, "NEXT UK"),
      cell("E7", 7, 5, "Sea"),
      cell("F7", 7, 6, "WM8453222"),
      cell("H7", 7, 8, "21/06"),
      cell("I7", 7, 9, "500"),
      cell("C10", 10, 3, "Item Number"),
      cell("D10", 10, 4, "V98460"),
      cell("C11", 11, 3, "Item Description"),
      cell("D11", 11, 4, "SECOND ITEM"),
      cell("D13", 13, 4, "Destination"),
      cell("E13", 13, 5, "Transport Mode"),
      cell("F13", 13, 6, "Contract No"),
      cell("H13", 13, 8, "Ex-Factory Date"),
      cell("I13", 13, 9, "Total"),
      cell("D14", 14, 4, "NEXT UK"),
      cell("E14", 14, 5, "Sea"),
      cell("F14", 14, 6, "WM8453251"),
      cell("H14", 14, 8, "14/06"),
      cell("I14", 14, 9, "1300"),
    ];
    const content: XlsxContent = {
      sheets: [{ cells, name: "Contract Confirmation" }],
    };
    const parser = new NextPurchaseOrderParser();

    const drafts = await parser.normalize(
      extractNextFields(content, new Date("2026-06-01T00:00:00.000Z")),
    );

    expect(drafts).toHaveLength(2);
    expect(drafts[0]).toMatchObject({
      customerStyle: "V89146",
      exFactoryDate: "2026-06-21",
      extraData: { exFactoryDatePartial: "21/06" },
      orderedQuantity: 500,
      poNumber: "WM8453222",
    });
  });

  it("extracts source-backed party fields from explicit labels without fixed cells", () => {
    const content: XlsxContent = {
      sheets: [
        {
          name: "Customer Reference",
          cells: [
            cell("B2", 2, 2, "Bill To Legal Name"),
            cell("E2", 2, 5, "Example Retail Limited"),
            cell("B5", 5, 2, "Bill To Address"),
            cell("D5", 5, 4, "10 Example Street, London"),
            cell("A9", 9, 1, "Notify Party"),
            cell("C9", 9, 3, "Example Logistics Limited"),
          ],
        },
      ],
    };

    const fields = extractNextFields(content);
    const candidates = extractMasterDataCandidates(fields, {
      confidence: 0.99,
      customerCode: "NEXT_UK",
      reasons: ["fixture"],
    });

    expect(candidates).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          customerCode: "NEXT_UK",
          proposedData: expect.objectContaining({
            address: "10 Example Street, London",
            legalName: "Example Retail Limited",
          }),
          role: "customer",
        }),
        expect.objectContaining({
          proposedData: { legalName: "Example Logistics Limited" },
          role: "notify_party",
        }),
      ]),
    );
  });

  it("does not turn an unlabeled destination address into a consignee profile", () => {
    const content = pdf(`Purchase Order #: EU0000801796
URBAN EU
Order date : January 19, 2026 Currency : USD
Ship date : July 10, 2026
Ship via : OCEAN
URBN PETERBOROUGH
UNIT 3, FORLI
ALWALTON HILL
PETERBOROUGH`);

    const candidates = extractMasterDataCandidates(
      extractUrbanOutfittersFields(content),
      {
        confidence: 0.99,
        customerCode: "URBAN_OUTFITTERS",
        reasons: ["fixture"],
      },
    );

    expect(candidates).toEqual([]);
  });

  it("extracts a cleaned Urban Outfitters ship-to candidate from flattened columns", () => {
    const content = pdf(`Purchase Order #: EU0000801796
URBAN EU
Order date : January 19, 2026 Currency : USD
Ship date : July 10, 2026
Ship To: Ship via : OCEAN
URBAN EU Pre-Ticket : Y VAT Code : 684936382
URBN PETERBOROUGH FULFILMENT CENTER Season : Booking PO#: 801796-02
UNIT 3, FORLI STRADA Channel : OMNI
ALWALTON HILL
PETERBOROUGH, , PE7 3HH, GB
Row Vendor Ticket Extended
Pack Type Vendor Style Item Number Size SKU Qty Qty UM Pack Qty Total Units Unit Retail Unit Cost
No Color Color Cost
LOOM ZIP THRU LOOSE KNIT
1 LOOSE LMZIPTHRU 0231-95060 YELLOW YELLOW XS 1 35 65.00 16.50 577.50
Totals : 500`);

    const candidates = extractMasterDataCandidates(
      extractUrbanOutfittersFields(content),
      {
        confidence: 0.99,
        customerCode: "URBAN_OUTFITTERS",
        reasons: ["fixture"],
      },
    );

    expect(candidates).toEqual([
      expect.objectContaining({
        confidence: 0.9,
        customerCode: "URBAN_OUTFITTERS",
        proposedData: {
          address:
            "UNIT 3, FORLI STRADA ALWALTON HILL PETERBOROUGH, , PE7 3HH, GB",
          countryCode: "GB",
          legalName: "URBN PETERBOROUGH FULFILMENT CENTER",
        },
        role: "consignee",
      }),
    ]);
    expect(candidates[0]?.fieldSources).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          confidence: 0.9,
          key: "legalName",
          page: 1,
        }),
        expect.objectContaining({
          confidence: 0.9,
          key: "address",
          page: 1,
        }),
      ]),
    );
  });

  it("moves NEXT January and February dates to the next year for year-end uploads", async () => {
    const { inferNextExFactoryDate } = await import("./next-parser.js");

    expect(
      inferNextExFactoryDate("15/01", new Date("2026-11-20T04:00:00Z")),
    ).toBe("2027-01-15");
    expect(
      inferNextExFactoryDate("02/02", new Date("2026-12-18T04:00:00Z")),
    ).toBe("2027-02-02");
    expect(
      inferNextExFactoryDate("15/01", new Date("2026-10-20T04:00:00Z")),
    ).toBe("2027-01-15");
    expect(
      inferNextExFactoryDate("15/01", new Date("2026-08-20T04:00:00Z")),
    ).toBe("2026-01-15");
  });
});
