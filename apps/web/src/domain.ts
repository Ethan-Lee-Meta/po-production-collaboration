import type {
  ProgressState,
  PurchaseOrderState,
  RouteKey,
  WorkflowTask,
} from "./types.js";

export const routes: ReadonlyArray<{
  key: RouteKey;
  label: string;
  index: string;
}> = [
  { key: "overview", label: "总览", index: "01" },
  { key: "purchase-orders", label: "PO 管理", index: "02" },
  { key: "progress", label: "完整进度", index: "03" },
  { key: "imports", label: "PO 导入", index: "04" },
  { key: "documents", label: "文件中心", index: "05" },
  { key: "admin", label: "后台管理", index: "06" },
];

const routePermissions: Record<RouteKey, string> = {
  overview: "po.read",
  "purchase-orders": "po.read",
  progress: "progress.read",
  imports: "import.read",
  documents: "document.generate",
  admin: "system.admin",
};

export function canAccessRoute(
  route: RouteKey,
  permissions: readonly string[],
): boolean {
  return permissions.includes(routePermissions[route]);
}

export function routesForPermissions(permissions: readonly string[]) {
  return routes.filter(({ key }) => canAccessRoute(key, permissions));
}

export function routeFromHash(hash: string): RouteKey {
  const value = hash.replace(/^#\/?/, "").split("?")[0];
  return routes.some(({ key }) => key === value)
    ? (value as RouteKey)
    : "overview";
}

export function buildQuery(
  values: Record<string, string | number | undefined | null>,
): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && value !== null && String(value).trim() !== "") {
      query.set(key, String(value));
    }
  }
  const serialized = query.toString();
  return serialized ? `?${serialized}` : "";
}

export function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

export function formatDate(
  value: string | null | undefined,
  includeYear = true,
): string {
  if (!value) return "--";
  const normalized = value.length === 10 ? `${value}T00:00:00` : value;
  const date = new Date(normalized);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("zh-CN", {
    ...(includeYear ? { year: "numeric" } : {}),
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return "尚未更新";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
}

export function formatQuantity(value: number): string {
  return new Intl.NumberFormat("zh-CN").format(value);
}

export const poStateLabel: Record<PurchaseOrderState, string> = {
  draft: "草稿",
  review: "待核对",
  active: "生产中",
  completed: "已完成",
  cancelled: "已取消",
};

export const progressStateLabel: Record<ProgressState, string> = {
  locked: "等待上游",
  ready: "可处理",
  partial: "部分完成",
  complete: "已完成",
  closed: "手动完成",
  skipped: "已跳过",
};

export function taskPercent(
  task: Pick<WorkflowTask, "orderedQuantity" | "releasedQuantity">,
): number {
  if (task.orderedQuantity <= 0) return 0;
  return Math.min(
    100,
    Math.round((task.releasedQuantity / task.orderedQuantity) * 100),
  );
}

export function daysUntil(
  value: string | null | undefined,
  now = new Date(),
): number {
  if (!value) return Number.POSITIVE_INFINITY;
  const target = new Date(`${value}T00:00:00`);
  if (Number.isNaN(target.getTime())) return Number.POSITIVE_INFINITY;
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.ceil((target.getTime() - start.getTime()) / 86_400_000);
}
