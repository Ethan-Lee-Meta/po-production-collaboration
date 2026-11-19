import { api } from "./api.js";
import { escapeHtml, formatDateTime } from "./domain.js";
import type { AccountUser, AuditLogItem } from "./types.js";

interface AuditLogFilters {
  action: string;
  actorId: string;
  createdFrom: string;
  createdTo: string;
  keyword: string;
  sourceClient: string;
}

interface MountAuditLogAdminOptions {
  accounts: AccountUser[];
  onOpenPurchaseOrder: (purchaseOrderId: string) => void;
  root: HTMLElement;
}

const actionLabels: Record<string, string> = {
  "miniapp_identity.bound": "绑定微信身份到已有人员",
  "miniapp_identity.roles_assigned": "分配微信用户身份与角色",
  "miniapp_identity.unassigned": "取消微信用户身份",
  "miniapp_identity.unbound": "解除微信身份绑定",
  "business_data.imported": "导入正式业务数据",
  "customer.updated": "更新客户资料",
  "identity.password_changed": "修改密码",
  "identity.password_reset": "重置人员密码",
  "identity.sessions_revoked": "撤销人员会话",
  "identity.state_changed": "修改账号状态",
  "runtime.client_error": "客户端故障",
  "purchase_order.cancelled": "取消 PO",
  "purchase_order.completed": "完成 PO",
  "purchase_order.created": "创建 PO",
  "purchase_order.version_created": "保存 PO 新版本",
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
  "trade_profile.created": "新增主体资料",
  "trade_profile.updated": "更新主体资料",
  "workflow.activated": "激活生产流程",
  "workflow.special_process_decided": "决定特殊工序",
};

const sourceLabels: Record<string, string> = {
  cli: "命令行",
  "local-workflow-demo": "本地演示",
  miniapp: "小程序",
  "miniapp-test": "小程序测试",
  test: "自动化测试",
  web: "网页",
  worker: "Worker",
};

export function auditActionLabel(action: string): string {
  return actionLabels[action] ?? action;
}

export function auditSourceLabel(sourceClient: string): string {
  return sourceLabels[sourceClient] ?? (sourceClient || "系统");
}

function dateBoundary(value: string, endOfDay: boolean): string | null {
  if (!value) return null;
  const date = new Date(`${value}T${endOfDay ? "23:59:59.999" : "00:00:00"}`);
  return Number.isNaN(date.valueOf()) ? null : date.toISOString();
}

export function buildAuditLogQuery(
  filters: AuditLogFilters,
  cursor: string | null = null,
): string {
  const query = new URLSearchParams({ limit: "50" });
  if (filters.action) query.set("action", filters.action);
  if (filters.actorId) query.set("actorId", filters.actorId);
  if (filters.keyword.trim()) query.set("keyword", filters.keyword.trim());
  if (filters.sourceClient) query.set("sourceClient", filters.sourceClient);
  const createdFrom = dateBoundary(filters.createdFrom, false);
  const createdTo = dateBoundary(filters.createdTo, true);
  if (createdFrom) query.set("createdFrom", createdFrom);
  if (createdTo) query.set("createdTo", createdTo);
  if (cursor) query.set("cursor", cursor);
  return `?${query.toString()}`;
}

function quantitySummary(item: AuditLogItem): string {
  const parts: string[] = [];
  if (item.quantityDelta !== null)
    parts.push(
      `本次 ${item.quantityDelta >= 0 ? "+" : ""}${item.quantityDelta}`,
    );
  if (item.cumulativeQuantity !== null) {
    parts.push(`累计 ${item.cumulativeQuantity}`);
  }
  if (item.releasedQuantity !== null) {
    parts.push(`节点放行 ${item.releasedQuantity}`);
  }
  return parts.join(" · ");
}

function operationSummary(item: AuditLogItem): string {
  const label = auditActionLabel(item.action);
  if (!item.stageLabel && !item.fieldLabel) return label;
  return [label, item.stageLabel, item.fieldLabel].filter(Boolean).join(" · ");
}

export function renderAuditLogRows(items: AuditLogItem[]): string {
  if (items.length === 0) {
    return '<tr><td colspan="7"><div class="audit-log-empty"><b>没有符合条件的操作记录</b><span>请调整来源、人员、日期或关键词后重试。</span></div></td></tr>';
  }
  return items
    .map((item) => {
      const actor = item.actorName?.trim() || "系统";
      const account = item.actorUsername
        ? `<small>${escapeHtml(item.actorUsername)}</small>`
        : "";
      const purchaseOrder = item.purchaseOrderId
        ? `<button type="button" class="audit-log-po" data-audit-po="${escapeHtml(item.purchaseOrderId)}"><b>${escapeHtml(item.poNumber ?? "查看 PO")}</b><small>${escapeHtml(item.customerCode ?? item.customerName ?? "")}</small></button>`
        : `<span>${escapeHtml(item.customerCode ?? item.customerName ?? "—")}</span>`;
      const quantity = quantitySummary(item);
      const detail = [item.reason, quantity].filter(Boolean).join(" · ");
      return `<tr>
        <td><time>${formatDateTime(item.createdAt)}</time></td>
        <td><b>${escapeHtml(actor)}</b>${account}</td>
        <td><span class="audit-source source-${escapeHtml(item.sourceClient)}">${escapeHtml(auditSourceLabel(item.sourceClient))}</span></td>
        <td><b>${escapeHtml(operationSummary(item))}</b>${detail ? `<small>${escapeHtml(detail)}</small>` : ""}</td>
        <td>${purchaseOrder}</td>
        <td><span>${escapeHtml(item.entityType)}</span>${item.requestId ? `<small>${escapeHtml(item.requestId)}</small>` : ""}</td>
        <td><span class="audit-event-kind">${item.eventSource === "status" ? "节点事件" : "审计事件"}</span></td>
      </tr>`;
    })
    .join("");
}

function accountOptions(accounts: AccountUser[]): string {
  return [
    '<option value="">全部人员</option>',
    ...accounts.map(
      (account) =>
        `<option value="${escapeHtml(account.id)}">${escapeHtml(account.displayName)} · ${escapeHtml(account.username)}</option>`,
    ),
  ].join("");
}

function filtersFromForm(form: HTMLFormElement): AuditLogFilters {
  const data = new FormData(form);
  return {
    action: String(data.get("action") ?? ""),
    actorId: String(data.get("actorId") ?? ""),
    createdFrom: String(data.get("createdFrom") ?? ""),
    createdTo: String(data.get("createdTo") ?? ""),
    keyword: String(data.get("keyword") ?? ""),
    sourceClient: String(data.get("sourceClient") ?? ""),
  };
}

export function mountAuditLogAdmin({
  accounts,
  onOpenPurchaseOrder,
  root,
}: MountAuditLogAdminOptions): void {
  let items: AuditLogItem[] = [];
  let nextCursor: string | null = null;
  let total = 0;
  let loading = false;
  let filters: AuditLogFilters = {
    action: "",
    actorId: "",
    createdFrom: "",
    createdTo: "",
    keyword: "",
    sourceClient: "",
  };

  root.innerHTML = `
    <section class="admin-panel audit-log-panel">
      <header><div><p class="section-code">AUDIT LOG</p><h2>统一操作日志</h2><p>集中查看网页、小程序、Worker 与系统操作；节点更新和高层审计按时间合并。</p></div><span data-audit-total>0 条</span></header>
      <form class="audit-log-filters" data-audit-filters>
        <label><span>来源</span><select name="sourceClient"><option value="">全部来源</option><option value="miniapp">小程序</option><option value="miniapp-test">小程序测试</option><option value="web">网页</option><option value="worker">Worker</option><option value="cli">命令行</option></select></label>
        <label><span>操作人员</span><select name="actorId">${accountOptions(accounts)}</select></label>
        <label><span>操作类型</span><select name="action"><option value="">全部操作</option><option value="runtime.client_error">客户端故障</option><option value="status.value_updated">更新节点状态</option><option value="status.quantity_added">增加完成数量</option><option value="status.manually_completed">手工完成状态</option><option value="status.image_uploaded">上传款式图片</option><option value="status.image_replaced">替换款式图片</option><option value="purchase_order.created">创建 PO</option><option value="workflow.activated">激活生产流程</option><option value="workflow.special_process_decided">决定特殊工序</option><option value="purchase_order.completed">完成 PO</option></select></label>
        <label><span>开始日期</span><input name="createdFrom" type="date" /></label>
        <label><span>结束日期</span><input name="createdTo" type="date" /></label>
        <label class="audit-log-keyword"><span>关键词</span><input name="keyword" type="search" maxlength="120" placeholder="PO、客户、人员或请求编号" /></label>
        <div class="audit-log-filter-actions"><button type="submit" class="button button-primary">筛选</button><button type="reset" class="button button-secondary">清除</button></div>
      </form>
      <div class="admin-table-wrap audit-log-table-wrap"><table><thead><tr><th>时间</th><th>操作人员</th><th>来源</th><th>操作内容</th><th>关联 PO / 客户</th><th>实体 / 请求</th><th>类型</th></tr></thead><tbody data-audit-rows><tr><td colspan="7"><div class="audit-log-loading">正在读取操作日志...</div></td></tr></tbody></table></div>
      <div class="audit-log-footer"><span data-audit-count>已显示 0 条</span><button type="button" class="button button-secondary" data-audit-more hidden>继续加载</button></div>
    </section>`;

  const rows = root.querySelector<HTMLElement>("[data-audit-rows]");
  const totalLabel = root.querySelector<HTMLElement>("[data-audit-total]");
  const countLabel = root.querySelector<HTMLElement>("[data-audit-count]");
  const more = root.querySelector<HTMLButtonElement>("[data-audit-more]");
  const form = root.querySelector<HTMLFormElement>("[data-audit-filters]");

  const render = (): void => {
    if (rows) {
      rows.innerHTML =
        loading && items.length === 0
          ? '<tr><td colspan="7"><div class="audit-log-loading">正在读取操作日志...</div></td></tr>'
          : renderAuditLogRows(items);
    }
    if (totalLabel) totalLabel.textContent = `${total} 条`;
    if (countLabel) countLabel.textContent = `已显示 ${items.length} 条`;
    if (more) {
      more.hidden = !nextCursor;
      more.disabled = loading;
      more.textContent = loading ? "正在加载..." : "继续加载";
    }
    root
      .querySelectorAll<HTMLButtonElement>("[data-audit-po]")
      .forEach((button) => {
        button.addEventListener("click", () => {
          const id = button.dataset.auditPo;
          if (id) onOpenPurchaseOrder(id);
        });
      });
  };

  const load = async (append: boolean): Promise<void> => {
    if (loading) return;
    loading = true;
    if (!append) items = [];
    render();
    try {
      const page = await api.auditEvents(
        buildAuditLogQuery(filters, append ? nextCursor : null),
      );
      items = append ? [...items, ...page.items] : page.items;
      nextCursor = page.nextCursor;
      total = page.total;
    } catch (error) {
      if (!append && rows) {
        rows.innerHTML = `<tr><td colspan="7"><div class="audit-log-error"><b>操作日志读取失败</b><span>${escapeHtml(error instanceof Error ? error.message : "请稍后重试。")}</span><button type="button" class="button button-secondary" data-audit-retry>重新读取</button></div></td></tr>`;
        root
          .querySelector("[data-audit-retry]")
          ?.addEventListener("click", () => void load(false));
      }
      return;
    } finally {
      loading = false;
    }
    render();
  };

  form?.addEventListener("submit", (event) => {
    event.preventDefault();
    filters = filtersFromForm(form);
    nextCursor = null;
    void load(false);
  });
  form?.addEventListener("reset", () => {
    window.setTimeout(() => {
      filters = filtersFromForm(form);
      nextCursor = null;
      void load(false);
    }, 0);
  });
  more?.addEventListener("click", () => void load(true));
  void load(false);
}
