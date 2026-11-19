import type { AuditLogItem } from "./types.js";

export interface PurchaseOrderVersionInsight {
  changeReason: string | null;
  changedFields: string[];
  createdAt: string;
  createdBy: string | null;
  createdByName: string | null;
  sourceFileId: string | null;
  sourceFileName: string | null;
  version: number;
}

export type PurchaseOrderHistoryInsight = AuditLogItem;

export interface PurchaseOrderSourceFileInsight {
  createdAt: string;
  id: string;
  mediaType: string;
  originalName: string;
  sizeBytes: number;
  state: string;
  updatedAt: string;
  uploadedBy: string | null;
  uploadedByName: string | null;
}

export interface PurchaseOrderGeneratedFileInsight {
  batchId: string;
  batchState: string;
  createdAt: string;
  fileId: string;
  filename: string;
  mediaType: string;
  purchaseOrderVersion: number;
  sizeBytes: number;
  templateKey: string;
  templateTitle: string;
  templateVersion: number;
}

export interface PurchaseOrderInsights {
  currentVersion: number;
  history: PurchaseOrderHistoryInsight[];
  purchaseOrderId: string;
  relatedFiles: {
    generatedFiles: PurchaseOrderGeneratedFileInsight[];
    generatedFilesVisible: boolean;
    sourceFiles: PurchaseOrderSourceFileInsight[];
    sourceFilesVisible: boolean;
  };
  versions: PurchaseOrderVersionInsight[];
}

const actionLabels: Record<string, string> = {
  "purchase_order.cancelled": "取消 PO",
  "purchase_order.completed": "完成 PO",
  "purchase_order.created": "创建 PO",
  "purchase_order.version_created": "保存新版本",
  "status.image_import_replaced": "替换导入款式图片",
  "status.image_imported": "导入款式图片",
  "status.image_replaced": "替换款式图片",
  "status.image_uploaded": "上传款式图片",
  "status.manually_completed": "手工完成状态",
  "status.quantity_added": "增加完成数量",
  "status.order_quantity_revised": "同步订单修订数量",
  "status.value_updated": "更新节点状态",
  "status.progress_corrected": "更正已报进度",
  "status.correction_note": "补充进度说明",
  "progress_correction.requested": "提交进度更正核对",
  "progress_correction.approved": "同意进度更正",
  "progress_correction.rejected": "退回进度更正",
  "purchase_order.reopened": "更正后重新打开订单",
  "workflow.activated": "激活生产流程",
  "workflow.special_process_decided": "决定特殊工序",
};

const fieldLabels: Record<string, string> = {
  batchNumber: "批号",
  colorOriginal: "原始颜色",
  colorZh: "中文颜色",
  currency: "币种",
  customerId: "客户",
  customerStyle: "客款号",
  descriptionOriginal: "原始款式",
  descriptionZh: "中文款式",
  destinationAddress: "出货地址",
  destinationCountry: "目的国家",
  exFactoryDate: "出货日期",
  extraData: "其他识别信息",
  freightMethodOriginal: "原始运输方式",
  freightMethodZh: "中文运输方式",
  orderedQuantity: "订单数量",
  orderDate: "订单日期",
  poNumber: "PO 号",
  state: "PO 状态",
  unitPrice: "单价",
};

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

export function purchaseOrderActionLabel(action: string): string {
  return actionLabels[action] ?? action;
}

export function purchaseOrderFieldLabel(field: string): string {
  return fieldLabels[field] ?? field;
}

export function formatInsightFileSize(sizeBytes: number): string {
  if (!Number.isFinite(sizeBytes) || sizeBytes < 0) return "--";
  if (sizeBytes < 1024) return `${sizeBytes} B`;
  if (sizeBytes < 1024 * 1024) return `${(sizeBytes / 1024).toFixed(1)} KB`;
  return `${(sizeBytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatInsightDateTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) return escapeHtml(value);
  return escapeHtml(
    new Intl.DateTimeFormat("zh-CN", {
      day: "2-digit",
      hour: "2-digit",
      hour12: false,
      minute: "2-digit",
      month: "2-digit",
      year: "numeric",
    }).format(date),
  );
}

function actorLabel(name: string | null, sourceClient: string): string {
  const actor = name?.trim() || "系统";
  const source =
    sourceClient === "miniapp"
      ? "小程序"
      : sourceClient === "web"
        ? "网页"
        : null;
  return source ? `${actor} · ${source}` : actor;
}

function historyDetail(event: PurchaseOrderHistoryInsight): string {
  const parts = [event.reason];
  if (event.quantityDelta !== null)
    parts.push(
      `本次 ${event.quantityDelta >= 0 ? "+" : ""}${event.quantityDelta}`,
    );
  if (event.cumulativeQuantity !== null) {
    parts.push(`累计 ${event.cumulativeQuantity}`);
  }
  if (event.releasedQuantity !== null) {
    parts.push(`节点放行 ${event.releasedQuantity}`);
  }
  return parts.filter(Boolean).join(" · ");
}

function historyContext(event: PurchaseOrderHistoryInsight): string {
  return [event.stageLabel, event.fieldLabel].filter(Boolean).join(" · ");
}

function renderVersions(insights: PurchaseOrderInsights): string {
  if (insights.versions.length === 0) {
    return '<p class="po-insights-empty">暂无版本记录。</p>';
  }
  return `<div class="po-insights-list">${insights.versions
    .map((version) => {
      const changeSummary =
        version.changedFields.length === 0
          ? version.version === 1
            ? "初始版本"
            : "版本快照"
          : version.changedFields.map(purchaseOrderFieldLabel).join("、");
      const source = version.sourceFileName
        ? `<span class="po-insights-source">来源：${escapeHtml(version.sourceFileName)}</span>`
        : "";
      return `<article class="po-insights-item"><div class="po-insights-item-head"><b>V${version.version}</b><time>${formatInsightDateTime(version.createdAt)}</time></div><p>${escapeHtml(version.changeReason ?? changeSummary)}</p><div class="po-insights-meta"><span>变更：${escapeHtml(changeSummary)}</span><span>${escapeHtml(version.createdByName ?? "系统")}</span>${source}</div></article>`;
    })
    .join("")}</div>`;
}

function renderHistory(insights: PurchaseOrderInsights): string {
  if (insights.history.length === 0) {
    return '<p class="po-insights-empty">暂无操作记录。</p>';
  }
  return `<div class="po-insights-timeline">${insights.history
    .map((event) => {
      const detail = historyDetail(event);
      const context = historyContext(event);
      return `<article class="po-insights-timeline-item"><span class="po-insights-dot" aria-hidden="true"></span><div><div class="po-insights-item-head"><b>${escapeHtml(purchaseOrderActionLabel(event.action))}</b><time>${formatInsightDateTime(event.createdAt)}</time></div>${context ? `<span class="po-insights-context">${escapeHtml(context)}</span>` : ""}${detail ? `<p>${escapeHtml(detail)}</p>` : ""}<span class="po-insights-muted">${escapeHtml(actorLabel(event.actorName, event.sourceClient))}</span></div></article>`;
    })
    .join("")}</div>`;
}

function renderSourceFiles(insights: PurchaseOrderInsights): string {
  if (!insights.relatedFiles.sourceFilesVisible) {
    return '<p class="po-insights-empty">当前账号无原始导入文件查看权限。</p>';
  }
  if (insights.relatedFiles.sourceFiles.length === 0) {
    return '<p class="po-insights-empty">暂无关联原始文件。</p>';
  }
  return `<div class="po-insights-files">${insights.relatedFiles.sourceFiles
    .map(
      (file) =>
        `<article class="po-insights-file"><div><b>${escapeHtml(file.originalName)}</b><span>${escapeHtml(file.mediaType)} · ${escapeHtml(formatInsightFileSize(file.sizeBytes))}</span></div><div class="po-insights-file-meta"><span>${escapeHtml(file.state)}</span><time>${formatInsightDateTime(file.createdAt)}</time></div></article>`,
    )
    .join("")}</div>`;
}

function renderGeneratedFiles(insights: PurchaseOrderInsights): string {
  if (!insights.relatedFiles.generatedFilesVisible) {
    return '<p class="po-insights-empty">当前账号无生成文件查看权限。</p>';
  }
  if (insights.relatedFiles.generatedFiles.length === 0) {
    return '<p class="po-insights-empty">暂无关联生成文件。</p>';
  }
  return `<div class="po-insights-files">${insights.relatedFiles.generatedFiles
    .map(
      (file) =>
        `<article class="po-insights-file"><div><b>${escapeHtml(file.filename)}</b><span>${escapeHtml(file.templateTitle)} V${file.templateVersion} · PO V${file.purchaseOrderVersion} · ${escapeHtml(formatInsightFileSize(file.sizeBytes))}</span></div><a class="po-insights-download" href="/api/v1/documents/${encodeURIComponent(file.batchId)}/files/${encodeURIComponent(file.fileId)}/download">下载</a></article>`,
    )
    .join("")}</div>`;
}

export function renderPurchaseOrderInsights(
  insights: PurchaseOrderInsights,
): string {
  const versionCount =
    insights.currentVersion > insights.versions.length
      ? `最近 ${insights.versions.length} 个版本`
      : `${insights.versions.length} 个版本`;
  const historyCount =
    insights.history.length === 100
      ? "最近 100 条操作记录"
      : `${insights.history.length} 条操作记录`;
  return `<div class="po-insights-summary"><span>当前 V${insights.currentVersion}</span><span>${versionCount}</span><span>${historyCount}</span></div><details class="po-insights-group" open><summary>版本与操作历史</summary><div class="po-insights-columns"><div><h4>版本记录</h4>${renderVersions(insights)}</div><div><h4>操作记录</h4>${renderHistory(insights)}</div></div></details><details class="po-insights-group"><summary>关联文件</summary><div class="po-insights-columns"><div><h4>原始导入文件</h4>${renderSourceFiles(insights)}</div><div><h4>生成文件</h4>${renderGeneratedFiles(insights)}</div></div></details>`;
}
