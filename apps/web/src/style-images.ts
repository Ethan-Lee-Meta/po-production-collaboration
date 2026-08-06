import type {
  AuthSession,
  PurchaseOrderProgress,
  WorkflowField,
  WorkflowTaskDetail,
} from "./types.js";

export const STYLE_IMAGE_MAX_BYTES = 8 * 1_024 * 1_024;

const acceptedMediaTypes = new Set(["image/jpeg", "image/png", "image/webp"]);
const acceptedExtensions = new Set(["jpg", "jpeg", "png", "webp"]);

export interface StyleImageRecord {
  id: string;
  purchaseOrderId: string;
  source: "import" | "manual";
  originalName: string;
  mediaType: string;
  sha256: string;
  sizeBytes: number;
  createdBy: string | null;
  createdByName: string | null;
  createdAt: string;
  contentUrl: string;
}

export interface StyleImageHistory {
  currentImageId: string | null;
  items: StyleImageRecord[];
}

export interface StyleImageUploadResult {
  currentImageId: string;
  previousImageId: string | null;
  field: { version: number };
  image: StyleImageRecord;
}

export interface StyleImageFileLike {
  name: string;
  size: number;
  type: string;
}

export interface StyleImageContext {
  task: WorkflowTaskDetail;
  field: WorkflowField;
  canUpload: boolean;
  uploadBlockedReason: string | null;
}

export function validateStyleImageFile(
  file: StyleImageFileLike,
): string | null {
  if (!Number.isSafeInteger(file.size) || file.size <= 0) {
    return "请选择内容有效的图片文件。";
  }
  if (file.size > STYLE_IMAGE_MAX_BYTES) {
    return "款式图片不能超过 8 MB。";
  }
  const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
  if (
    !acceptedExtensions.has(extension) ||
    !acceptedMediaTypes.has(file.type)
  ) {
    return "只允许上传 JPG、PNG 或 WebP 图片。";
  }
  return null;
}

export function styleImageSourceLabel(
  source: StyleImageRecord["source"],
): string {
  return source === "import" ? "原始 PO 提取" : "人工上传";
}

export function formatStyleImageBytes(sizeBytes: number): string {
  if (sizeBytes < 1_024) return `${sizeBytes} B`;
  if (sizeBytes < 1_024 * 1_024) return `${(sizeBytes / 1_024).toFixed(1)} KB`;
  return `${(sizeBytes / 1_024 / 1_024).toFixed(2)} MB`;
}

export function styleImageContext(
  progress: PurchaseOrderProgress,
  session: AuthSession,
): StyleImageContext | null {
  const task = progress.tasks.find(({ stageKey }) => stageKey === "po_setup");
  const field = task?.fields.find(({ key }) => key === "image");
  if (!task || !field) return null;

  const hasWritePermission =
    session.user.permissions.includes("progress.write");
  const ownsTask = task.assigneeUserId === session.user.id;
  const isAdministrator = session.user.roles.includes("administrator");
  const purchaseOrderActive = progress.purchaseOrder.state === "active";
  const hasVersion = field.status !== null;
  const canUpload =
    hasWritePermission &&
    purchaseOrderActive &&
    hasVersion &&
    (isAdministrator || ownsTask);

  let uploadBlockedReason: string | null = null;
  if (!hasWritePermission) uploadBlockedReason = "当前账号只有查看权限。";
  else if (!purchaseOrderActive)
    uploadBlockedReason = "PO 已结束，不能再替换款式图片。";
  else if (!hasVersion)
    uploadBlockedReason = "图片字段尚未初始化，请重新激活或修复工作流。";
  else if (!isAdministrator && !ownsTask)
    uploadBlockedReason = "仅管理员或 PO 建档节点负责人可以替换图片。";

  return { canUpload, field, task, uploadBlockedReason };
}

export function currentStyleImage(
  history: StyleImageHistory,
): StyleImageRecord | null {
  return (
    history.items.find(({ id }) => id === history.currentImageId) ??
    history.items[0] ??
    null
  );
}
