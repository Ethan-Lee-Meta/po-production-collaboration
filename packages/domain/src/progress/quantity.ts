export type QuantityUpdateCode =
  | "PARTIAL"
  | "COMPLETE"
  | "INVALID_QUANTITY"
  | "PO_CANCELLED"
  | "UPSTREAM_LIMIT_EXCEEDED"
  | "OVERPRODUCTION_CONFIRMATION_REQUIRED";

export interface QuantityUpdateInput {
  addition: number;
  currentQuantity: number;
  orderedQuantity: number;
  upstreamReleasedQuantity: number | null;
  isFirstProductionNode: boolean;
  overproductionConfirmed: boolean;
  poState: "active" | "completed" | "cancelled";
}

export interface AcceptedQuantityUpdate {
  accepted: true;
  code: "PARTIAL" | "COMPLETE";
  cumulativeQuantity: number;
  remainingUpstreamQuantity: number | null;
  overproduced: boolean;
}

export interface RejectedQuantityUpdate {
  accepted: false;
  code: Exclude<QuantityUpdateCode, "PARTIAL" | "COMPLETE">;
  attemptedQuantity: number;
  maximumAllowedAddition?: number;
}

export type QuantityUpdateResult =
  | AcceptedQuantityUpdate
  | RejectedQuantityUpdate;

function isNonNegativeInteger(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

export function validateQuantityUpdate(
  input: QuantityUpdateInput,
): QuantityUpdateResult {
  const attemptedQuantity = input.currentQuantity + input.addition;

  if (
    !Number.isSafeInteger(input.addition) ||
    input.addition <= 0 ||
    !isNonNegativeInteger(input.currentQuantity) ||
    !Number.isSafeInteger(input.orderedQuantity) ||
    input.orderedQuantity <= 0 ||
    (input.upstreamReleasedQuantity !== null &&
      !isNonNegativeInteger(input.upstreamReleasedQuantity))
  ) {
    return { accepted: false, code: "INVALID_QUANTITY", attemptedQuantity };
  }

  if (input.poState === "cancelled") {
    return { accepted: false, code: "PO_CANCELLED", attemptedQuantity };
  }

  if (input.isFirstProductionNode) {
    if (
      attemptedQuantity > input.orderedQuantity &&
      !input.overproductionConfirmed
    ) {
      return {
        accepted: false,
        code: "OVERPRODUCTION_CONFIRMATION_REQUIRED",
        attemptedQuantity,
        maximumAllowedAddition: Math.max(
          0,
          input.orderedQuantity - input.currentQuantity,
        ),
      };
    }
  } else {
    const upstreamLimit = input.upstreamReleasedQuantity ?? 0;
    if (attemptedQuantity > upstreamLimit) {
      return {
        accepted: false,
        code: "UPSTREAM_LIMIT_EXCEEDED",
        attemptedQuantity,
        maximumAllowedAddition: Math.max(
          0,
          upstreamLimit - input.currentQuantity,
        ),
      };
    }
  }

  const remainingUpstreamQuantity = input.isFirstProductionNode
    ? null
    : Math.max(0, (input.upstreamReleasedQuantity ?? 0) - attemptedQuantity);

  return {
    accepted: true,
    code: attemptedQuantity >= input.orderedQuantity ? "COMPLETE" : "PARTIAL",
    cumulativeQuantity: attemptedQuantity,
    remainingUpstreamQuantity,
    overproduced: attemptedQuantity > input.orderedQuantity,
  };
}
