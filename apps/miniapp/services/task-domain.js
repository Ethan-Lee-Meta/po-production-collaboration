function progressPercent(task) {
  if (!task.orderedQuantity) return 0;
  return Math.min(
    100,
    Math.round((task.releasedQuantity / task.orderedQuantity) * 100),
  );
}

function fieldInputType(field) {
  if (field.type === "date") return "date";
  if (field.type === "datetime") return "datetime";
  if (field.type === "number") return "number";
  return "text";
}

function updatePayload(field, draft, overproductionConfirmed = false) {
  const expectedVersion = field.status?.version ?? 0;
  if (field.type === "number") {
    return {
      kind: "quantity",
      addition: Number(draft),
      expectedVersion,
      overproductionConfirmed,
    };
  }
  if (field.type === "boolean") {
    return { kind: "value", value: Boolean(draft), expectedVersion };
  }
  return { kind: "value", value: String(draft).trim(), expectedVersion };
}

module.exports = { fieldInputType, progressPercent, updatePayload };
