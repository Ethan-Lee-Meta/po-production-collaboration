import { readFile, writeFile } from "node:fs/promises";

async function replaceOrThrow(path, before, after) {
  const source = await readFile(path, "utf8");
  if (!source.includes(before)) {
    throw new Error(`Expected source block was not found in ${path}`);
  }
  await writeFile(path, source.replace(before, after), "utf8");
}

await replaceOrThrow(
  "apps/api/src/routes/progress.ts",
  `import {
  activatePurchaseOrderWorkflowRequestSchema,`,
  `import {
  activatePurchaseOrderWorkflowRequestSchema,
  hasGlobalProgressScope,
  progressEditAccess,`,
);

await replaceOrThrow(
  "apps/api/src/routes/progress.ts",
  `  return {
    id: user.id,
    isAdmin: user.roles.includes("administrator"),
    requestId: request.id,`,
  `  return {
    id: user.id,
    canViewAll: hasGlobalProgressScope(user.roles),
    canWrite: user.permissions.includes("progress.write"),
    isAdmin: user.roles.includes("administrator"),
    requestId: request.id,`,
);

await replaceOrThrow(
  "apps/api/src/routes/progress.ts",
  `      if (scope === "all" && !actor.isAdmin) throw forbidden();`,
  `      if (scope === "all" && !actor.canViewAll) throw forbidden();`,
);

await replaceOrThrow(
  "apps/api/src/routes/progress.ts",
  `      return {
        ...progress,
        canDecideSpecialProcess:
          actor.isAdmin ||
          (await options.progressRepository.canDecideSpecialProcess(actor.id)),
      };`,
  `      return {
        ...progress,
        tasks: progress.tasks.map((task) => {
          const access = progressEditAccess({
            actorId: actor.id,
            assigneeUserId: task.assigneeUserId,
            canWrite: actor.canWrite,
            isAdmin: actor.isAdmin,
            purchaseOrderState: progress.purchaseOrder.state,
            taskState: task.state,
          });
          return {
            ...task,
            canEdit: access.canEdit,
            editBlockReason: access.blockReason,
          };
        }),
        canDecideSpecialProcess:
          actor.isAdmin ||
          (await options.progressRepository.canDecideSpecialProcess(actor.id)),
      };`,
);

await replaceOrThrow(
  "apps/api/src/routes/overview.ts",
  `import type { OverviewRepository } from "@po-flow/database";`,
  `import { hasGlobalProgressScope } from "@po-flow/contracts";
import type { OverviewRepository } from "@po-flow/database";`,
);

await replaceOrThrow(
  "apps/api/src/routes/overview.ts",
  `  return {
    id: user.id,
    isAdmin: user.roles.includes("administrator"),
  };`,
  `  return {
    id: user.id,
    canViewAll: hasGlobalProgressScope(user.roles),
  };`,
);

await replaceOrThrow(
  "apps/api/src/routes/overview.ts",
  `        includeAllTasks: actor.isAdmin,`,
  `        includeAllTasks: actor.canViewAll,`,
);

await replaceOrThrow(
  "apps/api/src/routes/documents.ts",
  `  createFilteredProgressGenerationSchema,
  createGenerationBatchSchema,`,
  `  createFilteredProgressGenerationSchema,
  createGenerationBatchSchema,
  hasGlobalProgressScope,`,
);

await replaceOrThrow(
  "apps/api/src/routes/documents.ts",
  `      const filters = { ...input.filters, limit: 1 };
      const purchaseOrderIds = user.roles.includes("administrator")
        ? await options.taskPaginationRepository.listAllPurchaseOrderIds(`,
  `      const filters = { ...input.filters, limit: 1 };
      const canViewAll = hasGlobalProgressScope(user.roles);
      const purchaseOrderIds = canViewAll
        ? await options.taskPaginationRepository.listAllPurchaseOrderIds(`,
);

await replaceOrThrow(
  "apps/api/src/routes/documents.ts",
  `            taskScope: user.roles.includes("administrator") ? "all" : "mine",`,
  `            taskScope: canViewAll ? "all" : "mine",`,
);

await replaceOrThrow(
  "apps/web/src/types.ts",
  `export interface WorkflowTaskDetail extends WorkflowTask {
  canEdit: boolean;
  fields: WorkflowField[];
}`,
  `export interface WorkflowTaskDetail extends WorkflowTask {
  canEdit: boolean;
  editBlockReason: string | null;
  fields: WorkflowField[];
}`,
);

await replaceOrThrow(
  "apps/web/src/main.ts",
  `import {
  documentSelectionPage,
  selectAllDocumentResults,
  updateDocumentSelection,
} from "./document-selection.js";
import {`,
  `import {
  documentSelectionPage,
  selectAllDocumentResults,
  updateDocumentSelection,
} from "./document-selection.js";
import {
  progressEditReasonLabel,
  progressScopeForRoles,
  progressScopeNotice,
} from "./progress-access.js";
import {`,
);

await replaceOrThrow(
  "apps/web/src/main.ts",
  `function taskScope(): "all" | "mine" {
  return state.session?.user.roles.includes("administrator") ? "all" : "mine";
}`,
  `function taskScope(): "all" | "mine" {
  return progressScopeForRoles(state.session?.user.roles ?? []);
}`,
);

await replaceOrThrow(
  "apps/web/src/main.ts",
  `function hasPermission(permission: string): boolean {
  return state.session?.user.permissions.includes(permission) ?? false;
}`,
  `function hasPermission(permission: string): boolean {
  return state.session?.user.permissions.includes(permission) ?? false;
}

function progressAccessNotice(): string {
  const notice = progressScopeNotice(state.session?.user.roles ?? []);
  return `<section class="progress-access-notice notice-${notice.kind}"><b>${escapeHtml(notice.title)}</b><span>${escapeHtml(notice.description)}</span></section>`;
}`,
);

await replaceOrThrow(
  "apps/web/src/main.ts",
  `async function renderProgress(): Promise<void> {
  renderLoading("完整生产进度");
  state.progressFilters = { bucket: "all" };`,
  `async function renderProgress(): Promise<void> {
  renderLoading("完整生产进度");
  state.progressFilters = { bucket: "all" };
  const exportAction = hasPermission("document.generate")
    ? '<button class="button button-secondary heading-action" data-action="export-internal-progress">导出内部进度表</button>'
    : "";`,
);

await replaceOrThrow(
  "apps/web/src/main.ts",
  `${pageHeading("03", "FULL PROGRESS · 全节点状态", "完整进度", "查看每张 PO 的 13 个节点和 53 个小状态。", '<button class="button button-secondary heading-action" data-action="export-internal-progress">导出内部进度表</button>')}
    ${filterForm("progress")}`,
  `${pageHeading("03", "FULL PROGRESS · 全节点状态", "完整进度", "查看每张 PO 的 13 个节点和 53 个小状态。", exportAction)}
    ${progressAccessNotice()}
    ${filterForm("progress")}`,
);

await replaceOrThrow(
  "apps/web/src/main.ts",
  `    drawer.innerHTML = `<header class="drawer-head progress-drawer-head">${poImagePlaceholder("medium")}<div><p>${escapeHtml(first.customerCode)} · ${escapeHtml(first.customerName)}</p><h2>${escapeHtml(first.batchNumber)} · ${escapeHtml(first.poNumber)}</h2><span>${escapeHtml(first.customerStyle)} · ${formatQuantity(first.orderedQuantity)} 件 · ${formatDate(first.exFactoryDate)} 出货</span></div><button data-action="close-overlay" aria-label="关闭">×</button></header><div class="progress-summary"><div><small>生产节点</small><strong>${details.length}</strong></div><div><small>状态字段</small><strong>${fieldCount}</strong></div><div><small>已完成节点</small><strong>${details.filter((task) => ["complete", "closed", "skipped"].includes(task.state)).length}</strong></div></div><div class="stage-sections">${details.map((task) => `<section class="stage-section"><header><span>${String(task.sequence).padStart(2, "0")}</span><div><h3>${escapeHtml(task.stageLabel)}</h3><p>${escapeHtml(task.assigneeName ?? "未分配")} · ${progressStateLabel[task.state]}</p></div><strong>${formatQuantity(task.releasedQuantity)} / ${formatQuantity(task.orderedQuantity)}</strong></header><div class="field-ledger">${task.fields.map((field) => `<div class="${field.applicable === false ? "field-inactive" : ""}"><span>${escapeHtml(field.column)}</span><b>${escapeHtml(field.label)}</b><strong>${field.applicable === false ? "本批号不适用" : fieldValue(field)}</strong><small>${field.applicable === false ? "保留原表列" : formatDateTime(field.status?.updatedAt)}</small></div>`).join("")}</div></section>`).join("")}</div>`;`,
  `    drawer.innerHTML = `<header class="drawer-head progress-drawer-head">${poImagePlaceholder("medium")}<div><p>${escapeHtml(first.customerCode)} · ${escapeHtml(first.customerName)}</p><h2>${escapeHtml(first.batchNumber)} · ${escapeHtml(first.poNumber)}</h2><span>${escapeHtml(first.customerStyle)} · ${formatQuantity(first.orderedQuantity)} 件 · ${formatDate(first.exFactoryDate)} 出货</span></div><button data-action="close-overlay" aria-label="关闭">×</button></header><div class="progress-summary"><div><small>生产节点</small><strong>${details.length}</strong></div><div><small>状态字段</small><strong>${fieldCount}</strong></div><div><small>已完成节点</small><strong>${details.filter((task) => ["complete", "closed", "skipped"].includes(task.state)).length}</strong></div></div><div class="stage-sections">${details.map((task) => `<section class="stage-section"><header><span>${String(task.sequence).padStart(2, "0")}</span><div><h3>${escapeHtml(task.stageLabel)}</h3><p>${escapeHtml(task.assigneeName ?? "未分配")} · ${progressStateLabel[task.state]}</p><i class="task-access ${task.canEdit ? "can-edit" : "read-only"}">${escapeHtml(task.canEdit ? "可更新：当前账号可处理此节点" : (progressEditReasonLabel[task.editBlockReason ?? ""] ?? "只读：仅查看流程上下文"))}</i></div><strong>${formatQuantity(task.releasedQuantity)} / ${formatQuantity(task.orderedQuantity)}</strong></header><div class="field-ledger">${task.fields.map((field) => `<div class="${field.applicable === false ? "field-inactive" : ""}"><span>${escapeHtml(field.column)}</span><b>${escapeHtml(field.label)}</b><strong>${field.applicable === false ? "本批号不适用" : fieldValue(field)}</strong><small>${field.applicable === false ? "保留原表列" : formatDateTime(field.status?.updatedAt)}</small></div>`).join("")}</div></section>`).join("")}</div>`;`,
);

const stylesPath = "apps/web/src/styles.css";
const styles = await readFile(stylesPath, "utf8");
const styleMarker = `.progress-results {
  min-height: 420px;
}`;
if (!styles.includes(styleMarker)) {
  throw new Error("Expected progress results style marker was not found");
}
const accessStyles = `${styleMarker}
.progress-access-notice {
  display: flex;
  margin: -8px 0 14px;
  padding: 10px 14px;
  align-items: center;
  gap: 10px;
  border: 1px solid var(--line);
  background: var(--paper);
}
.progress-access-notice b {
  flex: none;
  font-size: 10px;
  letter-spacing: 0.04em;
}
.progress-access-notice span {
  color: var(--muted);
  font-size: 10px;
}
.progress-access-notice.notice-readonly {
  border-left: 4px solid var(--warning);
}
.progress-access-notice.notice-admin {
  border-left: 4px solid var(--ink);
}
.progress-access-notice.notice-global,
.progress-access-notice.notice-mine {
  border-left: 4px solid var(--accent);
}
.task-access {
  display: inline-flex;
  margin-top: 5px;
  padding: 2px 6px;
  border: 1px solid var(--line);
  font-size: 8px;
  font-style: normal;
  font-weight: 700;
}
.task-access.can-edit {
  border-color: color-mix(in srgb, var(--success) 42%, var(--line));
  color: var(--success);
}
.task-access.read-only {
  color: var(--muted);
}
`;
await writeFile(stylesPath, styles.replace(styleMarker, accessStyles), "utf8");
