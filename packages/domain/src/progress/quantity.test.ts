import { describe, expect, it } from "vitest";

import { validateQuantityUpdate } from "./quantity.js";

const downstreamInput = {
  addition: 200,
  currentQuantity: 300,
  orderedQuantity: 1_000,
  upstreamReleasedQuantity: 700,
  isFirstProductionNode: false,
  overproductionConfirmed: false,
  poState: "active" as const,
};

describe("validateQuantityUpdate", () => {
  it("accepts a partial cumulative quantity below the upstream release", () => {
    expect(validateQuantityUpdate(downstreamInput)).toEqual({
      accepted: true,
      code: "PARTIAL",
      cumulativeQuantity: 500,
      remainingUpstreamQuantity: 200,
      overproduced: false,
    });
  });

  it("allows a downstream node to use the exact released quantity", () => {
    expect(
      validateQuantityUpdate({ ...downstreamInput, addition: 400 }),
    ).toMatchObject({
      accepted: true,
      cumulativeQuantity: 700,
      remainingUpstreamQuantity: 0,
    });
  });

  it("rejects a downstream quantity above the direct upstream release", () => {
    expect(
      validateQuantityUpdate({ ...downstreamInput, addition: 401 }),
    ).toEqual({
      accepted: false,
      code: "UPSTREAM_LIMIT_EXCEEDED",
      attemptedQuantity: 701,
      maximumAllowedAddition: 400,
    });
  });

  it("requires explicit confirmation when the first node exceeds ordered quantity", () => {
    expect(
      validateQuantityUpdate({
        ...downstreamInput,
        addition: 1,
        currentQuantity: 1_000,
        upstreamReleasedQuantity: null,
        isFirstProductionNode: true,
      }),
    ).toEqual({
      accepted: false,
      code: "OVERPRODUCTION_CONFIRMATION_REQUIRED",
      attemptedQuantity: 1_001,
      maximumAllowedAddition: 0,
    });
  });

  it("accepts confirmed overproduction at the first production node", () => {
    expect(
      validateQuantityUpdate({
        ...downstreamInput,
        addition: 50,
        currentQuantity: 1_000,
        upstreamReleasedQuantity: null,
        isFirstProductionNode: true,
        overproductionConfirmed: true,
      }),
    ).toEqual({
      accepted: true,
      code: "COMPLETE",
      cumulativeQuantity: 1_050,
      remainingUpstreamQuantity: null,
      overproduced: true,
    });
  });

  it("allows later nodes to process upstream-confirmed overproduction", () => {
    expect(
      validateQuantityUpdate({
        ...downstreamInput,
        addition: 70,
        currentQuantity: 980,
        upstreamReleasedQuantity: 1_060,
      }),
    ).toEqual({
      accepted: true,
      code: "COMPLETE",
      cumulativeQuantity: 1_050,
      remainingUpstreamQuantity: 10,
      overproduced: true,
    });
  });

  it("rejects updates for a cancelled PO", () => {
    expect(
      validateQuantityUpdate({ ...downstreamInput, poState: "cancelled" }),
    ).toEqual({
      accepted: false,
      code: "PO_CANCELLED",
      attemptedQuantity: 500,
    });
  });

  it.each([0, -1, 1.5, Number.NaN])(
    "rejects invalid additions: %s",
    (addition) => {
      expect(
        validateQuantityUpdate({ ...downstreamInput, addition }),
      ).toMatchObject({
        accepted: false,
        code: "INVALID_QUANTITY",
      });
    },
  );
});
