import { describe, expect, it } from "vitest";

import { calculateReleasedQuantity } from "./release.js";

describe("calculateReleasedQuantity", () => {
  it("uses the minimum of all required numeric fields", () => {
    expect(
      calculateReleasedQuantity({
        orderedQuantity: 1_000,
        requiredNumericQuantities: [700, 680, 720],
        requiredNonNumericFieldsSatisfied: true,
      }),
    ).toBe(680);
  });

  it("releases nothing until required text and boolean fields are satisfied", () => {
    expect(
      calculateReleasedQuantity({
        orderedQuantity: 1_000,
        requiredNumericQuantities: [700],
        requiredNonNumericFieldsSatisfied: false,
      }),
    ).toBe(0);
  });

  it("releases the ordered quantity when a stage has no required numeric field", () => {
    expect(
      calculateReleasedQuantity({
        orderedQuantity: 1_000,
        requiredNumericQuantities: [],
        requiredNonNumericFieldsSatisfied: true,
      }),
    ).toBe(1_000);
  });

  it("preserves an overproduction release from the first node", () => {
    expect(
      calculateReleasedQuantity({
        orderedQuantity: 1_000,
        requiredNumericQuantities: [1_080, 1_050],
        requiredNonNumericFieldsSatisfied: true,
      }),
    ).toBe(1_050);
  });
});
