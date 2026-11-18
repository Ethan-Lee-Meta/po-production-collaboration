function progressPercent(task) {
  if (!task.orderedQuantity) return 0;
  return Math.min(
    100,
    Math.round((task.releasedQuantity / task.orderedQuantity) * 100),
  );
}

function fieldInputType(field) {
  if (["number", "date", "datetime"].includes(field.type)) return field.type;
  // V3 keeps some date columns as free text. Offer a calendar alongside typing.
  if (field.type === "text" && /_(at|date)$/.test(field.key)) return "date";
  return "text";
}

function twoDigits(value) {
  return String(value).padStart(2, "0");
}

function localPickerValues(now = new Date()) {
  return {
    date: `${now.getFullYear()}-${twoDigits(now.getMonth() + 1)}-${twoDigits(now.getDate())}`,
    time: `${twoDigits(now.getHours())}:${twoDigits(now.getMinutes())}`,
  };
}

function dateDraftParts(value) {
  const parts =
    /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T ](\d{1,2}):([0-5]\d)((?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?))?$/.exec(
      String(value ?? "").trim(),
    );
  if (parts) {
    const [, year, month, day, hour, minute, timeSuffix] = parts;
    const date = `${year}-${twoDigits(month)}-${twoDigits(day)}`;
    const calendarDay = new Date(`${date}T00:00:00Z`);
    if (
      Number.isFinite(calendarDay.getTime()) &&
      calendarDay.toISOString().startsWith(date) &&
      (hour === undefined || Number(hour) < 24)
    ) {
      return {
        draftDate: date,
        draftTime: hour ? `${twoDigits(hour)}:${minute}` : "",
        timeSuffix: timeSuffix || "",
      };
    }
  }
  return { draftDate: "", draftTime: "", timeSuffix: "" };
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
  dateDraftParts,
  didFieldUpdateCommit,
  fieldInputType,
  localPickerValues,
  poStateLabels,
  progressPercent,
  progressStateLabels,
  statusValue,
  updatePayload,
};
