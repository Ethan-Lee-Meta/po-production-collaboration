import { describe, expect, it } from "vitest";
import {
  assignImportBatchNumbers,
  duplicateImportBatchNumber,
} from "./import-batch-numbers.js";
import type { ParsedImportDraft } from "./types.js";

describe("import batch number review", () => {
  it("numbers rows across files and preserves manual choices on refresh", () => {
    const drafts: ParsedImportDraft[] = [
      { extraData: {} },
      { extraData: {}, batchNumber: "K28", batchNumberManual: true },
      { extraData: {} },
    ];
    assignImportBatchNumbers(drafts, {
      nextBatchNumber: "K27",
      existingOrders: [],
    });
    expect(drafts.map((d) => d.batchNumber)).toEqual(["K27", "K28", "K29"]);
    assignImportBatchNumbers(drafts, {
      nextBatchNumber: "K40",
      existingOrders: [],
    });
    expect(drafts.map((d) => d.batchNumber)).toEqual(["K40", "K28", "K41"]);
    expect(duplicateImportBatchNumber(drafts)).toBeUndefined();
  });
  it("keeps revisions on their existing batch and catches duplicate choices", () => {
    const drafts: ParsedImportDraft[] = [
      {
        customerCode: "next_uk",
        poNumber: "PO1",
        batchNumber: "K100",
        batchNumberManual: true,
        extraData: {},
      },
      { batchNumber: "K14", batchNumberManual: true, extraData: {} },
    ];
    assignImportBatchNumbers(drafts, {
      nextBatchNumber: "K27",
      existingOrders: [
        { customerCode: "NEXT_UK", poNumber: "PO1", batchNumber: "K14" },
      ],
    });
    expect(drafts[0]).toMatchObject({
      batchNumber: "K14",
      existingBatchNumber: "K14",
    });
    expect(duplicateImportBatchNumber(drafts)).toBe("K14");
  });
});
