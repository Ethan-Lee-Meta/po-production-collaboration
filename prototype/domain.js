export function validateQuantityUpdate({ current, upstreamLimit, addition }) {
  const normalizedCurrent = Number(current);
  const normalizedLimit = Number(upstreamLimit);
  const normalizedAddition = Number(addition);

  if (!Number.isFinite(normalizedAddition) || normalizedAddition <= 0) {
    return {
      valid: false,
      code: "INVALID_ADDITION",
      message: "请输入本次新增完成数量。",
      total: normalizedCurrent,
    };
  }

  const total = normalizedCurrent + normalizedAddition;
  const maxAddition = Math.max(0, normalizedLimit - normalizedCurrent);
  if (total > normalizedLimit) {
    return {
      valid: false,
      code: "UPSTREAM_LIMIT",
      message: `超过上游可用数量，最多还可新增 ${maxAddition} 件。`,
      total,
      maxAddition,
    };
  }

  return {
    valid: true,
    code: total === normalizedLimit ? "COMPLETE" : "PARTIAL",
    message: "",
    total,
    maxAddition: normalizedLimit - total,
  };
}

export function calculateReleasedQuantity(requiredNumericValues) {
  if (!requiredNumericValues.length) return 0;
  return Math.min(...requiredNumericValues.map(Number));
}
