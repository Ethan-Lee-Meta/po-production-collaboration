function progressPercent(task) {
  if (!task.orderedQuantity) return 0;
  return Math.min(
    100,
    Math.round((task.releasedQuantity / task.orderedQuantity) * 100),
  );
}

function fieldInputType(field) {
  if (field.type === "date") return "date";
  if (field.type === "number") return "number";
  return "text";
}

function buildQuery(filters) {
  const entries = Object.entries(filters)
    .filter(
      ([, value]) => value !== "" && value !== null && value !== undefined,
    )
    .map(
      ([key, value]) =>
        `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`,
    );
  return entries.length ? `?${entries.join("&")}` : "";
}

const poStateLabels = {
  draft: "草稿",
  review: "待核对",
  active: "生产中",
  completed: "已完成",
  cancelled: "已取消",
};

const progressStateLabels = {
  locked: "等待上游",
  ready: "可处理",
  partial: "部分完成",
  complete: "已完成",
  closed: "手动完成",
  skipped: "已跳过",
};

function statusValue(field) {
  if (field.applicable === false) return "本批号不适用";
  if (!field.status) return "未填写";
  if (field.type === "number") {
    return `${field.status.numericValue || 0}${field.unit || ""}`;
  }
  if (field.type === "boolean") {
    return field.status.value === true ? "完成" : "未完成";
  }
  if (field.type === "image") {
    return field.status.value ? "已上传图片" : "无图片";
  }
  return field.status.value || "未填写";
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

function didFieldUpdateCommit(previousField, draft, refreshedField) {
  const previousStatus = previousField?.status;
  const refreshedStatus = refreshedField?.status;
  if (
    !previousStatus ||
    !refreshedStatus ||
    refreshedStatus.version !== previousStatus.version + 1
  ) {
    return false;
  }
  if (previousField.type === "number") {
    return (
      refreshedStatus.numericValue ===
      (previousStatus.numericValue || 0) + Number(draft)
    );
  }
  if (previousField.type === "boolean") {
    return refreshedStatus.value === Boolean(draft);
  }
  return refreshedStatus.value === String(draft).trim();
}

module.exports = {
  buildQuery,
  didFieldUpdateCommit,
  fieldInputType,
  poStateLabels,
  progressPercent,
  progressStateLabels,
  statusValue,
  updatePayload,
};
