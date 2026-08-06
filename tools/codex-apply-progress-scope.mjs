from pathlib import Path


def replace_or_throw(path: str, before: str, after: str) -> None:
    target = Path(path)
    source = target.read_text(encoding="utf-8")
    if before not in source:
        raise RuntimeError(f"Expected source block was not found in {path}")
    target.write_text(source.replace(before, after, 1), encoding="utf-8")


replace_or_throw(
    "apps/api/src/routes/progress.ts",
    """import {
  activatePurchaseOrderWorkflowRequestSchema,""",
    """import {
  activatePurchaseOrderWorkflowRequestSchema,
  hasGlobalProgressScope,
  progressEditAccess,""",
)

replace_or_throw(
    "apps/api/src/routes/progress.ts",
    """  return {
    id: user.id,
    isAdmin: user.roles.includes("administrator"),
    requestId: request.id,""",
    """  return {
    id: user.id,
    canViewAll: hasGlobalProgressScope(user.roles),
    canWrite: user.permissions.includes("progress.write"),
    isAdmin: user.roles.includes("administrator"),
    requestId: request.id,""",
)

replace_or_throw(
    "apps/api/src/routes/progress.ts",
    '      if (scope === "all" && !actor.isAdmin) throw forbidden();',
    '      if (scope === "all" && !actor.canViewAll) throw forbidden();',
)

replace_or_throw(
    "apps/api/src/routes/progress.ts",
    """      return {
        ...progress,
        canDecideSpecialProcess:
          actor.isAdmin ||
          (await options.progressRepository.canDecideSpecialProcess(actor.id)),
      };""",
    """      return {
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
      };""",
)

replace_or_throw(
    "apps/api/src/routes/overview.ts",
    'import type { OverviewRepository } from "@po-flow/database";',
    'import { hasGlobalProgressScope } from "@po-flow/contracts";\nimport type { OverviewRepository } from "@po-flow/database";',
)

replace_or_throw(
    "apps/api/src/routes/overview.ts",
    """  return {
    id: user.id,
    isAdmin: user.roles.includes("administrator"),
  };""",
    """  return {
    id: user.id,
    canViewAll: hasGlobalProgressScope(user.roles),
  };""",
)

replace_or_throw(
    "apps/api/src/routes/overview.ts",
    "        includeAllTasks: actor.isAdmin,",
    "        includeAllTasks: actor.canViewAll,",
)

replace_or_throw(
    "apps/api/src/routes/documents.ts",
    """  createFilteredProgressGenerationSchema,
  createGenerationBatchSchema,""",
    """  createFilteredProgressGenerationSchema,
  createGenerationBatchSchema,
  hasGlobalProgressScope,""",
)

replace_or_throw(
    "apps/api/src/routes/documents.ts",
    """      const filters = { ...input.filters, limit: 1 };
      const purchaseOrderIds = user.roles.includes("administrator")
        ? await options.taskPaginationRepository.listAllPurchaseOrderIds(""",
    """      const filters = { ...input.filters, limit: 1 };
      const canViewAll = hasGlobalProgressScope(user.roles);
      const purchaseOrderIds = canViewAll
        ? await options.taskPaginationRepository.listAllPurchaseOrderIds(""",
)

replace_or_throw(
    "apps/api/src/routes/documents.ts",
    '            taskScope: user.roles.includes("administrator") ? "all" : "mine",',
    '            taskScope: canViewAll ? "all" : "mine",',
)

replace_or_throw(
    "apps/web/src/types.ts",
    """export interface WorkflowTaskDetail extends WorkflowTask {
  canEdit: boolean;
  fields: WorkflowField[];
}""",
    """export interface WorkflowTaskDetail extends WorkflowTask {
  canEdit: boolean;
  editBlockReason: string | null;
  fields: WorkflowField[];
}""",
)

replace_or_throw(
    "apps/web/src/main.ts",
    """import {
  documentSelectionPage,
  selectAllDocumentResults,
  updateDocumentSelection,
} from "./document-selection.js";
import {""",
    """import {
  documentSelectionPage,
  selectAllDocumentResults,
  updateDocumentSelection,
} from "./document-selection.js";
import {
  progressEditReasonLabel,
  progressScopeForRoles,
  progressScopeNotice,
} from "./progress-access.js";
import {""",
)

replace_or_throw(
    "apps/web/src/main.ts",
    """function taskScope(): "all" | "mine" {
  return state.session?.user.roles.includes("administrator") ? "all" : "mine";
}""",
    """function taskScope(): "all" | "mine" {
  return progressScopeForRoles(state.session?.user.roles ?? []);
}""",
)

replace_or_throw(
    "apps/web/src/main.ts",
    """function hasPermission(permission: string): boolean {
  return state.session?.user.permissions.includes(permission) ?? false;
}""",
    """function hasPermission(permission: string): boolean {
  return state.session?.user.permissions.includes(permission) ?? false;
}

function progressAccessNotice(): string {
  const notice = progressScopeNotice(state.session?.user.roles ?? []);
  return `<section class="progress-access-notice notice-${notice.kind}"><b>${escapeHtml(notice.title)}</b><span>${escapeHtml(notice.description)}</span></section>`;
}""",
)

replace_or_throw(
    "apps/web/src/main.ts",
    """async function renderProgress(): Promise<void> {
  renderLoading("完整生产进度");
  state.progressFilters = { bucket: "all" };""",
    """async function renderProgress(): Promise<void> {
  renderLoading("完整生产进度");
  state.progressFilters = { bucket: "all" };
  const exportAction = hasPermission("document.generate")
    ? '<button class="button button-secondary heading-action" data-action="export-internal-progress">导出内部进度表</button>'
    : "";""",
)

replace_or_throw(
    "apps/web/src/main.ts",
    """${pageHeading("03", "FULL PROGRESS · 全节点状态", "完整进度", "查看每张 PO 的 13 个节点和 53 个小状态。", '<button class="button button-secondary heading-action" data-action="export-internal-progress">导出内部进度表</button>')}
    ${filterForm("progress")}""",
    """${pageHeading("03", "FULL PROGRESS · 全节点状态", "完整进度", "查看每张 PO 的 13 个节点和 53 个小状态。", exportAction)}
    ${progressAccessNotice()}
    ${filterForm("progress")}""",
)

replace_or_throw(
    "apps/web/src/main.ts",
    """<p>${escapeHtml(task.assigneeName ?? "未分配")} · ${progressStateLabel[task.state]}</p></div><strong>""",
    """<p>${escapeHtml(task.assigneeName ?? "未分配")} · ${progressStateLabel[task.state]}</p><i class="task-access ${task.canEdit ? "can-edit" : "read-only"}">${escapeHtml(task.canEdit ? "可更新：当前账号可处理此节点" : (progressEditReasonLabel[task.editBlockReason ?? ""] ?? "只读：仅查看流程上下文"))}</i></div><strong>""",
)

styles_path = Path("apps/web/src/styles.css")
styles = styles_path.read_text(encoding="utf-8")
style_marker = """.progress-results {
  min-height: 420px;
}"""
if style_marker not in styles:
    raise RuntimeError("Expected progress results style marker was not found")
access_styles = style_marker + """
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
"""
styles_path.write_text(styles.replace(style_marker, access_styles, 1), encoding="utf-8")
