function progressPercent(task) {
  if (!task.orderedQuantity) return 0;
  return Math.min(
    100,
    Math.round((task.releasedQuantity / task.orderedQuantity) * 100),
  );
}

function fieldInputType(field) {
  if (field.type === "number") return "number";
  if (field.type === "date" || field.type === "datetime") return "date";
  // Older workflow snapshots store some calendar columns as text.
  if (field.type === "text" && /_(at|date)$/.test(field.key)) return "date";
  return "text";
}

function twoDigits(value) {
  return String(value).padStart(2, "0");
}

function dateDraftParts(value) {
  const parts =
    /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})([T ](\d{1,2}):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.exec(
      String(value ?? "").trim(),
    );
  if (parts) {
    const [, year, month, day, recordedTime, hour] = parts;
    const date = `${year}-${twoDigits(month)}-${twoDigits(day)}`;
    const calendarDay = new Date(`${date}T00:00:00Z`);
    if (
      Number(year) > 0 &&
      Number.isFinite(calendarDay.getTime()) &&
      calendarDay.toISOString().startsWith(date) &&
      (hour === undefined || Number(hour) < 24)
    ) {
      return { draftDate: date, recordedTime: recordedTime || "" };
    }
  }
  return { draftDate: "", recordedTime: "" };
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

function readOnlyReason(task) {
  if (task.canEdit) return "";
  switch (task.editBlockReason) {
    case "read_only_account":
      return "当前账号没有更新进度的权限。";
    case "purchase_order_inactive":
      return `订单状态为“${poStateLabels[task.purchaseOrderState] || "非生产中"}”，当前只可查看。`;
    case "task_not_ready":
      return task.state === "locked"
        ? "请等待上游节点放行后再填写。"
        : `本节点${progressStateLabels[task.state] || "暂不可编辑"}，当前只可查看。`;
    case "task_not_assigned":
      return task.roleLabel
        ? `此节点由“${task.roleLabel}”岗位办理，当前账号没有该岗位权限。`
        : "当前账号的岗位不能办理此节点。";
    default:
      return "当前账号只能查看此节点，请联系管理员核对分工和上游进度。";
  }
}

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
  dateDraftParts,
  didFieldUpdateCommit,
  fieldInputType,
  poStateLabels,
  progressPercent,
  progressStateLabels,
  readOnlyReason,
  statusValue,
  updatePayload,
};
