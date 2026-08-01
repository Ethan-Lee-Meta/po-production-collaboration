export interface ReleaseCalculationInput {
  orderedQuantity: number;
  requiredNumericQuantities: readonly number[];
  requiredNonNumericFieldsSatisfied: boolean;
}

export function calculateReleasedQuantity(
  input: ReleaseCalculationInput,
): number {
  if (!input.requiredNonNumericFieldsSatisfied) {
    return 0;
  }

  if (
    !Number.isSafeInteger(input.orderedQuantity) ||
    input.orderedQuantity <= 0
  ) {
    return 0;
  }

  if (input.requiredNumericQuantities.length === 0) {
    return input.orderedQuantity;
  }

  if (
    input.requiredNumericQuantities.some(
      (value) => !Number.isSafeInteger(value) || value < 0,
    )
  ) {
    return 0;
  }

  return Math.min(...input.requiredNumericQuantities);
}
