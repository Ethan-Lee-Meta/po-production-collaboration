const STYLE_IMAGE_MAX_BYTES = 8 * 1_024 * 1_024;

const acceptedExtensions = new Set(["jpg", "jpeg", "png", "webp"]);

function extensionFromPath(filePath) {
  const normalized = String(filePath || "").split(/[?#]/, 1)[0];
  const filename = normalized.split(/[\\/]/).pop() || "";
  const separator = filename.lastIndexOf(".");
  return separator >= 0 ? filename.slice(separator + 1).toLowerCase() : "";
}

function filenameFromPath(filePath) {
  const normalized = String(filePath || "").split(/[?#]/, 1)[0];
  return normalized.split(/[\\/]/).pop() || "style-image";
}

function validateStyleImageSelection(file) {
  if (!file?.tempFilePath) return "请选择要上传的款式图片。";
  if (!Number.isSafeInteger(file.size) || file.size <= 0) {
    return "请选择内容有效的图片文件。";
  }
  if (file.size > STYLE_IMAGE_MAX_BYTES) {
    return "款式图片不能超过 8 MB。";
  }
  const extension = extensionFromPath(file.tempFilePath);
  if (extension && !acceptedExtensions.has(extension)) {
    return "只允许上传 JPG、PNG 或 WebP 图片。";
  }
  return null;
}

function formatStyleImageBytes(sizeBytes) {
  if (sizeBytes < 1_024) return `${sizeBytes} B`;
  if (sizeBytes < 1_024 * 1_024) {
    return `${(sizeBytes / 1_024).toFixed(1)} KB`;
  }
  return `${(sizeBytes / 1_024 / 1_024).toFixed(2)} MB`;
}

function formatStyleImageDate(value) {
  if (!value) return "尚未记录";
  return String(value).slice(0, 16).replace("T", " ");
}

function styleImageSourceLabel(source) {
  return source === "import" ? "原始 PO 提取" : "人工上传";
}

function currentStyleImage(history) {
  if (!history?.items?.length) return null;
  return (
    history.items.find((image) => image.id === history.currentImageId) ||
    history.items[0] ||
    null
  );
}

function styleImageContext(task, field) {
  if (!task || task.stageKey !== "po_setup" || field?.type !== "image") {
    return null;
  }
  let uploadBlockedReason = null;
  if (!task.canEdit) {
    uploadBlockedReason =
      task.editBlockReason || "当前账号只能查看，不能替换款式图片。";
  } else if (task.purchaseOrderState !== "active") {
    uploadBlockedReason = "PO 已结束，不能再替换款式图片。";
  } else if (!field.status) {
    uploadBlockedReason = "图片字段尚未初始化，请重新激活或修复工作流。";
  }
  return {
    canUpload: uploadBlockedReason === null,
    uploadBlockedReason,
  };
}

function presentStyleImageHistory(history) {
  const currentImageId = history?.currentImageId || null;
  return (history?.items || []).map((image, index) => ({
    ...image,
    createdLabel: formatStyleImageDate(image.createdAt),
    creatorLabel: image.createdByName || "系统",
    isCurrent: image.id === currentImageId,
    previewPath: "",
    sizeLabel: formatStyleImageBytes(image.sizeBytes),
    sourceLabel: styleImageSourceLabel(image.source),
    versionLabel:
      image.id === currentImageId ? "当前版本" : `历史版本 ${index}`,
  }));
}

module.exports = {
  STYLE_IMAGE_MAX_BYTES,
  currentStyleImage,
  extensionFromPath,
  filenameFromPath,
  formatStyleImageBytes,
  presentStyleImageHistory,
  styleImageContext,
  styleImageSourceLabel,
  validateStyleImageSelection,
};
