import { describe, expect, it } from "vitest";

import { validateDrafts } from "./parser-utils.js";

describe("validateDrafts", () => {
  it("does not request Chinese fields when all source PO fields are present", () => {
    const issues = validateDrafts([
      {
        customerCode: "JADED_LONDON",
        poNumber: "PO-88",
        customerStyle: "JL-2026-8",
        colorOriginal: "Black",
        destinationCountry: "GB",
        orderedQuantity: 120,
        orderDate: "2026-07-28",
        exFactoryDate: "2026-09-15",
        extraData: {},
      },
    ]);

    expect(issues).toEqual([]);
  });
});
