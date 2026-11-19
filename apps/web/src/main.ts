import { mountPasswordChange } from "./account-security.js";
import { renderAdminPage } from "./admin-page.js";
import { ApiError, api } from "./api.js";
import {
  assignImportBatchNumbers,
  duplicateImportBatchNumber,
} from "./import-batch-numbers.js";
import { bootstrapApplication } from "./bootstrap.js";
import {
  documentSelectionPage,
  selectAllDocumentResults,
  updateDocumentSelection,
} from "./document-selection.js";
import {
  buildQuery,
  daysUntil,
  escapeHtml,
  formatDate,
  formatDateTime,
  formatQuantity,
  poStateLabel,
  progressStateLabel,
  routes,
  routesForPermissions,
  taskPercent,
} from "./domain.js";
import {
  progressEditReasonLabel,
  progressScopeForRoles,
  progressScopeNotice,
} from "./progress-access.js";
import { attachProgressCorrections } from "./progress-corrections.js";
import { resolveSessionRoute } from "./router.js";
import {
  closeSession,
  createPasswordSession,
  restoreSession,
} from "./session-controller.js";
import type {
  AuthSession,
  BusinessDocumentTemplateKey,
  Customer,
  DocumentPreflightIssue,
  DocumentTemplateKey,
  GenerationBatch,
  ImportReviewIssue,
  ParsedImportDraft,
  ProgressExportFilters,
  PurchaseOrder,
  PurchaseOrderDocumentData,
  RouteKey,
  SourceFileRecord,
  TradeProfile,
  TradeProfileData,
  WorkflowTask,
  WorkflowTaskDetail,
} from "./types.js";
import {
  WORKFLOW_FIELD_COUNT,
  WORKFLOW_STAGE_COUNT,
  workflowSummaryText,
} from "./workflow-summary.js";

const appRootElement = document.querySelector<HTMLDivElement>("#app");
if (!appRootElement) throw new Error("Application root is missing");
const appRoot: HTMLDivElement = appRootElement;
const publicInvitationToken =
  window.location.pathname.match(/^\/invite\/([A-Za-z0-9_-]{24})\/?$/)?.[1] ??
  null;

const state: {
  session: AuthSession | null;
  customers: Customer[];
  route: RouteKey;
  tasks: WorkflowTask[];
  purchaseOrders: PurchaseOrder[];
  progressFilters: ProgressExportFilters;
  documentFilters: Record<string, unknown>;
  documentSelectionPage: number;
  selectedDocumentPurchaseOrderIds: Set<string>;
} = {
  session: null,
  customers: [],
  route: "overview",
  tasks: [],
  purchaseOrders: [],
  progressFilters: { bucket: "all" },
  documentFilters: {},
  documentSelectionPage: 1,
  selectedDocumentPurchaseOrderIds: new Set(),
};

function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error && error.message === "Failed to fetch") {
    return "无法连接服务器，请检查网络后重试。";
  }
  return error instanceof Error ? error.message : "发生未知错误。";
}

function customerOptions(selected = "", allLabel = "全部客户"): string {
  return [
    `<option value="">${allLabel}</option>`,
    ...state.customers
      .filter((customer) => customer.active)
      .map(
        (customer) =>
          `<option value="${escapeHtml(customer.id)}" ${customer.id === selected ? "selected" : ""}>${escapeHtml(customer.code)} · ${escapeHtml(customer.name)}</option>`,
      ),
  ].join("");
}

function taskScope(): "all" | "mine" {
  return progressScopeForRoles(state.session?.user.roles ?? []);
}

function hasPermission(permission: string): boolean {
  return state.session?.user.permissions.includes(permission) ?? false;
}

function progressAccessNotice(): string {
  const notice = progressScopeNotice(
    state.session?.user.roles ?? [],
    state.session?.user.permissions.includes("progress.write") ?? false,
  );
  return `<section class="progress-access-notice notice-${notice.kind}"><b>${escapeHtml(notice.title)}</b><span>${escapeHtml(notice.description)}</span></section>`;
}

function isTestPurchaseOrder(po: PurchaseOrder): boolean {
  return (
    po.extraData?.isTest === true || po.extraData?.localWorkflowDemo === true
  );
}

function icon(name: RouteKey): string {
  const paths = {
    overview:
      '<path d="M4 13h6V4H4v9Zm0 7h6v-4H4v4Zm10 0h6v-9h-6v9Zm0-16v4h6V4h-6Z"/>',
    "purchase-orders":
      '<path d="M7 3h10v3h3v15H4V6h3V3Zm2 3h6V5H9v1Zm-2 4v2h10v-2H7Zm0 5v2h7v-2H7Z"/>',
    progress:
      '<path d="M4 5h16v3H4V5Zm0 6h11v3H4v-3Zm0 6h7v3H4v-3Zm13-6 4 4-4 4v-3h-4v-2h4v-3Z"/>',
    imports:
      '<path d="M11 3h2v10l3-3 1.4 1.4L12 16.8l-5.4-5.4L8 10l3 3V3ZM4 19h16v2H4v-2Z"/>',
    documents:
      '<path d="M6 3h9l4 4v14H6V3Zm8 2v4h3l-3-4ZM9 13h7v-2H9v2Zm0 4h7v-2H9v2Z"/>',
    admin:
      '<path d="M12 2a3 3 0 0 1 3 3v1.1a7.2 7.2 0 0 1 1.7 1l1-.6a3 3 0 0 1 4.1 1.1 3 3 0 0 1-1.1 4.1l-1 .6c.1.6.1 1.3 0 1.9l1 .6a3 3 0 0 1 1.1 4.1 3 3 0 0 1-4.1 1.1l-1-.6a7.2 7.2 0 0 1-1.7 1V21a3 3 0 0 1-6 0v-1.1a7.2 7.2 0 0 1-1.7-1l-1 .6a3 3 0 0 1-4.1-1.1 3 3 0 0 1 1.1-4.1l1-.6a7.8 7.8 0 0 1 0-1.9l-1-.6A3 3 0 0 1 2.2 7a3 3 0 0 1 4.1-1.1l1 .6a7.2 7.2 0 0 1 1.7-1V5a3 3 0 0 1 3-3Zm0 7a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z"/>',
  };
  return `<svg viewBox="0 0 24 24" aria-hidden="true">${paths[name]}</svg>`;
}

function renderPublicInvitation(): void {
  if (!publicInvitationToken) return;
  document.title = "微信邀请 · 建意";
  const currentLink = window.location.href;
  appRoot.innerHTML = `
    <main class="public-invitation-screen">
      <section>
        <p class="section-code">WECHAT INVITATION</p>
        <h1>微信身份邀请</h1>
        <p>这是一条一次性邀请。请打开“建意”小程序，在身份识别页面选择“使用邀请”，粘贴下方链接后确认。</p>
        <label><span>邀请链接</span><input readonly value="${escapeHtml(currentLink)}" /></label>
        <button class="button button-primary" type="button" data-copy-public-invitation>复制邀请链接</button>
        <small>邀请领取后立即失效；请勿转发给无关人员。</small>
      </section>
    </main>`;
  const copyButton = appRoot.querySelector<HTMLButtonElement>(
    "[data-copy-public-invitation]",
  );
  copyButton?.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(currentLink);
      copyButton.textContent = "已复制";
    } catch {
      copyButton.textContent = "请长按上方链接复制";
    }
  });
}
function renderLogin(message = "", showRetry = false): void {
  document.title = "登录 · 建意";
  appRoot.innerHTML = `
    <main class="login-screen">
      <section class="login-story" aria-label="建意介绍">
        <div class="login-grid" aria-hidden="true"></div>
        <p class="section-code">PRODUCTION LEDGER · 生产台账</p>
        <h1><span>建</span>意</h1>
        <p class="login-lead">让每一张 PO 沿着清楚的生产节点前进。</p>
        <div class="login-track" aria-hidden="true">
          ${["PO", "毛料", "前整", "后整", "船务", "交货"].map((item, index) => `<span style="--i:${index}">${item}</span>`).join("")}
        </div>
        <p class="login-footnote">客户、批次、数量与每次更新均有记录。</p>
      </section>
      <section class="login-form-wrap">
        <form id="login-form" class="login-form">
          <div class="form-index">01 / ACCOUNT</div>
          <h2>进入工作台</h2>
          <p>使用管理员或已分配角色的账号登录。</p>
          <label><span>账号</span><input name="username" autocomplete="username" required maxlength="100" autofocus /></label>
          <label><span>密码</span><input name="password" type="password" autocomplete="current-password" required maxlength="128" /></label>
          <div class="login-remember-group">
            <label class="login-remember"><input name="rememberMe" type="checkbox" aria-describedby="login-remember-note" /><span>记住此设备 30 天</span></label>
            <small id="login-remember-note" class="login-remember-note">仅建议本人使用的电脑上勾选。</small>
          </div>
          <p class="form-error" role="alert">${escapeHtml(message)}</p>
          <button class="button button-primary login-button" type="submit">登录系统 <span>→</span></button>
          ${showRetry ? '<button class="button button-secondary" data-action="retry-start" type="button">重试连接</button>' : ""}
          <small>账号权限决定可见客户、PO 与可更新节点。</small>
        </form>
      </section>
    </main>`;
  document
    .querySelector<HTMLFormElement>("#login-form")
    ?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.currentTarget as HTMLFormElement;
      const button = form.querySelector<HTMLButtonElement>(
        "button[type=submit]",
      );
      const data = new FormData(form);
      if (button) {
        button.disabled = true;
        button.textContent = "正在验证...";
      }
      try {
        state.session = await createPasswordSession(api.login, {
          password: String(data.get("password") ?? ""),
          rememberMe: data.get("rememberMe") === "on",
          username: String(data.get("username") ?? ""),
        });
        await continueAfterAuthentication();
      } catch (error) {
        renderLogin(errorMessage(error));
      }
    });
  document
    .querySelector("[data-action=retry-start]")
    ?.addEventListener("click", () => void start());
}

async function loadCustomers(): Promise<void> {
  const response = await api.customers();
  state.customers = response.items;
}

async function waitForCommentImport(id: string): Promise<number> {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    const status = await api.commentImportStatus(id);
    if (status.state === "completed") return status.importedCount ?? 0;
    if (status.state === "failed") {
      throw new Error(status.failureMessage ?? "批注导入失败。");
    }
    await new Promise((resolve) => window.setTimeout(resolve, 1_000));
  }
  throw new Error("批注仍在后台处理中，请稍后刷新查看。");
}

function renderShell(): void {
  if (!state.session) {
    renderLogin();
    return;
  }
  const initials = Array.from(state.session.user.displayName)
    .slice(-2)
    .join("");
  appRoot.innerHTML = `
    <div class="app-shell">
      <aside class="sidebar">
        <a class="brand" href="#overview" aria-label="建意首页"><span>建</span><strong>建意</strong><small>PO FLOW</small></a>
        <nav class="main-nav" aria-label="主导航">
          ${routesForPermissions(state.session.user.permissions)
            .map(
              (route) =>
                `<a href="#${route.key}" data-route="${route.key}">${icon(route.key)}<span>${route.label}</span><small>${route.index}</small></a>`,
            )
            .join("")}
        </nav>
        <div class="sidebar-note"><span>V3</span><p>${workflowSummaryText()}</p></div>
        <div class="user-card"><span>${escapeHtml(initials)}</span><span><strong>${escapeHtml(state.session.user.displayName)}</strong><small>${escapeHtml(state.session.user.username)}</small></span><button class="user-card-logout" data-action="logout" type="button">退出登录</button></div>
      </aside>
      <div class="app-main">
        <header class="topbar">
          <button class="mobile-menu" data-action="toggle-menu" aria-label="打开导航">菜单</button>
          <div><span class="live-dot"></span>生产数据实时连接</div>
          <p><button type="button" data-action="change-password">修改密码</button><span>${formatDate(new Date().toISOString())}</span></p>
        </header>
        <main id="workspace" class="workspace" tabindex="-1"></main>
      </div>
      <div id="overlay-root"></div>
      <div id="toast-root" aria-live="assertive"></div>
    </div>`;
  bindGlobalActions();
  updateActiveNavigation();
}

function bindGlobalActions(): void {
  document
    .querySelector<HTMLElement>(".sidebar")
    ?.addEventListener("click", (event) => {
      const target = event.target as HTMLElement;
      if (target.closest("a")) document.body.classList.remove("menu-open");
    });
  document
    .querySelectorAll<HTMLElement>("[data-action=toggle-menu]")
    .forEach((button) => {
      button.addEventListener("click", () =>
        document.body.classList.toggle("menu-open"),
      );
    });
  document
    .querySelectorAll<HTMLElement>("[data-action=logout]")
    .forEach((button) => {
      button.addEventListener("click", async () => {
        if (!window.confirm("确定退出当前账号吗？")) return;
        try {
          await closeSession(api.logout);
        } finally {
          state.session = null;
          renderLogin();
        }
      });
    });
  document
    .querySelectorAll<HTMLElement>("[data-action=change-password]")
    .forEach((button) => {
      button.addEventListener("click", () => {
        mountPasswordChange({
          forced: false,
          onCancel: () => void renderRoute(),
          onSuccess: () => {
            state.session = null;
            renderLogin("密码修改成功，请使用新密码重新登录。");
          },
          root: workspace(),
        });
      });
    });
  document
    .querySelector<HTMLElement>("#workspace")
    ?.addEventListener("click", (event) => {
      const target = event.target as HTMLElement;
      const button = target.closest<HTMLButtonElement>(
        "[data-action=import-po]",
      );
      if (!button) return;
      if (!state.session?.user.permissions.includes("import.write")) {
        toast("当前账号没有导入 PO 的权限。", "error");
        return;
      }
      showImportPo();
    });
}

function updateActiveNavigation(): void {
  document.querySelectorAll<HTMLElement>("[data-route]").forEach((item) => {
    const active = item.dataset.route === state.route;
    item.classList.toggle("active", active);
    if (active) item.setAttribute("aria-current", "page");
    else item.removeAttribute("aria-current");
  });
}

function workspace(): HTMLElement {
  const element = document.querySelector<HTMLElement>("#workspace");
  if (!element) throw new Error("Workspace is missing");
  return element;
}

function renderLoading(title: string): void {
  workspace().innerHTML = `<div class="page-loading"><span></span><p>正在读取${escapeHtml(title)}...</p></div>`;
}

function renderPageError(error: unknown): void {
  if (error instanceof ApiError && error.status === 401) {
    state.session = null;
    renderLogin("登录已失效，请重新登录。");
    return;
  }
  workspace().innerHTML = `
    <section class="page-error">
      <span>!</span><h1>数据暂时无法读取</h1><p>${escapeHtml(errorMessage(error))}</p>
      <button class="button button-primary" data-action="retry" type="button">重新加载</button>
    </section>`;
  document
    .querySelector("[data-action=retry]")
    ?.addEventListener("click", () => void renderRoute());
}

function pageHeading(
  index: string,
  eyebrow: string,
  title: string,
  copy: string,
  action = "",
): string {
  const canImport = hasPermission("import.write");
  const importAction = `<button class="button button-primary heading-action" data-action="import-po" type="button" ${canImport ? "" : 'disabled aria-disabled="true" title="当前账号没有导入 PO 权限"'}>+ 导入 PO</button>`;
  return `<header class="page-heading"><div><p><span>${index}</span>${escapeHtml(eyebrow)}</p><h1>${escapeHtml(title)}</h1><div class="heading-rule"></div><small>${escapeHtml(copy)}</small></div><div class="heading-actions">${action}${importAction}</div></header>`;
}

function poImagePlaceholder(
  size: "small" | "medium" | "large" = "small",
): string {
  return `<span class="po-image-placeholder po-image-${size}" aria-label="款式图片待上传"><i>IMAGE</i><small>待上传</small></span>`;
}

function toast(message: string, kind: "success" | "error" = "success"): void {
  const root = document.querySelector<HTMLElement>("#toast-root");
  if (!root) return;
  root.innerHTML = `<div class="toast ${kind}" role="status"><b>${kind === "success" ? "已完成" : "未完成"}</b><span>${escapeHtml(message)}</span></div>`;
  window.setTimeout(() => {
    root.innerHTML = "";
  }, 4200);
}

async function renderOverview(): Promise<void> {
  renderLoading("生产总览");
  const summary = await api.overview();
  const urgent = summary.upcomingPurchaseOrders;
  const customerBars = summary.customerDistribution;
  const maxCustomer = Math.max(
    ...customerBars.map(({ purchaseOrderCount }) => purchaseOrderCount),
    1,
  );
  workspace().innerHTML = `
    ${pageHeading("01", "TODAY · 今日生产", "生产总览", "先处理异常与临近货期，再进入具体 PO。")}
    <section class="metric-grid reveal-group">
      <a href="#purchase-orders" class="metric-card"><span>生产中 PO</span><strong>${summary.metrics.activePurchaseOrders}</strong><small>当前有效订单</small><i>→</i></a>
      <a href="#progress" class="metric-card accent"><span>待处理节点</span><strong>${summary.metrics.readyTasks}</strong><small>已由上游放行</small><i>→</i></a>
      <a href="#progress" class="metric-card warning"><span>14 天内货期</span><strong>${summary.metrics.urgentPurchaseOrders}</strong><small>${summary.metrics.overduePurchaseOrders ? `${summary.metrics.overduePurchaseOrders} 张已经逾期` : "暂无逾期"}</small><i>→</i></a>
      <a href="#progress" class="metric-card"><span>等待节点</span><strong>${summary.metrics.waitingTasks}</strong><small>尚未由上游放行</small><i>→</i></a>
    </section>
    <section class="overview-grid">
      <article class="ledger-panel urgent-panel">
        <header><div><p>SHIPMENT RADAR</p><h2>近期货期</h2></div><a href="#purchase-orders">查看全部</a></header>
        <div class="urgent-list">
          ${
            urgent.length
              ? urgent
                  .map((po) => {
                    const days = daysUntil(po.exFactoryDate);
                    return `<button data-action="po-detail" data-id="${po.id}" class="urgent-row">${poImagePlaceholder("small")}<span class="date-block"><strong>${formatDate(po.exFactoryDate, false)}</strong><small>${days < 0 ? `逾期 ${Math.abs(days)} 天` : `${days} 天后`}</small></span><span class="urgent-identity"><span class="customer-stamp">${escapeHtml(po.customerCode)}</span><b>${escapeHtml(po.batchNumber)} · ${escapeHtml(po.poNumber)}</b><small>${escapeHtml(po.customerName)} · ${escapeHtml(po.customerStyle)}</small></span><strong>${formatQuantity(po.orderedQuantity)}<small> 件</small></strong></button>`;
                  })
                  .join("")
              : '<div class="empty-state"><b>近期没有到期 PO</b><span>未来 14 天的生产订单会显示在这里。</span></div>'
          }
        </div>
      </article>
      <article class="ledger-panel customer-panel">
        <header><div><p>CUSTOMER LOAD</p><h2>客户分布</h2></div><span>${customerBars.length} 个客户</span></header>
        <div class="customer-bars">
          ${customerBars.length ? customerBars.map(({ customerName, purchaseOrderCount }, index) => `<div><span>${String(index + 1).padStart(2, "0")}</span><b>${escapeHtml(customerName)}</b><i><span style="width:${Math.round((purchaseOrderCount / maxCustomer) * 100)}%"></span></i><strong>${purchaseOrderCount}</strong></div>`).join("") : '<div class="empty-state"><b>暂无生产中 PO</b></div>'}
        </div>
      </article>
    </section>`;
  bindPoDetailButtons();
}

function filterForm(kind: "po" | "progress" | "imports"): string {
  const stateOptions =
    kind === "imports"
      ? '<option value="">全部状态</option><option value="queued">排队中</option><option value="processing">解析中</option><option value="review">待核对</option><option value="accepted">已接收</option><option value="rejected">失败</option>'
      : '<option value="">全部状态</option><option value="draft">草稿</option><option value="review">待核对</option><option value="active">生产中</option><option value="completed">已完成</option><option value="cancelled">已取消</option>';
  if (kind === "imports") {
    return `<form id="filters" class="filter-bar"><label><span>客户</span><select name="customerId">${customerOptions()}</select></label><label><span>解析状态</span><select name="state">${stateOptions}</select></label><div class="filter-actions"><button class="button button-primary" type="submit">筛选记录</button><button class="button button-quiet" type="reset">清除</button></div></form>`;
  }
  return `<form id="filters" class="filter-bar"><label><span>客户</span><select name="customerId">${customerOptions()}</select></label>${kind === "po" ? `<label><span>PO 状态</span><select name="state">${stateOptions}</select></label>` : '<label><span>PO 状态</span><select name="purchaseOrderState"><option value="">全部状态</option><option value="active">生产中</option><option value="completed">已完成</option><option value="cancelled">已取消</option></select></label><label><span>节点状态</span><select name="bucket"><option value="all">全部节点</option><option value="ready">待处理 / 部分</option><option value="waiting">等待上游</option><option value="completed">完成 / 跳过</option></select></label>'}<label><span>出货日期从</span><input type="date" name="exFactoryDateFrom" /></label><label><span>出货日期到</span><input type="date" name="exFactoryDateTo" /></label><label class="search-field"><span>关键词</span><input type="search" name="keyword" placeholder="PO / 批号 / 款号" /></label><div class="filter-actions"><button class="button button-primary" type="submit">筛选</button><button class="button button-quiet" type="reset">清除</button></div></form>`;
}

function bindFilterForm(load: (form: HTMLFormElement) => Promise<void>): void {
  const form = document.querySelector<HTMLFormElement>("#filters");
  if (!form) return;
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    void load(form);
  });
  form.addEventListener("reset", () =>
    window.setTimeout(() => void load(form), 0),
  );
}

function progressFiltersFromForm(form: HTMLFormElement): ProgressExportFilters {
  const data = new FormData(form);
  const value = (name: string) => String(data.get(name) ?? "").trim();
  const customerId = value("customerId");
  const purchaseOrderState = value("purchaseOrderState");
  const exFactoryDateFrom = value("exFactoryDateFrom");
  const exFactoryDateTo = value("exFactoryDateTo");
  const keyword = value("keyword");
  return {
    bucket: (value("bucket") || "all") as ProgressExportFilters["bucket"],
    ...(customerId ? { customerId } : {}),
    ...(purchaseOrderState
      ? {
          purchaseOrderState:
            purchaseOrderState as ProgressExportFilters["purchaseOrderState"],
        }
      : {}),
    ...(exFactoryDateFrom ? { exFactoryDateFrom } : {}),
    ...(exFactoryDateTo ? { exFactoryDateTo } : {}),
    ...(keyword ? { keyword } : {}),
  };
}

function poRows(items: PurchaseOrder[]): string {
  if (!items.length)
    return '<div class="empty-state table-empty"><b>没有符合条件的 PO</b><span>修改筛选条件，或导入/新建一张 PO。</span></div>';
  return `<div class="data-table po-table" role="table">
    <div class="table-head" role="row"><span>图片</span><span>客户 / PO</span><span>款号与颜色</span><span>目的地</span><span>数量</span><span>出货日期</span><span>状态</span><span></span></div>
    ${items.map((po) => `<button class="table-row" role="row" data-action="po-detail" data-id="${po.id}"><span>${poImagePlaceholder("small")}</span><span><i class="customer-stamp">${escapeHtml(po.customerCode)}</i><b>${escapeHtml(po.poNumber)}${isTestPurchaseOrder(po) ? ' <i class="test-po-badge">测试</i>' : ""}</b><small>${escapeHtml(po.batchNumber)}</small></span><span><b>${escapeHtml(po.customerStyle)}</b><small>${escapeHtml(po.descriptionZh)} · ${escapeHtml(po.colorZh)}</small></span><span>${escapeHtml(po.destinationCountry)}</span><span><b>${formatQuantity(po.orderedQuantity)}</b><small> 件</small></span><span class="${daysUntil(po.exFactoryDate) < 0 && po.state === "active" ? "overdue" : ""}">${formatDate(po.exFactoryDate)}</span><span><i class="status state-${po.state}">${poStateLabel[po.state]}</i></span><span class="row-arrow">→</span></button>`).join("")}
  </div>`;
}

async function renderPurchaseOrders(): Promise<void> {
  renderLoading("PO 台账");
  const response = await api.purchaseOrders(buildQuery({ limit: 100 }));
  state.purchaseOrders = response.items;
  const canWritePo = hasPermission("po.write");
  const createAction = `<button class="button button-primary heading-action" data-action="create-po" type="button" ${canWritePo ? "" : 'disabled aria-disabled="true" title="当前账号没有新建 PO 权限"'}>+ 新建 PO</button>`;
  workspace().innerHTML = `
    ${pageHeading("02", "PURCHASE ORDERS · 订单主表", "PO 管理", "按客户、状态、货期和关键词查找订单。", createAction)}
    ${filterForm("po")}
    <section id="po-results" class="results-panel"><header><p><b>${response.items.length}</b> 张 PO</p><small>点击任意行查看、激活或修改</small></header>${poRows(response.items)}</section>`;
  bindFilterForm(async (form) => {
    const data = new FormData(form);
    const query = buildQuery({
      customerId: String(data.get("customerId") ?? ""),
      state: String(data.get("state") ?? ""),
      exFactoryDateFrom: String(data.get("exFactoryDateFrom") ?? ""),
      exFactoryDateTo: String(data.get("exFactoryDateTo") ?? ""),
      keyword: String(data.get("keyword") ?? ""),
      limit: 100,
    });
    const result = document.querySelector<HTMLElement>("#po-results");
    if (result) result.classList.add("loading-results");
    try {
      const filtered = await api.purchaseOrders(query);
      state.purchaseOrders = filtered.items;
      if (result)
        result.innerHTML = `<header><p><b>${filtered.items.length}</b> 张 PO</p><small>当前筛选结果</small></header>${poRows(filtered.items)}`;
      bindPoDetailButtons();
    } catch (error) {
      toast(errorMessage(error), "error");
    } finally {
      result?.classList.remove("loading-results");
    }
  });
  document
    .querySelector("[data-action=create-po]")
    ?.addEventListener("click", showCreatePo);
  bindPoDetailButtons();
}

function bindPoDetailButtons(): void {
  document
    .querySelectorAll<HTMLElement>("[data-action=po-detail]")
    .forEach((button) => {
      button.addEventListener(
        "click",
        () => void showPurchaseOrder(button.dataset.id ?? ""),
      );
    });
}

function modal(content: string): HTMLElement {
  const root = document.querySelector<HTMLElement>("#overlay-root");
  if (!root) throw new Error("Overlay root is missing");
  root.innerHTML = `<div class="overlay"><button class="overlay-backdrop" data-action="close-overlay" aria-label="关闭"></button>${content}</div>`;
  root.querySelectorAll("[data-action=close-overlay]").forEach((element) => {
    element.addEventListener("click", closeModal);
  });
  document.body.classList.add("overlay-open");
  return root;
}

function closeModal(): void {
  const root = document.querySelector<HTMLElement>("#overlay-root");
  if (root) root.innerHTML = "";
  document.body.classList.remove("overlay-open");
}

async function showPurchaseOrder(id: string): Promise<void> {
  const root = modal(
    '<aside class="drawer"><div class="drawer-loading"><span></span>正在读取 PO...</div></aside>',
  );
  try {
    const po = await api.purchaseOrder(id);
    const drawer = root.querySelector<HTMLElement>(".drawer");
    if (!drawer) return;
    const canWritePo = hasPermission("po.write");
    const canDeleteTestPo =
      hasPermission("system.admin") && isTestPurchaseOrder(po);
    drawer.innerHTML = `
      <header class="drawer-head"><div><p>${escapeHtml(po.customerCode)} · ${escapeHtml(po.customerName)}</p><h2>${escapeHtml(po.poNumber)}${isTestPurchaseOrder(po) ? ' <i class="test-po-badge">测试 PO</i>' : ""}</h2><span>${escapeHtml(po.batchNumber)} · ${poStateLabel[po.state]}</span></div><button data-action="close-overlay" aria-label="关闭">×</button></header>
      <div class="po-hero po-hero-with-image">${poImagePlaceholder("large")}<div><span>款式</span><h3>${escapeHtml(po.descriptionZh)}</h3><p>${escapeHtml(po.customerStyle)} · ${escapeHtml(po.colorZh)}</p></div></div>
      <dl class="detail-grid">
        <div><dt>订单数量</dt><dd>${formatQuantity(po.orderedQuantity)} 件</dd></div><div><dt>出货方式</dt><dd>${escapeHtml(po.freightMethodZh ?? po.freightMethodOriginal ?? "未填写")}</dd></div>
        <div><dt>订单日期</dt><dd>${formatDate(po.orderDate)}</dd></div><div><dt>出货日期</dt><dd>${formatDate(po.exFactoryDate)}</dd></div>
        <div><dt>目的国家</dt><dd>${escapeHtml(po.destinationCountry)}</dd></div><div><dt>当前版本</dt><dd>V${po.currentVersion}</dd></div>
        <div><dt>原始款式</dt><dd>${escapeHtml(po.descriptionOriginal ?? "未填写")}</dd></div><div><dt>中文款式</dt><dd>${escapeHtml(po.descriptionZh)}</dd></div>
        <div><dt>原始颜色</dt><dd>${escapeHtml(po.colorOriginal ?? "未填写")}</dd></div><div><dt>中文颜色</dt><dd>${escapeHtml(po.colorZh)}</dd></div>
        <div><dt>原始运输</dt><dd>${escapeHtml(po.freightMethodOriginal ?? "未填写")}</dd></div><div><dt>中文运输</dt><dd>${escapeHtml(po.freightMethodZh ?? "未填写")}</dd></div>
        <div><dt>币种 / 单价</dt><dd>${escapeHtml(po.currency ?? "--")} ${po.unitPrice ?? "--"}</dd></div><div><dt>出货地址</dt><dd>${escapeHtml(po.destinationAddress ?? "未填写")}</dd></div>
      </dl>
      <details class="po-extra-data"><summary>其他识别信息</summary><pre>${escapeHtml(JSON.stringify(po.extraData ?? {}, null, 2))}</pre></details>
      ${po.cancellationReason ? `<div class="alert-box"><b>取消原因</b><p>${escapeHtml(po.cancellationReason)}</p></div>` : ""}
      ${
        canWritePo
          ? `<div class="drawer-actions">
              ${["draft", "review"].includes(po.state) ? '<button class="button button-primary" data-action="activate-po">激活生产流程</button>' : ""}
              ${po.state !== "cancelled" ? '<button class="button button-secondary" data-action="edit-po">修改 PO 资料</button><button class="button button-secondary" data-action="shipping-date">修改出货日期</button><button class="button button-danger" data-action="cancel-po">取消 PO</button>' : ""}
              ${canDeleteTestPo ? '<button class="button button-danger" data-action="delete-test-po">删除测试 PO</button>' : ""}
            </div>`
          : ""
      }
      <footer class="drawer-foot">最后更新 ${formatDateTime(po.updatedAt)} · 行版本 ${po.rowVersion}</footer>`;
    drawer
      .querySelector("[data-action=close-overlay]")
      ?.addEventListener("click", closeModal);
    drawer
      .querySelector("[data-action=activate-po]")
      ?.addEventListener("click", async () => {
        if (
          !window.confirm(
            `确认激活 ${po.poNumber} 的 V3 生产流程？激活后将生成 13 个节点。`,
          )
        )
          return;
        try {
          await api.activateWorkflow(po.id, po.rowVersion);
          toast("生产流程已激活。");
          closeModal();
          await renderRoute();
        } catch (error) {
          toast(errorMessage(error), "error");
        }
      });
    drawer
      .querySelector("[data-action=edit-po]")
      ?.addEventListener("click", () => showEditPoForm(po));
    drawer
      .querySelector("[data-action=shipping-date]")
      ?.addEventListener("click", () => showShippingDateForm(po));
    drawer
      .querySelector("[data-action=cancel-po]")
      ?.addEventListener("click", () => showCancelPoForm(po));
    drawer
      .querySelector("[data-action=delete-test-po]")
      ?.addEventListener("click", () => showDeleteTestPoForm(po));
  } catch (error) {
    closeModal();
    toast(errorMessage(error), "error");
  }
}

function showEditPoForm(po: PurchaseOrder): void {
  const testMarkerControl = hasPermission("system.admin")
    ? po.extraData?.localWorkflowDemo === true
      ? '<label class="span-2 test-po-option"><span>测试 PO</span><input type="checkbox" checked disabled /><small>本地演示 PO 固定视为测试数据。</small></label>'
      : `<label class="span-2 test-po-option"><span>测试 PO</span><input name="isTest" type="checkbox" value="true" ${isTestPurchaseOrder(po) ? "checked" : ""} /><small>只有明确标记为测试的 PO 才能由管理员彻底删除。</small></label>`
    : "";
  const root = modal(
    `<form class="wide-modal po-edit-modal" id="po-edit-form"><button class="modal-close" type="button" data-action="close-overlay">×</button><div class="po-edit-heading">${poImagePlaceholder("medium")}<div><p class="section-code">EDIT PURCHASE ORDER</p><h2>修改 PO 资料</h2><span>${escapeHtml(po.customerCode)} · ${escapeHtml(po.poNumber)} · ${escapeHtml(po.batchNumber)}</span></div></div>
      <div class="form-grid">
        <label><span>客户（不可修改）</span><input value="${safeValue(`${po.customerCode} · ${po.customerName}`)}" disabled /></label>
        <label><span>PO 号（不可修改）</span><input value="${safeValue(po.poNumber)}" disabled /></label>
        <label><span>K 批号（不可修改）</span><input value="${safeValue(po.batchNumber)}" disabled /></label>
        <label><span>客款号 *</span><input name="customerStyle" value="${safeValue(po.customerStyle)}" required maxlength="120" /></label>
        <label class="span-2"><span>英文 / 原始款式</span><input name="descriptionOriginal" value="${safeValue(po.descriptionOriginal)}" maxlength="2000" /></label>
        <label class="span-2"><span>中文款式</span><input name="descriptionZh" value="${safeValue(po.descriptionZh)}" maxlength="2000" /></label>
        <label><span>原始颜色</span><input name="colorOriginal" value="${safeValue(po.colorOriginal)}" maxlength="120" /></label>
        <label><span>中文颜色</span><input name="colorZh" value="${safeValue(po.colorZh)}" maxlength="120" /></label>
        <label><span>订单数量 *</span><input name="orderedQuantity" type="number" min="1" step="1" value="${safeValue(po.orderedQuantity)}" required /></label>
        <label><span>目的国家 *</span><input name="destinationCountry" minlength="2" maxlength="2" value="${safeValue(po.destinationCountry)}" required /></label>
        <label class="span-2"><span>出货地址</span><input name="destinationAddress" value="${safeValue(po.destinationAddress)}" maxlength="2000" /></label>
        <label><span>订单日期（可留空）</span><input name="orderDate" type="date" value="${safeValue(po.orderDate)}" /></label>
        <label><span>出厂日期（可留空）</span><input name="exFactoryDate" type="date" value="${safeValue(po.exFactoryDate)}" /></label>
        <label><span>原始运输方式</span><input name="freightMethodOriginal" value="${safeValue(po.freightMethodOriginal)}" maxlength="120" /></label>
        <label><span>中文运输方式</span><input name="freightMethodZh" value="${safeValue(po.freightMethodZh)}" maxlength="120" /></label>
        <label><span>币种</span><input name="currency" value="${safeValue(po.currency)}" maxlength="3" /></label>
        <label><span>单价</span><input name="unitPrice" type="number" min="0" step="0.0001" value="${safeValue(po.unitPrice)}" /></label>
        ${testMarkerControl}
        <label class="span-2"><span>修改原因 *</span><textarea name="reason" required minlength="2" maxlength="1000" placeholder="例如：补充导入时缺失资料"></textarea></label>
      </div>
      <details class="po-extra-data"><summary>其他识别信息（只读）</summary><pre>${escapeHtml(JSON.stringify(po.extraData ?? {}, null, 2))}</pre></details>
      <button class="button button-primary" type="submit">保存 PO 新版本</button>
    </form>`,
  );
  root
    .querySelector<HTMLFormElement>("#po-edit-form")
    ?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.currentTarget as HTMLFormElement;
      const data = new FormData(form);
      const text = (name: string) => String(data.get(name) ?? "").trim();
      const optional = (name: string) => text(name) || null;
      const unitPrice = text("unitPrice");
      const button = form.querySelector<HTMLButtonElement>(
        "button[type=submit]",
      );
      if (button) {
        button.disabled = true;
        button.textContent = "正在保存...";
      }
      try {
        await api.updatePurchaseOrder(po.id, {
          rowVersion: po.rowVersion,
          reason: text("reason"),
          customerStyle: text("customerStyle"),
          descriptionOriginal: optional("descriptionOriginal"),
          ...(text("descriptionZh")
            ? { descriptionZh: text("descriptionZh") }
            : {}),
          colorOriginal: optional("colorOriginal"),
          ...(text("colorZh") ? { colorZh: text("colorZh") } : {}),
          destinationCountry: text("destinationCountry").toUpperCase(),
          destinationAddress: optional("destinationAddress"),
          freightMethodOriginal: optional("freightMethodOriginal"),
          freightMethodZh: optional("freightMethodZh"),
          currency: text("currency").toUpperCase() || null,
          unitPrice: unitPrice ? Number(unitPrice) : null,
          orderedQuantity: Number(text("orderedQuantity")),
          orderDate: optional("orderDate"),
          exFactoryDate: optional("exFactoryDate"),
          ...(hasPermission("system.admin") &&
          po.extraData?.localWorkflowDemo !== true
            ? {
                extraData: {
                  ...(po.extraData ?? {}),
                  isTest: data.get("isTest") === "true",
                },
              }
            : {}),
        });
        closeModal();
        toast("PO 资料已更新，并已保存为新版本。");
        await renderRoute();
      } catch (error) {
        toast(errorMessage(error), "error");
        if (button) {
          button.disabled = false;
          button.textContent = "保存 PO 新版本";
        }
      }
    });
}

function showShippingDateForm(po: PurchaseOrder): void {
  const root = modal(
    `<form class="compact-modal" id="shipping-form"><button class="modal-close" type="button" data-action="close-overlay">×</button><p class="section-code">SHIPPING DATE</p><h2>修改出货日期</h2><div class="compact-po-identity">${poImagePlaceholder("small")}<p>${escapeHtml(po.customerCode)} · PO ${escapeHtml(po.poNumber)}</p></div><label><span>新出货日期</span><input type="date" name="date" value="${po.exFactoryDate ?? ""}" required /></label><label><span>修改原因</span><textarea name="reason" required minlength="2" maxlength="1000" placeholder="客户改期、生产调整等"></textarea></label><button class="button button-primary" type="submit">保存新日期</button></form>`,
  );
  root
    .querySelector<HTMLFormElement>("#shipping-form")
    ?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const data = new FormData(event.currentTarget as HTMLFormElement);
      try {
        await api.updateShippingDate(po.id, {
          rowVersion: po.rowVersion,
          reason: data.get("reason"),
          exFactoryDate: data.get("date"),
        });
        closeModal();
        toast("出货日期已更新，并已记录修改原因。");
        await renderRoute();
      } catch (error) {
        toast(errorMessage(error), "error");
      }
    });
}

function showCancelPoForm(po: PurchaseOrder): void {
  const root = modal(
    `<form class="compact-modal danger-modal" id="cancel-form"><button class="modal-close" type="button" data-action="close-overlay">×</button><p class="section-code">CANCEL ORDER</p><h2>取消 PO</h2><div class="compact-po-identity">${poImagePlaceholder("small")}<p>${escapeHtml(po.customerCode)} · ${escapeHtml(po.poNumber)}</p></div><p>取消后任何角色都不能继续更新状态，历史记录会完整保留。</p><label><span>取消原因</span><textarea name="reason" required minlength="2" maxlength="1000" placeholder="请明确填写原因"></textarea></label><button class="button button-danger" type="submit">确认取消 ${escapeHtml(po.poNumber)}</button></form>`,
  );
  root
    .querySelector<HTMLFormElement>("#cancel-form")
    ?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const data = new FormData(event.currentTarget as HTMLFormElement);
      try {
        await api.cancelPurchaseOrder(po.id, {
          rowVersion: po.rowVersion,
          reason: data.get("reason"),
        });
        closeModal();
        toast("PO 已取消，状态历史仍然保留。");
        await renderRoute();
      } catch (error) {
        toast(errorMessage(error), "error");
      }
    });
}

function showDeleteTestPoForm(po: PurchaseOrder): void {
  if (!hasPermission("system.admin") || !isTestPurchaseOrder(po)) {
    toast("只有管理员可以删除明确标记的测试 PO。", "error");
    return;
  }
  const root = modal(
    `<form class="compact-modal danger-modal" id="delete-test-po-form"><button class="modal-close" type="button" data-action="close-overlay">×</button><p class="section-code">DELETE TEST ORDER</p><h2>删除测试 PO</h2><div class="compact-po-identity">${poImagePlaceholder("small")}<p>${escapeHtml(po.customerCode)} · ${escapeHtml(po.poNumber)}</p></div><div class="alert-box"><b>不可恢复</b><p>将彻底删除这张测试 PO、生产节点、所有版本与操作历史，以及仅属于它的原始文件和导出文件。正式 PO 不能使用此功能。</p></div><label><span>删除原因</span><textarea name="reason" required minlength="2" maxlength="1000" placeholder="例如：清理本地联调测试数据"></textarea></label><label><span>输入 PO 号确认</span><input name="confirmationPoNumber" required autocomplete="off" placeholder="${escapeHtml(po.poNumber)}" /></label><button class="button button-danger" type="submit">删除测试 PO</button></form>`,
  );
  root
    .querySelector<HTMLFormElement>("#delete-test-po-form")
    ?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.currentTarget as HTMLFormElement;
      const data = new FormData(form);
      const confirmationPoNumber = String(
        data.get("confirmationPoNumber") ?? "",
      ).trim();
      const reason = String(data.get("reason") ?? "").trim();
      if (confirmationPoNumber !== po.poNumber) {
        toast("输入的 PO 号不一致，未执行删除。", "error");
        return;
      }
      if (
        !window.confirm(
          `最后确认：永久删除测试 PO ${po.poNumber} 及其文件、进度和全部历史记录？此操作不可恢复。`,
        )
      ) {
        return;
      }
      const button = form.querySelector<HTMLButtonElement>(
        "button[type=submit]",
      );
      if (button) {
        button.disabled = true;
        button.textContent = "正在彻底删除...";
      }
      try {
        const result = await api.deleteTestPurchaseOrder(po.id, {
          rowVersion: po.rowVersion,
          confirmationPoNumber,
          reason,
        });
        closeModal();
        toast(
          `测试 PO ${result.poNumber} 已删除，共清理 ${result.deletedFileCount} 个文件。`,
        );
        await renderRoute();
      } catch (error) {
        toast(errorMessage(error), "error");
        if (button) {
          button.disabled = false;
          button.textContent = "删除测试 PO";
        }
      }
    });
}

function showCreatePo(): void {
  const testMarkerControl = hasPermission("system.admin")
    ? '<label class="span-2 test-po-option"><span>测试 PO</span><input name="isTest" type="checkbox" value="true" /><small>勾选后，该 PO 可由管理员使用“删除测试 PO”彻底清理。</small></label>'
    : "";
  const root = modal(
    `<form class="wide-modal" id="create-po-form"><button class="modal-close" type="button" data-action="close-overlay">×</button><p class="section-code">NEW PURCHASE ORDER</p><h2>新建 PO</h2><p>仅在原始文件无法自动识别时手工建档。客户与 PO 号创建后不能混用。</p><div class="form-grid"><label><span>客户 *</span><select name="customerId" required>${customerOptions("", "请选择客户")}</select></label><label><span>PO 号 *</span><input name="poNumber" required maxlength="100" /></label><label><span>K 批号</span><input name="batchNumber" pattern="K[0-9]+" placeholder="留空自动递增" /></label><label><span>客款号 *</span><input name="customerStyle" required maxlength="120" /></label><label class="span-2"><span>中文款式描述 *</span><input name="descriptionZh" required maxlength="2000" /></label><label><span>中文颜色 *</span><input name="colorZh" required maxlength="120" /></label><label><span>目的国家代码 *</span><input name="destinationCountry" required minlength="2" maxlength="2" placeholder="GB" /></label><label><span>订单数量 *</span><input name="orderedQuantity" type="number" min="1" step="1" required /></label><label><span>订单日期 *</span><input name="orderDate" type="date" required /></label><label><span>出货日期 *</span><input name="exFactoryDate" type="date" required /></label><label><span>出货方式</span><input name="freightMethodZh" maxlength="120" /></label>${testMarkerControl}</div><button class="button button-primary" type="submit">建立 PO 草稿</button></form>`,
  );
  root
    .querySelector<HTMLFormElement>("#create-po-form")
    ?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.currentTarget as HTMLFormElement;
      const data = new FormData(form);
      const body: Record<string, unknown> = {};
      for (const [key, raw] of data.entries()) {
        if (key === "isTest") continue;
        const value = String(raw).trim();
        if (value)
          body[key] = key === "orderedQuantity" ? Number(value) : value;
      }
      if (data.get("isTest") === "true") {
        body.extraData = { isTest: true };
      }
      try {
        await api.createPurchaseOrder(body);
        closeModal();
        toast("PO 草稿已建立。");
        await renderPurchaseOrders();
      } catch (error) {
        toast(errorMessage(error), "error");
      }
    });
}

interface ProgressGroup {
  po: WorkflowTask;
  tasks: WorkflowTask[];
}

function groupTasks(tasks: WorkflowTask[]): ProgressGroup[] {
  const groups = new Map<string, ProgressGroup>();
  for (const task of tasks) {
    const existing = groups.get(task.purchaseOrderId);
    if (existing) existing.tasks.push(task);
    else groups.set(task.purchaseOrderId, { po: task, tasks: [task] });
  }
  return [...groups.values()].map((group) => ({
    ...group,
    tasks: group.tasks.sort((a, b) => a.sequence - b.sequence),
  }));
}

function progressRows(groups: ProgressGroup[]): string {
  if (!groups.length)
    return '<div class="empty-state table-empty"><b>没有符合条件的生产进度</b><span>未激活的 PO 不会出现在完整进度中。</span></div>';
  return `<div class="progress-list">${groups
    .map(({ po, tasks }) => {
      const current =
        tasks.find((task) => ["ready", "partial"].includes(task.state)) ??
        tasks.find((task) => task.state === "locked") ??
        tasks.at(-1);
      return `<button class="progress-row" data-action="progress-detail" data-po-id="${po.purchaseOrderId}"><div class="progress-identity">${poImagePlaceholder("small")}<span class="customer-stamp">${escapeHtml(po.customerCode)}</span><span><b>${escapeHtml(po.batchNumber)} · ${escapeHtml(po.poNumber)}</b><small>${escapeHtml(po.customerName)} · ${escapeHtml(po.customerStyle)} · ${escapeHtml(po.colorZh)}</small></span></div><div class="stage-track" aria-label="13 个生产节点">${tasks.map((task) => `<i class="node-${task.state}" title="${escapeHtml(task.stageLabel)}：${progressStateLabel[task.state]}"><span>${task.sequence}</span></i>`).join("")}</div><div class="current-stage"><small>当前节点</small><b>${escapeHtml(current?.stageLabel ?? "--")}</b><span>${escapeHtml(current?.roleLabel ?? current?.roleKey ?? "--")}</span></div><div class="progress-qty"><strong>${formatQuantity(current?.releasedQuantity ?? 0)}</strong><span>/ ${formatQuantity(po.orderedQuantity)}</span><i><span style="width:${taskPercent(current ?? po)}%"></span></i></div><div class="ship-cell ${daysUntil(po.exFactoryDate) < 0 ? "overdue" : ""}"><small>出货</small><b>${formatDate(po.exFactoryDate, false)}</b></div><span class="row-arrow">→</span></button>`;
    })
    .join("")}</div>`;
}

function progressMatrix(groups: ProgressGroup[]): string {
  if (!groups.length) return "";
  const stages = Array.from({ length: 13 }, (_, index) => {
    const sequence = index + 1;
    return groups
      .flatMap(({ tasks }) => tasks)
      .find((task) => task.sequence === sequence);
  });
  return `<div class="node-matrix-scroll"><table class="node-matrix">
    <thead><tr><th>图片</th><th>客户 / PO / 款号</th>${stages.map((task, index) => `<th><span>${String(index + 1).padStart(2, "0")}</span>${escapeHtml(task?.stageLabel ?? `节点 ${index + 1}`)}</th>`).join("")}<th>出厂日期</th></tr></thead>
    <tbody>${groups
      .map(
        ({ po, tasks }) => `<tr>
        <td>${poImagePlaceholder("small")}</td>
        <td><button class="matrix-identity" data-action="progress-detail" data-po-id="${po.purchaseOrderId}"><span class="customer-stamp">${escapeHtml(po.customerCode)}</span><b>${escapeHtml(po.batchNumber)} · ${escapeHtml(po.poNumber)}</b><small>${escapeHtml(po.customerStyle)} · ${escapeHtml(po.colorZh)}</small></button></td>
        ${stages
          .map((_stage, index) => {
            const task = tasks.find((item) => item.sequence === index + 1);
            return task
              ? `<td class="matrix-state matrix-${task.state}"><button data-action="progress-detail" data-po-id="${po.purchaseOrderId}" title="${escapeHtml(`${task.stageLabel} · ${progressStateLabel[task.state]} · ${task.roleLabel ?? task.roleKey}`)}"><b>${progressStateLabel[task.state]}</b><small>${escapeHtml(task.roleLabel ?? task.roleKey)}</small><i>${formatQuantity(task.releasedQuantity)}</i></button></td>`
              : '<td class="matrix-state matrix-empty"><span>—</span></td>';
          })
          .join("")}
        <td class="matrix-date ${daysUntil(po.exFactoryDate) < 0 ? "overdue" : ""}">${formatDate(po.exFactoryDate)}</td>
      </tr>`,
      )
      .join("")}</tbody>
  </table></div>`;
}

async function renderProgress(): Promise<void> {
  renderLoading("完整生产进度");
  state.progressFilters = { bucket: "all" };
  const exportAction = hasPermission("document.generate")
    ? '<button class="button button-secondary heading-action" data-action="export-internal-progress">导出内部进度表</button>'
    : "";
  const response = await api.tasks(
    buildQuery({ ...state.progressFilters, scope: taskScope(), limit: 200 }),
  );
  state.tasks = response.items;
  const groups = groupTasks(response.items);
  workspace().innerHTML = `
    ${pageHeading("03", "FULL PROGRESS · 全节点状态", "完整进度", `查看每张 PO 的 ${WORKFLOW_STAGE_COUNT} 个节点和 ${WORKFLOW_FIELD_COUNT} 个小状态。`, exportAction)}
    ${progressAccessNotice()}
    ${filterForm("progress")}
    <section id="progress-results" class="results-panel progress-results"><header><p><b>${groups.length}</b> 张 PO · ${response.items.length} 个节点</p><div class="track-legend"><span class="ready">当前</span><span class="complete">完成</span><span class="locked">等待</span><span class="skipped">跳过</span></div></header>${progressMatrix(groups)}<details class="progress-card-section"><summary>查看流程卡片</summary>${progressRows(groups)}</details></section>`;
  bindProgressButtons();
  bindFilterForm(async (form) => {
    const filters = progressFiltersFromForm(form);
    try {
      const filtered = await api.tasks(
        buildQuery({
          ...filters,
          scope: taskScope(),
          limit: 200,
        }),
      );
      state.progressFilters = filters;
      state.tasks = filtered.items;
      const nextGroups = groupTasks(filtered.items);
      const result = document.querySelector<HTMLElement>("#progress-results");
      if (result)
        result.innerHTML = `<header><p><b>${nextGroups.length}</b> 张 PO · ${filtered.items.length} 个节点</p><small>当前筛选结果</small></header>${progressMatrix(nextGroups)}<details class="progress-card-section"><summary>查看流程卡片</summary>${progressRows(nextGroups)}</details>`;
      bindProgressButtons();
    } catch (error) {
      toast(errorMessage(error), "error");
    }
  });
  document
    .querySelector("[data-action=export-internal-progress]")
    ?.addEventListener("click", () => void exportCurrentInternalProgress());
}

function bindProgressButtons(): void {
  document
    .querySelectorAll<HTMLElement>("[data-action=progress-detail]")
    .forEach((button) => {
      button.addEventListener(
        "click",
        () => void showProgressDetail(button.dataset.poId ?? ""),
      );
    });
}

async function showProgressDetail(poId: string): Promise<void> {
  const root = modal(
    `<aside class="drawer progress-drawer"><div class="drawer-loading"><span></span>正在合并 ${WORKFLOW_FIELD_COUNT} 个状态...</div></aside>`,
  );
  try {
    const progress = await api.purchaseOrderProgress(poId);
    const details = progress.tasks;
    const first = details[0];
    const drawer = root.querySelector<HTMLElement>(".drawer");
    if (!first || !drawer) return;
    const fieldCount = details.reduce(
      (total, task) => total + task.fields.length,
      0,
    );
    drawer.innerHTML = `<header class="drawer-head progress-drawer-head">${poImagePlaceholder("medium")}<div><p>${escapeHtml(first.customerCode)} · ${escapeHtml(first.customerName)}</p><h2>${escapeHtml(first.batchNumber)} · ${escapeHtml(first.poNumber)}</h2><span>${escapeHtml(first.customerStyle)} · ${formatQuantity(first.orderedQuantity)} 件 · ${formatDate(first.exFactoryDate)} 出货</span></div><button data-action="close-overlay" aria-label="关闭">×</button></header><div class="progress-summary"><div><small>生产节点</small><strong>${details.length}</strong></div><div><small>状态字段</small><strong>${fieldCount}</strong></div><div><small>已完成节点</small><strong>${details.filter((task) => ["complete", "closed", "skipped"].includes(task.state)).length}</strong></div></div><div class="stage-sections">${details.map((task) => `<section class="stage-section"><header><span>${String(task.sequence).padStart(2, "0")}</span><div><h3>${escapeHtml(task.stageLabel)}</h3><p>${escapeHtml(task.roleLabel ?? task.roleKey)} · ${progressStateLabel[task.state]}</p><i class="task-access ${task.canEdit ? "can-edit" : "read-only"}">${escapeHtml(task.canEdit ? "可更新：当前账号可处理此节点" : (progressEditReasonLabel[task.editBlockReason ?? ""] ?? "只读：仅查看流程上下文"))}</i></div><strong>${formatQuantity(task.releasedQuantity)} / ${formatQuantity(task.orderedQuantity)}</strong></header><div class="field-ledger">${task.fields.map((field) => `<div class="${field.applicable === false ? "field-inactive" : ""}"><span>${escapeHtml(field.column)}</span><b>${escapeHtml(field.label)}</b><strong>${field.applicable === false ? "本批号不适用" : fieldValue(field)}</strong><small>${field.applicable === false ? "保留原表列" : formatDateTime(field.status?.updatedAt)}</small></div>`).join("")}</div></section>`).join("")}</div>`;
    attachProgressCorrections(drawer, progress, async () => {
      if (!drawer.isConnected) return;
      closeModal();
      await renderProgress();
      await showProgressDetail(poId);
    });
    drawer
      .querySelector("[data-action=close-overlay]")
      ?.addEventListener("click", closeModal);
  } catch (error) {
    closeModal();
    toast(errorMessage(error), "error");
  }
}

function fieldValue(field: WorkflowTaskDetail["fields"][number]): string {
  if (!field.status) return "未填写";
  if (field.type === "number")
    return `${formatQuantity(field.status.numericValue ?? 0)}${field.unit ? ` ${escapeHtml(field.unit)}` : ""}`;
  if (field.type === "boolean")
    return field.status.value === true ? "完成" : "未完成";
  if (field.type === "image")
    return field.status.value ? "已上传图片" : "无图片";
  return escapeHtml(field.status.value ?? "未填写");
}

async function exportCurrentInternalProgress(): Promise<void> {
  try {
    const batch = await api.generateProgressDocument(state.progressFilters);
    const purchaseOrderCount =
      batch.validationResult.purchaseOrderCount ??
      new Set(state.tasks.map(({ purchaseOrderId }) => purchaseOrderId)).size;
    toast(`已按当前筛选提交 ${purchaseOrderCount} 张 PO，正在生成内部进度表。`);
    await waitForGeneration(batch);
  } catch (error) {
    toast(errorMessage(error), "error");
  }
}

function importRows(items: SourceFileRecord[]): string {
  const labels: Record<SourceFileRecord["state"], string> = {
    uploaded: "已上传",
    queued: "排队中",
    processing: "解析中",
    review: "待核对",
    accepted: "已接收",
    rejected: "失败",
  };
  if (!items.length)
    return '<div class="empty-state table-empty"><b>暂无导入记录</b><span>上传 PDF 或 XLSX 后，系统会自动识别客户。</span></div>';
  return `<div class="import-list">${items.map((item) => `<article><span class="file-type">${item.originalName.toLowerCase().endsWith(".pdf") ? "PDF" : "XLSX"}</span><div><b>${escapeHtml(item.originalName)}</b><small>${escapeHtml(item.customerCode ?? "未识别客户")} · ${escapeHtml(item.customerName ?? "")}</small></div><span>${(item.sizeBytes / 1024 / 1024).toFixed(2)} MB</span><span>${formatDateTime(item.createdAt)}</span><i class="status import-${item.state}">${labels[item.state]}</i>${item.state === "review" ? `<button class="import-review-link" data-action="review-import" data-id="${item.id}">核对 →</button>` : "<span></span>"}</article>`).join("")}</div>`;
}

function importUploadFields(): string {
  return `<div><p class="section-code">NEW IMPORT</p><h2>批量导入原始 PO</h2><p>可一次选择多份文件；系统读取内容后自动识别客户。</p></div><label class="drop-zone"><input type="file" name="files" accept=".pdf,.xlsx,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" multiple required /><span class="drop-icon">↓</span><b data-import-selection>选择或拖入 PDF、XLSX</b><small data-import-selection-detail>支持多选 · 单个文件最大 25 MB · 无需选择客户</small></label><button class="button button-primary" type="submit">上传并预览 PO 内容</button>`;
}

function bindImportUploadForm(form: HTMLFormElement): void {
  const input = form.querySelector<HTMLInputElement>("[name=files]");
  const zone = form.querySelector<HTMLElement>(".drop-zone");
  const showSelection = () => {
    const files = [...(input?.files ?? [])];
    const title = form.querySelector<HTMLElement>("[data-import-selection]");
    const detail = form.querySelector<HTMLElement>(
      "[data-import-selection-detail]",
    );
    if (title)
      title.textContent = files.length
        ? `已选择 ${files.length} 个 PO 文件`
        : "选择或拖入 PDF、XLSX";
    if (detail)
      detail.textContent = files.length
        ? files.map(({ name }) => name).join(" · ")
        : "支持多选 · 单个文件最大 25 MB · 无需选择客户";
  };
  input?.addEventListener("change", showSelection);
  zone?.addEventListener("dragover", (event) => {
    event.preventDefault();
    zone.classList.add("is-dragging");
  });
  zone?.addEventListener("dragleave", () =>
    zone.classList.remove("is-dragging"),
  );
  zone?.addEventListener("drop", (event) => {
    event.preventDefault();
    zone.classList.remove("is-dragging");
    if (input && event.dataTransfer?.files.length) {
      input.files = event.dataTransfer.files;
      showSelection();
    }
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const files = [...(input?.files ?? [])].filter((file) => file.size > 0);
    if (files.length === 0) {
      toast("请至少选择一个有效的 PO 文件。", "error");
      return;
    }
    const button = form.querySelector<HTMLButtonElement>("button[type=submit]");
    if (button) {
      button.disabled = true;
      button.textContent = `正在上传 0 / ${files.length}`;
    }
    const entries: BatchImportEntry[] = [];
    for (const [index, file] of files.entries()) {
      if (button)
        button.textContent = `正在上传 ${index + 1} / ${files.length}`;
      try {
        const uploaded = await api.upload(file);
        entries.push({ fileName: file.name, sourceFile: uploaded.sourceFile });
      } catch (error) {
        entries.push({ error: errorMessage(error), fileName: file.name });
      }
    }
    showImportBatch(entries);
    const uploadedCount = entries.filter(({ sourceFile }) => sourceFile).length;
    toast(
      uploadedCount === entries.length
        ? `已上传 ${uploadedCount} 个文件，正在自动解析。`
        : `已上传 ${uploadedCount} 个文件，${entries.length - uploadedCount} 个未进入队列。`,
      uploadedCount ? "success" : "error",
    );
    if (state.route === "imports") await renderImports();
  });
}

function showImportPo(): void {
  const root = modal(
    `<form class="wide-modal upload-panel import-upload-modal" data-import-upload-form><button class="modal-close" type="button" data-action="close-overlay">×</button>${importUploadFields()}</form>`,
  );
  const form = root.querySelector<HTMLFormElement>("[data-import-upload-form]");
  if (form) bindImportUploadForm(form);
}

function safeValue(value: unknown): string {
  return escapeHtml(value === null || value === undefined ? "" : String(value));
}

interface BatchImportEntry {
  accepting?: boolean;
  drafts?: ParsedImportDraft[];
  error?: string;
  postImportWarnings?: string[];
  fileName: string;
  sourceFile?: SourceFileRecord;
}

const importStateLabels: Record<SourceFileRecord["state"], string> = {
  uploaded: "已上传",
  queued: "等待解析",
  processing: "正在解析",
  review: "解析完成",
  accepted: "已导入",
  rejected: "解析失败",
};

function sourceDrafts(sourceFile: SourceFileRecord): ParsedImportDraft[] {
  return Array.isArray(sourceFile.metadata.drafts)
    ? sourceFile.metadata.drafts
    : [];
}

function workingDrafts(entry: BatchImportEntry): ParsedImportDraft[] {
  if (!entry.drafts && entry.sourceFile) {
    entry.drafts = sourceDrafts(entry.sourceFile).map((draft) => ({
      ...draft,
      extraData: { ...(draft.extraData ?? {}) },
    }));
  }
  return entry.drafts ?? [];
}

function sourceIssues(sourceFile: SourceFileRecord): ImportReviewIssue[] {
  return Array.isArray(sourceFile.metadata.issues)
    ? sourceFile.metadata.issues.filter(
        ({ code }) =>
          code !== "CHINESE_DESCRIPTION_REQUIRED" &&
          code !== "CHINESE_COLOR_REQUIRED",
      )
    : [];
}

function directImportMissing(draft: ParsedImportDraft): string[] {
  const missing: string[] = [];
  if (!draft.batchNumber || !/^K[1-9][0-9]{0,14}$/.test(draft.batchNumber))
    missing.push("有效 K 批号（如 K27）");
  if (!draft.customerCode?.trim()) missing.push("客户");
  if (!draft.poNumber?.trim()) missing.push("PO 号");
  if (!draft.customerStyle?.trim()) missing.push("客款号");
  if (!draft.destinationCountry?.trim()) missing.push("目的国家");
  if (!draft.orderedQuantity || draft.orderedQuantity <= 0)
    missing.push("订单数量");
  return missing;
}

function canDirectImport(
  sourceFile: SourceFileRecord,
  drafts = sourceDrafts(sourceFile),
): boolean {
  return (
    sourceFile.state === "review" &&
    drafts.length > 0 &&
    drafts.every((draft) => directImportMissing(draft).length === 0)
  );
}

function directImportDraft(draft: ParsedImportDraft, index: number) {
  return {
    batchNumber: draft.batchNumber,
    draftKey: draft.draftKey ?? `manual-${index + 1}`,
    customerCode: draft.customerCode?.trim() ?? "",
    poNumber: draft.poNumber?.trim() ?? "",
    customerStyle: draft.customerStyle?.trim() ?? "",
    descriptionOriginal: draft.descriptionOriginal?.trim() || null,
    descriptionZh:
      draft.descriptionZh?.trim() ||
      draft.descriptionOriginal?.trim() ||
      draft.customerStyle?.trim() ||
      null,
    colorOriginal: draft.colorOriginal?.trim() || null,
    colorZh: draft.colorZh?.trim() || draft.colorOriginal?.trim() || null,
    destinationCountry: draft.destinationCountry?.trim().toUpperCase() ?? "",
    destinationAddress: draft.destinationAddress?.trim() || null,
    freightMethodOriginal: draft.freightMethodOriginal?.trim() || null,
    freightMethodZh: draft.freightMethodZh?.trim() || null,
    currency: draft.currency?.trim().toUpperCase() || null,
    unitPrice: draft.unitPrice ?? null,
    orderedQuantity: draft.orderedQuantity ?? 0,
    orderDate: draft.orderDate?.trim() || null,
    exFactoryDate: draft.exFactoryDate?.trim() || null,
    extraData: draft.extraData ?? {},
  };
}

function importEditor(options: {
  draftIndex: number;
  entryIndex: number;
  field: keyof ParsedImportDraft;
  placeholder?: string;
  type?: "date" | "number" | "text";
  value: unknown;
  disabled?: boolean;
}): string {
  return `<input class="import-cell-input" aria-label="${options.field === "batchNumber" ? "K 批号" : escapeHtml(String(options.field))}" data-import-entry="${options.entryIndex}" data-import-draft="${options.draftIndex}" data-import-field="${String(options.field)}" type="${options.type ?? "text"}" value="${safeValue(options.value)}" placeholder="${escapeHtml(options.placeholder ?? "")} " ${options.type === "number" ? 'min="0" step="any"' : ""} ${options.disabled ? "disabled" : ""} />`;
}

function importPreviewRows(
  drafts: readonly ParsedImportDraft[],
  entryIndex: number,
): string {
  return drafts
    .map((draft, draftIndex) => {
      const editor = (
        field: keyof ParsedImportDraft,
        type: "date" | "number" | "text" = "text",
        placeholder = "",
      ) =>
        importEditor({
          draftIndex,
          entryIndex,
          field,
          placeholder,
          type,
          value: draft[field],
          disabled:
            field === "batchNumber" && Boolean(draft.existingBatchNumber),
        });
      return `<tr class="import-editor-row">
        <td><span class="po-image-placeholder po-image-small"><i>IMAGE</i><small>待上传</small></span></td>
        <td>${editor("customerCode", "text", "自动识别")}</td>
        <td>${editor("poNumber")}</td>
        <td>${editor("batchNumber", "text", "自动编号")}${draft.existingBatchNumber ? "<small>已有 PO，保留批号</small>" : ""}</td>
        <td>${editor("customerStyle")}</td>
        <td class="import-wide-cell">${editor("descriptionOriginal")}</td>
        <td class="import-wide-cell">${editor("descriptionZh", "text", "可选")}</td>
        <td>${editor("colorOriginal")}</td>
        <td>${editor("colorZh", "text", "可选")}</td>
        <td>${editor("orderedQuantity", "number")}</td>
        <td>${editor("orderDate", "date", "可后补")}</td>
        <td>${editor("exFactoryDate", "date", "可后补")}</td>
        <td>${editor("destinationCountry")}</td>
        <td class="import-wide-cell">${editor("destinationAddress")}</td>
        <td>${editor("freightMethodOriginal")}</td>
        <td>${editor("freightMethodZh")}</td>
        <td>${editor("currency")}</td>
        <td>${editor("unitPrice", "number")}</td>
        <td><details class="import-extra"><summary>查看</summary><pre>${safeValue(JSON.stringify(draft.extraData ?? {}, null, 2))}</pre></details></td>
      </tr>`;
    })
    .join("");
}

function importBatchCard(entry: BatchImportEntry, index: number): string {
  if (!entry.sourceFile) {
    return `<article class="import-batch-file has-error"><header><span class="file-type">${entry.fileName.toLowerCase().endsWith(".pdf") ? "PDF" : "XLSX"}</span><div><b>${escapeHtml(entry.fileName)}</b><small>文件未进入解析队列</small></div><i>上传失败</i></header><p class="import-batch-error">${escapeHtml(entry.error ?? "文件上传失败，请重试。")}</p></article>`;
  }
  const sourceFile = entry.sourceFile;
  if (sourceFile.state === "accepted") {
    const savedDrafts = Array.isArray(sourceFile.metadata.acceptedDrafts)
      ? (sourceFile.metadata.acceptedDrafts as ParsedImportDraft[])
      : workingDrafts(entry);
    const warnings = entry.postImportWarnings ?? [];
    return `<article class="import-batch-file import-batch-accepted"><header><span class="file-type">${entry.fileName.toLowerCase().endsWith(".pdf") ? "PDF" : "XLSX"}</span><div><b>${escapeHtml(entry.fileName)}</b><small>${escapeHtml(sourceFile.customerName ?? sourceFile.customerCode ?? "")}</small></div><i>${warnings.length ? "已导入 · 需处理" : "导入成功"}</i></header><ul class="import-saved-orders">${savedDrafts.map((draft) => `<li><b>${escapeHtml(draft.poNumber ?? "")}</b><span>${escapeHtml(draft.batchNumber ?? "")}</span><span>${formatQuantity(draft.orderedQuantity ?? 0)} 件</span></li>`).join("")}</ul>${warnings.map((message) => `<p class="import-batch-warning" role="alert">${escapeHtml(message)}</p>`).join("")}</article>`;
  }
  const drafts = workingDrafts(entry);
  const issues = sourceIssues(sourceFile);
  const missing = [
    ...new Set(drafts.flatMap((draft) => directImportMissing(draft))),
  ];
  const ready = canDirectImport(sourceFile, drafts);
  const failureMessage =
    typeof sourceFile.metadata.failureMessage === "string"
      ? sourceFile.metadata.failureMessage
      : "未能识别该文件。";
  const action = ready
    ? `<button class="button button-primary" type="button" data-action="accept-batch-file" data-index="${index}" ${entry.accepting ? "disabled" : ""}>${entry.accepting ? "正在导入..." : "直接导入"}</button>`
    : sourceFile.state === "review" && drafts.length > 0
      ? '<button class="button button-secondary" type="button" disabled>补全必填项后导入</button>'
      : "";
  const progress = ["uploaded", "queued", "processing"].includes(
    sourceFile.state,
  );
  return `<article class="import-batch-file import-batch-${sourceFile.state}">
    <header><span class="file-type">${entry.fileName.toLowerCase().endsWith(".pdf") ? "PDF" : "XLSX"}</span><div><b>${escapeHtml(entry.fileName)}</b><small>${escapeHtml(sourceFile.customerName ?? sourceFile.customerCode ?? "正在自动识别客户")} · ${(sourceFile.sizeBytes / 1024 / 1024).toFixed(2)} MB</small></div><i>${progress ? '<span class="mini-spinner"></span>' : ""}${importStateLabels[sourceFile.state]}</i>${action}</header>
    ${entry.error ? `<p class="import-batch-error">${escapeHtml(entry.error)}</p>` : ""}
    ${sourceFile.state === "rejected" ? `<p class="import-batch-error">${escapeHtml(failureMessage)}</p>` : ""}
    ${sourceFile.state === "review" && missing.length ? `<p class="import-batch-warning">请直接在下方表格补全：${missing.map(escapeHtml).join("、")}。订单日期和出厂日期可在导入后补充。</p>` : ""}
    ${issues.length ? `<div class="import-batch-issues">${issues.map(({ message, severity }) => `<span class="issue-${severity}">${escapeHtml(message)}</span>`).join("")}</div>` : ""}
    ${drafts.length ? `<div class="import-preview-table"><table><thead><tr><th>图片</th><th>客户 *</th><th>PO 号 *</th><th>K 批号 *<br><small>可修改</small></th><th>客款号 *</th><th>原始款式</th><th>中文款式</th><th>原始颜色</th><th>中文颜色</th><th>数量 *</th><th>订单日期<br><small>可后补</small></th><th>出厂日期<br><small>可后补</small></th><th>目的国 *</th><th>出货地址</th><th>原始运输</th><th>中文运输</th><th>币种</th><th>单价</th><th>其他识别信息</th></tr></thead><tbody>${importPreviewRows(drafts, index)}</tbody></table></div>` : progress ? '<div class="import-batch-waiting"><span></span>正在读取 PO 内容，完成后会自动显示...</div>' : ""}
  </article>`;
}

function showImportBatch(entries: BatchImportEntry[]): void {
  let batchNumbersReady = false;
  let batchNumberError = "";
  let previewRevision = 0;
  let acceptingBatch = false;
  const reviewDrafts = () =>
    entries.flatMap((entry) =>
      entry.sourceFile?.state === "review" ? workingDrafts(entry) : [],
    );
  for (const entry of entries) {
    if (entry.sourceFile?.state === "review") workingDrafts(entry);
  }
  const root = modal(`<section class="import-batch-modal" data-import-batch>
    <header><div><p>BATCH PO IMPORT · 批量 PO 导入</p><h2 data-import-batch-title>核对源文件内容</h2><span data-import-batch-summary>正在准备预览...</span></div><button class="modal-close" type="button" data-action="close-overlay">×</button></header>
    <div class="import-batch-result" data-import-batch-result role="status" hidden></div>
    <div class="import-batch-files" data-import-batch-files></div>
    <p class="import-batch-warning" data-batch-number-message></p>
    <button class="button button-secondary" type="button" data-action="refresh-batch-numbers">刷新自动批号</button>
    <footer><small data-import-footer-note>核对 PO 内容和批号后再导入；中文款式和中文颜色均非必填。</small><button class="button button-secondary" type="button" data-action="finish-import" hidden>完成</button><button class="button button-primary" type="button" data-action="view-imported-pos" hidden>查看已导入 PO</button><button class="button button-primary" type="button" data-action="accept-ready">导入全部可导入 PO</button></footer>
  </section>`);
  const batch = root.querySelector<HTMLElement>("[data-import-batch]");
  if (!batch) return;

  const render = () => {
    if (!root.querySelector("[data-import-batch]")) return;
    const readyCount = entries.filter(
      (entry) =>
        batchNumbersReady &&
        !duplicateImportBatchNumber(reviewDrafts()) &&
        entry.sourceFile &&
        canDirectImport(entry.sourceFile, workingDrafts(entry)) &&
        !entry.accepting,
    ).length;
    const acceptedCount = entries.filter(
      ({ sourceFile }) => sourceFile?.state === "accepted",
    ).length;
    const allAccepted =
      entries.length > 0 &&
      acceptedCount === entries.length &&
      !acceptingBatch &&
      !entries.some((entry) => entry.accepting);
    const hasWarnings = entries.some(
      (entry) => entry.postImportWarnings?.length,
    );
    const result = batch.querySelector<HTMLElement>(
      "[data-import-batch-result]",
    );
    if (result) {
      result.hidden = acceptedCount === 0;
      result.classList.toggle("has-warning", hasWarnings);
      result.textContent = allAccepted
        ? hasWarnings
          ? `全部 ${acceptedCount} 个文件的 PO 已保存，但生产流程或图片仍有待处理事项，请查看下方提示。`
          : `全部 ${acceptedCount} 个文件已导入成功。PO 已保存，可前往 PO 管理查看，无需重复上传。`
        : `已成功导入 ${acceptedCount} / ${entries.length} 个文件。其余文件请继续核对或查看错误提示。`;
    }
    const title = batch.querySelector<HTMLElement>("[data-import-batch-title]");
    if (title)
      title.textContent = allAccepted
        ? hasWarnings
          ? "PO 已导入，仍有待处理事项"
          : "导入成功"
        : "核对源文件内容";
    const note = batch.querySelector<HTMLElement>("[data-import-footer-note]");
    if (note)
      note.textContent = allAccepted
        ? "导入记录和原始文件已保留。后续修改请到 PO 管理中操作。"
        : "核对 PO 内容和批号后再导入；中文款式和中文颜色均非必填。";
    const finish = batch.querySelector<HTMLButtonElement>(
      "[data-action=finish-import]",
    );
    if (finish) finish.hidden = !allAccepted;
    const view = batch.querySelector<HTMLButtonElement>(
      "[data-action=view-imported-pos]",
    );
    if (view)
      view.hidden =
        acceptedCount === 0 ||
        acceptingBatch ||
        entries.some((entry) => entry.accepting);
    const refresh = batch.querySelector<HTMLButtonElement>(
      "[data-action=refresh-batch-numbers]",
    );
    if (refresh) refresh.hidden = allAccepted;
    const processingCount = entries.filter(({ sourceFile }) =>
      sourceFile
        ? ["uploaded", "queued", "processing"].includes(sourceFile.state)
        : false,
    ).length;
    const summary = batch.querySelector<HTMLElement>(
      "[data-import-batch-summary]",
    );
    if (summary)
      summary.textContent = `共 ${entries.length} 个文件 · ${processingCount} 个解析中 · ${readyCount} 个可导入 · ${acceptedCount} 个已导入`;
    const files = batch.querySelector<HTMLElement>("[data-import-batch-files]");
    if (files)
      files.innerHTML = entries
        .map((entry, index) => importBatchCard(entry, index))
        .join("");
    const message = batch.querySelector<HTMLElement>(
      "[data-batch-number-message]",
    );
    if (message) message.hidden = allAccepted;
    const duplicate = duplicateImportBatchNumber(reviewDrafts());
    if (message)
      message.textContent =
        batchNumberError ||
        (duplicate
          ? `批号 ${duplicate} 重复，请修改后导入。`
          : batchNumbersReady
            ? "新 PO 默认递增编号，可直接修改 K 批号；清空后恢复自动编号。已有 PO 保留原批号。提交时会再次检查是否被占用。"
            : "正在获取自动批号...");
    const acceptAll = batch.querySelector<HTMLButtonElement>(
      "[data-action=accept-ready]",
    );
    if (acceptAll) {
      acceptAll.hidden = allAccepted;
      acceptAll.disabled =
        readyCount === 0 ||
        acceptingBatch ||
        entries.some((entry) => entry.accepting);
      acceptAll.textContent = readyCount
        ? `导入全部可导入 PO（${readyCount}）`
        : processingCount
          ? "等待解析完成"
          : "暂无可直接导入的 PO";
    }
    batch
      .querySelectorAll<HTMLButtonElement>("[data-action=accept-batch-file]")
      .forEach((button) => {
        button.disabled =
          !batchNumbersReady ||
          Boolean(duplicate) ||
          acceptingBatch ||
          entries.some((entry) => entry.accepting);
        button.addEventListener("click", () => {
          const index = Number(button.dataset.index);
          void acceptEntry(index, true);
        });
      });
    if (acceptingBatch || entries.some((entry) => entry.accepting)) {
      batch
        .querySelectorAll<HTMLInputElement>("[data-import-field]")
        .forEach((input) => {
          input.disabled = true;
        });
    }
  };

  batch
    .querySelector<HTMLButtonElement>("[data-action=finish-import]")
    ?.addEventListener("click", () => {
      closeModal();
      void renderRoute();
    });
  batch
    .querySelector<HTMLButtonElement>("[data-action=view-imported-pos]")
    ?.addEventListener("click", () => {
      closeModal();
      if (window.location.hash === "#purchase-orders") void renderRoute();
      else window.location.hash = "#purchase-orders";
    });

  const refreshBatchNumbers = async () => {
    const revision = ++previewRevision;
    batchNumbersReady = false;
    batchNumberError = "";
    render();
    try {
      const drafts = reviewDrafts();
      if (drafts.length) {
        const context = await api.importBatchNumberContext(
          drafts.map((d) => ({
            customerCode: d.customerCode,
            poNumber: d.poNumber,
          })),
        );
        if (revision !== previewRevision) return;
        assignImportBatchNumbers(drafts, context);
      }
      batchNumbersReady = true;
    } catch (error) {
      if (revision !== previewRevision) return;
      batchNumberError = `${errorMessage(error)} 请点击“刷新自动批号”重试。`;
    }
    render();
  };
  batch
    .querySelector<HTMLButtonElement>("[data-action=refresh-batch-numbers]")
    ?.addEventListener("click", () => void refreshBatchNumbers());

  batch.addEventListener("input", (event) => {
    const input = (event.target as HTMLElement).closest<HTMLInputElement>(
      "[data-import-field]",
    );
    if (!input) return;
    const entry = entries[Number(input.dataset.importEntry)];
    const draft = entry
      ? workingDrafts(entry)[Number(input.dataset.importDraft)]
      : undefined;
    const field = input.dataset.importField as keyof ParsedImportDraft;
    if (!draft || !field || entry?.sourceFile?.state !== "review") return;
    const value = input.value.trim();
    (draft as unknown as Record<string, unknown>)[field] =
      field === "orderedQuantity" || field === "unitPrice"
        ? value
          ? Number(value)
          : undefined
        : value || undefined;
    if (field === "batchNumber") {
      draft.batchNumberManual = Boolean(value);
      if (value) draft.batchNumber = value.toUpperCase();
    }
    if (
      field === "batchNumber" ||
      field === "customerCode" ||
      field === "poNumber"
    ) {
      previewRevision += 1;
      batchNumbersReady = false;
    }
  });

  batch.addEventListener("change", (event) => {
    const input = (event.target as HTMLElement).closest<HTMLInputElement>(
      "[data-import-field]",
    );
    if (!input) return;
    const entry = entries[Number(input.dataset.importEntry)];
    const draft = entry
      ? workingDrafts(entry)[Number(input.dataset.importDraft)]
      : undefined;
    const field = input.dataset.importField as keyof ParsedImportDraft;
    if (!draft || !field || entry?.sourceFile?.state !== "review") return;
    if (field === "batchNumber") {
      if (draft.existingBatchNumber) return;
      draft.batchNumber = input.value.trim().toUpperCase();
      if (!draft.batchNumber) delete draft.batchNumber;
      draft.batchNumberManual = Boolean(draft.batchNumber);
      void refreshBatchNumbers();
      return;
    }
    if (field === "customerCode" || field === "poNumber") {
      delete draft.batchNumberManual;
      delete draft.existingBatchNumber;
    }
    if (field === "orderedQuantity" || field === "unitPrice") {
      const value = input.value.trim();
      (draft as unknown as Record<string, unknown>)[field] = value
        ? Number(value)
        : undefined;
    } else {
      (draft as unknown as Record<string, unknown>)[field] =
        input.value.trim() || undefined;
    }
    if (field === "customerCode" || field === "poNumber")
      void refreshBatchNumbers();
    else render();
  });

  const acceptEntry = async (index: number, notify = false) => {
    const entry = entries[index];
    if (
      !batchNumbersReady ||
      duplicateImportBatchNumber(reviewDrafts()) ||
      entry?.accepting ||
      !entry?.sourceFile ||
      !canDirectImport(entry.sourceFile, workingDrafts(entry))
    )
      return false;
    entry.accepting = true;
    delete entry.error;
    render();
    try {
      const accepted = await api.acceptImport(entry.sourceFile.id, {
        drafts: workingDrafts(entry).map(directImportDraft),
        reason: "核对 PO 资料及 K 批号后确认导入",
      });
      entry.sourceFile = accepted.sourceFile;
      entry.postImportWarnings = [
        ...accepted.activationFailures,
        ...(accepted.styleImageFailures ?? []),
      ].map((failure) => failure.message);
      if (notify) {
        toast(
          entry.postImportWarnings.length
            ? `已导入 ${accepted.purchaseOrderIds.length} 张 PO；生产流程或图片仍有待处理事项，请查看提示。`
            : `已导入 ${accepted.purchaseOrderIds.length} 张 PO，并已激活生产流程。`,
          entry.postImportWarnings.length ? "error" : "success",
        );
      }
      return true;
    } catch (error) {
      entry.error = errorMessage(error);
      if (notify) toast(entry.error, "error");
      return false;
    } finally {
      entry.accepting = false;
      await refreshBatchNumbers();
      if (notify && state.route === "imports") void renderImports();
    }
  };

  batch
    .querySelector<HTMLButtonElement>("[data-action=accept-ready]")
    ?.addEventListener("click", async () => {
      if (
        !batchNumbersReady ||
        acceptingBatch ||
        entries.some((entry) => entry.accepting)
      )
        return;
      acceptingBatch = true;
      // Keep every reviewed number fixed while a multi-file import is submitted.
      for (const draft of reviewDrafts())
        if (!draft.existingBatchNumber) draft.batchNumberManual = true;
      const indexes = entries.flatMap((entry, index) =>
        entry.sourceFile &&
        canDirectImport(entry.sourceFile, workingDrafts(entry))
          ? [index]
          : [],
      );
      let accepted = 0;
      for (const index of indexes) {
        if (await acceptEntry(index)) accepted += 1;
      }
      acceptingBatch = false;
      render();
      toast(
        entries.some((entry) => entry.postImportWarnings?.length)
          ? `已导入 ${accepted} 个文件，生产流程或图片仍有待处理事项，请查看提示。`
          : accepted === indexes.length
            ? `已完成 ${accepted} 个文件的批量导入。`
            : `已导入 ${accepted} 个文件，${indexes.length - accepted} 个失败。`,
        accepted === indexes.length &&
          !entries.some((entry) => entry.postImportWarnings?.length)
          ? "success"
          : "error",
      );
      if (state.route === "imports") await renderImports();
    });

  const poll = async () => {
    if (!root.querySelector("[data-import-batch]")) return;
    const pending = entries.filter(
      ({ sourceFile, accepting }) =>
        sourceFile &&
        !accepting &&
        ["uploaded", "queued", "processing"].includes(sourceFile.state),
    );
    await Promise.all(
      pending.map(async (entry) => {
        if (!entry.sourceFile) return;
        try {
          const previousState = entry.sourceFile.state;
          entry.sourceFile = await api.import(entry.sourceFile.id);
          if (previousState !== "review" && entry.sourceFile.state === "review")
            delete entry.drafts;
          delete entry.error;
        } catch (error) {
          entry.error = errorMessage(error);
        }
      }),
    );
    await refreshBatchNumbers();
    if (
      entries.some(({ sourceFile }) =>
        sourceFile
          ? ["uploaded", "queued", "processing"].includes(sourceFile.state)
          : false,
      )
    )
      window.setTimeout(() => void poll(), 1_200);
  };

  render();
  void poll();
}

async function showImportPreview(id: string): Promise<void> {
  modal(
    '<aside class="drawer"><div class="drawer-loading"><span></span>正在读取解析结果...</div></aside>',
  );
  try {
    const sourceFile = await api.import(id);
    showImportBatch([{ fileName: sourceFile.originalName, sourceFile }]);
  } catch (error) {
    closeModal();
    toast(errorMessage(error), "error");
  }
}

function draftIssues(
  issues: readonly ImportReviewIssue[],
  draftKey: string,
): readonly ImportReviewIssue[] {
  return issues.filter(
    (issue) => !issue.draftKey || issue.draftKey === draftKey,
  );
}

function reviewDraftCard(
  draft: ParsedImportDraft,
  issues: readonly ImportReviewIssue[],
  index: number,
): string {
  const draftKey = draft.draftKey ?? `manual-${index + 1}`;
  const currentIssues = draftIssues(issues, draftKey);
  const partialDate = safeValue(draft.extraData?.exFactoryDatePartial);
  return `<details class="review-draft" data-review-draft data-index="${index}" data-partial-date="${partialDate}" ${index === 0 ? "open" : ""}>
    <summary><span>${String(index + 1).padStart(2, "0")}</span><div><b>${safeValue(draft.poNumber ?? "待填写 PO 号")}</b><small>${safeValue(draft.customerStyle ?? draftKey)} · ${currentIssues.length} 项待确认</small></div><i>${currentIssues.some((issue) => issue.severity === "error") ? "缺必填项" : "可核对"}</i></summary>
    <input type="hidden" name="draftKey" value="${safeValue(draftKey)}" />
    <input type="hidden" name="customerCode" value="${safeValue(draft.customerCode)}" />
    ${currentIssues.length ? `<div class="review-issues">${currentIssues.map((issue) => `<p><b>${issue.severity === "error" ? "必填" : "确认"}</b>${escapeHtml(issue.message)}</p>`).join("")}</div>` : ""}
    <div class="review-grid">
      <label><span>PO 号 *</span><input name="poNumber" value="${safeValue(draft.poNumber)}" required maxlength="100" /></label>
      <label><span>客款号 *</span><input name="customerStyle" value="${safeValue(draft.customerStyle)}" required maxlength="120" /></label>
      <label class="span-2"><span>英文/原始款式</span><input name="descriptionOriginal" value="${safeValue(draft.descriptionOriginal)}" maxlength="2000" /></label>
      <label class="span-2"><span>中文款式描述（可选）</span><input name="descriptionZh" value="${safeValue(draft.descriptionZh)}" maxlength="2000" placeholder="留空时沿用原始款式" /></label>
      <label><span>原始颜色</span><input name="colorOriginal" value="${safeValue(draft.colorOriginal)}" maxlength="120" /></label>
      <label><span>中文颜色（可选）</span><input name="colorZh" value="${safeValue(draft.colorZh)}" maxlength="120" placeholder="留空时沿用原始颜色" /></label>
      <label><span>订单数量 *</span><input name="orderedQuantity" type="number" min="1" step="1" value="${safeValue(draft.orderedQuantity)}" required /></label>
      <label><span>目的国家 *</span><input name="destinationCountry" minlength="2" maxlength="2" value="${safeValue(draft.destinationCountry)}" required /></label>
      <label><span>订单日期（可后补）</span><input name="orderDate" type="date" value="${safeValue(draft.orderDate)}" /></label>
      <label class="important-field"><span>出厂日期（可后补）${partialDate ? `（原文 ${partialDate}）` : ""}</span><input name="exFactoryDate" type="date" value="${safeValue(draft.exFactoryDate)}" /></label>
      <label><span>原始出货方式</span><input name="freightMethodOriginal" value="${safeValue(draft.freightMethodOriginal)}" maxlength="120" /></label>
      <label><span>中文出货方式</span><input name="freightMethodZh" value="${safeValue(draft.freightMethodZh)}" maxlength="120" /></label>
      <label><span>币种</span><input name="currency" value="${safeValue(draft.currency)}" maxlength="3" /></label>
      <label><span>单价</span><input name="unitPrice" type="number" min="0" step="0.0001" value="${safeValue(draft.unitPrice)}" /></label>
      <label class="span-2"><span>出货地址</span><input name="destinationAddress" value="${safeValue(draft.destinationAddress)}" maxlength="2000" /></label>
    </div>
  </details>`;
}

function bindImportButtons(): void {
  document
    .querySelectorAll<HTMLElement>("[data-action=review-import]")
    .forEach((button) => {
      button.addEventListener(
        "click",
        () => void showImportPreview(button.dataset.id ?? ""),
      );
    });
}

async function showImportReview(id: string): Promise<void> {
  const loading = modal(
    '<aside class="drawer"><div class="drawer-loading"><span></span>正在读取解析结果...</div></aside>',
  );
  try {
    const sourceFile = await api.import(id);
    const drafts = Array.isArray(sourceFile.metadata.drafts)
      ? sourceFile.metadata.drafts
      : [];
    const issues = Array.isArray(sourceFile.metadata.issues)
      ? sourceFile.metadata.issues
      : [];
    if (sourceFile.state !== "review" || drafts.length === 0) {
      closeModal();
      toast("该文件暂无可提交的复核草稿。", "error");
      return;
    }
    const parserLabel = `${sourceFile.parserKey ?? "manual"} · V${sourceFile.parserVersion ?? "--"}`;
    loading.innerHTML = `<div class="overlay"><button class="overlay-backdrop" data-action="close-overlay" aria-label="关闭"></button><form class="import-review-modal" id="import-review-form">
      <header><div><p>IMPORT REVIEW · PO 导入核对</p><h2>${escapeHtml(sourceFile.originalName)}</h2><span>${escapeHtml(parserLabel)} · 共 ${drafts.length} 张 PO</span></div><button class="modal-close" type="button" data-action="close-overlay">×</button></header>
      ${drafts.length > 1 ? `<div class="review-bulk"><b>批量补充</b><label><span>订单日期</span><input type="date" name="bulkOrderDate" /></label><button type="button" data-action="apply-order-date">应用到全部</button><label><span>出厂年份</span><input type="number" name="bulkYear" min="2000" max="2100" placeholder="2026" /></label><button type="button" data-action="apply-date-year">按原文日期补全年份</button></div>` : ""}
      <div class="review-drafts">${drafts.map((draft, index) => reviewDraftCard(draft, issues, index)).join("")}</div>
      <footer><input name="reason" type="hidden" value="人工修正后导入原始 PO" /><span></span><div><small>仅在源文件缺少必要字段时人工修正；中文款式与中文颜色不必填写。</small><button class="button button-primary" type="submit">保存修正并导入</button></div></footer>
    </form></div>`;
    loading
      .querySelectorAll("[data-action=close-overlay]")
      .forEach((element) => {
        element.addEventListener("click", closeModal);
      });
    const form = loading.querySelector<HTMLFormElement>("#import-review-form");
    form
      ?.querySelector("[data-action=apply-order-date]")
      ?.addEventListener("click", () => {
        const value = form.querySelector<HTMLInputElement>(
          "[name=bulkOrderDate]",
        )?.value;
        if (!value) return;
        form
          .querySelectorAll<HTMLInputElement>("[name=orderDate]")
          .forEach((input) => {
            input.value = value;
          });
      });
    form
      ?.querySelector("[data-action=apply-date-year]")
      ?.addEventListener("click", () => {
        const year =
          form.querySelector<HTMLInputElement>("[name=bulkYear]")?.value;
        if (!year) return;
        form
          .querySelectorAll<HTMLElement>("[data-review-draft]")
          .forEach((card) => {
            const [day, month] = (card.dataset.partialDate ?? "").split("/");
            const input = card.querySelector<HTMLInputElement>(
              "[name=exFactoryDate]",
            );
            if (input && day && month)
              input.value = `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
          });
      });
    form?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const cards = [
        ...form.querySelectorAll<HTMLElement>("[data-review-draft]"),
      ];
      const text = (card: HTMLElement, name: string) =>
        card.querySelector<HTMLInputElement>(`[name=${name}]`)?.value.trim() ??
        "";
      const optional = (card: HTMLElement, name: string) =>
        text(card, name) || null;
      const reviewedDrafts = cards.map((card, index) => {
        const unitPrice = text(card, "unitPrice");
        return {
          draftKey: text(card, "draftKey"),
          customerCode: text(card, "customerCode"),
          poNumber: text(card, "poNumber"),
          customerStyle: text(card, "customerStyle"),
          descriptionOriginal: optional(card, "descriptionOriginal"),
          descriptionZh:
            text(card, "descriptionZh") ||
            text(card, "descriptionOriginal") ||
            text(card, "customerStyle") ||
            null,
          colorOriginal: optional(card, "colorOriginal"),
          colorZh: text(card, "colorZh") || text(card, "colorOriginal") || null,
          destinationCountry: text(card, "destinationCountry").toUpperCase(),
          destinationAddress: optional(card, "destinationAddress"),
          freightMethodOriginal: optional(card, "freightMethodOriginal"),
          freightMethodZh: optional(card, "freightMethodZh"),
          currency: text(card, "currency").toUpperCase() || null,
          unitPrice: unitPrice ? Number(unitPrice) : null,
          orderedQuantity: Number(text(card, "orderedQuantity")),
          orderDate: optional(card, "orderDate"),
          exFactoryDate: optional(card, "exFactoryDate"),
          extraData: drafts[index]?.extraData ?? {},
        };
      });
      const button = form.querySelector<HTMLButtonElement>(
        "button[type=submit]",
      );
      if (button) {
        button.disabled = true;
        button.textContent = "正在提交...";
      }
      try {
        const accepted = await api.acceptImport(sourceFile.id, {
          drafts: reviewedDrafts,
          reason:
            form.querySelector<HTMLInputElement>("[name=reason]")?.value ??
            "人工修正后导入原始 PO",
        });
        closeModal();
        toast(
          accepted.activationFailures.length
            ? `已入库 ${accepted.purchaseOrderIds.length} 张 PO；${accepted.activationFailures.length} 张生产流程需重试。`
            : `已入库 ${accepted.purchaseOrderIds.length} 张 PO，并已自动激活生产流程。`,
          accepted.activationFailures.length ? "error" : "success",
        );
        await renderImports();
      } catch (error) {
        toast(errorMessage(error), "error");
        if (button) {
          button.disabled = false;
          button.textContent = "保存修正并导入";
        }
      }
    });
  } catch (error) {
    closeModal();
    toast(errorMessage(error), "error");
  }
}

// 保留旧复核表单作为异常诊断备用入口；常规导入统一使用可编辑表格。
void showImportReview;

async function renderImports(): Promise<void> {
  renderLoading("导入记录");
  const response = await api.imports(buildQuery({ limit: 50 }));
  workspace().innerHTML = `
    ${pageHeading("04", "SOURCE FILES · 原始 PO", "PO 导入", "上传 PDF 或 XLSX 后自动识别客户；完全相同文件不能重复导入。")}
    <section class="import-workspace">
      <form class="upload-panel" data-import-upload-form>${importUploadFields()}</form>
      <aside class="import-rules"><p class="section-code">IMPORT RULES</p><h3>系统会自动处理</h3><ol><li><span>01</span>计算 SHA-256，拒绝完全相同文件</li><li><span>02</span>读取内容，自动识别客户和解析器</li><li><span>03</span>识别失败时转入人工核对</li><li><span>04</span>保留原始文件与每次操作日志</li></ol></aside>
    </section>
    <section class="import-history"><header><div><p class="section-code">HISTORY</p><h2>导入记录</h2></div></header>${filterForm("imports")}<div id="import-results">${importRows(response.items)}</div></section>`;
  bindImportButtons();
  const uploadForm = workspace().querySelector<HTMLFormElement>(
    "[data-import-upload-form]",
  );
  if (uploadForm) bindImportUploadForm(uploadForm);
  bindFilterForm(async (form) => {
    const data = new FormData(form);
    try {
      const filtered = await api.imports(
        buildQuery({
          customerId: String(data.get("customerId") ?? ""),
          state: String(data.get("state") ?? ""),
          limit: 50,
        }),
      );
      const result = document.querySelector<HTMLElement>("#import-results");
      if (result) result.innerHTML = importRows(filtered.items);
      bindImportButtons();
    } catch (error) {
      toast(errorMessage(error), "error");
    }
  });
}

function selectedDocumentPurchaseOrders(): PurchaseOrder[] {
  return state.purchaseOrders.filter(({ id }) =>
    state.selectedDocumentPurchaseOrderIds.has(id),
  );
}

function currentDocumentSelectionPage() {
  return documentSelectionPage(
    state.purchaseOrders,
    state.documentSelectionPage,
  );
}

function documentSelectionList(items: readonly PurchaseOrder[]): string {
  if (items.length === 0) {
    return '<div class="document-selection-empty">应用筛选后，可在这里勾选需要生成文件的 PO。</div>';
  }
  const page = documentSelectionPage(items, state.documentSelectionPage);
  state.documentSelectionPage = page.page;
  const pageIds = page.items.map(({ id }) => id);
  const selectedOnPage = pageIds.filter((id) =>
    state.selectedDocumentPurchaseOrderIds.has(id),
  ).length;
  return `<div class="document-selection-head"><div class="document-selection-actions"><button class="button button-secondary" type="button" data-action="select-current-document-page">选择本页 ${page.items.length} 张</button><button class="button button-secondary" type="button" data-action="select-all-document-results">选择全部筛选结果 ${page.total} 张</button><button class="button button-quiet" type="button" data-action="clear-document-selection">清空选择</button></div><small>当前显示 ${page.from}–${page.to} / ${page.total}，本页已选 ${selectedOnPage} 张</small></div><div class="document-selection-list">${page.items
    .map(
      (po) =>
        `<label><input type="checkbox" data-document-po-id="${po.id}" ${state.selectedDocumentPurchaseOrderIds.has(po.id) ? "checked" : ""} />${poImagePlaceholder("small")}<i>${escapeHtml(po.customerCode)}</i><span><b>${escapeHtml(po.poNumber)}</b><small>${escapeHtml(po.batchNumber)} · ${escapeHtml(po.customerStyle)} · ${formatQuantity(po.orderedQuantity)} 件</small></span><time>${formatDate(po.exFactoryDate)}</time></label>`,
    )
    .join(
      "",
    )}</div><div class="document-selection-pagination"><button class="button button-quiet" type="button" data-action="previous-document-page" ${page.page === 1 ? "disabled" : ""}>上一页</button><span>第 ${page.page} / ${page.pageCount} 页</span><button class="button button-quiet" type="button" data-action="next-document-page" ${page.page === page.pageCount ? "disabled" : ""}>下一页</button></div>`;
}

function updateDocumentSelectionSummary(): void {
  const selected = selectedDocumentPurchaseOrders();
  const quantity = selected.reduce((sum, po) => sum + po.orderedQuantity, 0);
  const summary = document.querySelector<HTMLElement>("#selection-summary");
  if (summary) {
    summary.innerHTML = `<b>已勾选 ${selected.length} / ${state.purchaseOrders.length} 张筛选结果</b><span>合计 ${formatQuantity(quantity)} 件，涉及 ${new Set(selected.map((po) => po.customerId)).size} 个客户。</span>`;
  }
}

function renderDocumentSelectionResults(): void {
  const selection = document.querySelector<HTMLElement>("#document-selection");
  if (selection) {
    selection.innerHTML = documentSelectionList(state.purchaseOrders);
  }
  bindDocumentSelection();
  updateDocumentSelectionSummary();
}

function bindDocumentSelection(): void {
  document
    .querySelector<HTMLElement>("[data-action=select-current-document-page]")
    ?.addEventListener("click", () => {
      const page = currentDocumentSelectionPage();
      state.selectedDocumentPurchaseOrderIds = updateDocumentSelection(
        state.selectedDocumentPurchaseOrderIds,
        page.items.map(({ id }) => id),
        true,
      );
      renderDocumentSelectionResults();
    });
  document
    .querySelector<HTMLElement>("[data-action=select-all-document-results]")
    ?.addEventListener("click", () => {
      state.selectedDocumentPurchaseOrderIds = selectAllDocumentResults(
        state.purchaseOrders.map(({ id }) => id),
      );
      renderDocumentSelectionResults();
    });
  document
    .querySelector<HTMLElement>("[data-action=clear-document-selection]")
    ?.addEventListener("click", () => {
      state.selectedDocumentPurchaseOrderIds = new Set();
      renderDocumentSelectionResults();
    });
  document
    .querySelector<HTMLElement>("[data-action=previous-document-page]")
    ?.addEventListener("click", () => {
      state.documentSelectionPage -= 1;
      renderDocumentSelectionResults();
    });
  document
    .querySelector<HTMLElement>("[data-action=next-document-page]")
    ?.addEventListener("click", () => {
      state.documentSelectionPage += 1;
      renderDocumentSelectionResults();
    });
  document
    .querySelectorAll<HTMLInputElement>("[data-document-po-id]")
    .forEach((input) => {
      input.addEventListener("change", () => {
        const id = input.dataset.documentPoId;
        if (!id) return;
        state.selectedDocumentPurchaseOrderIds = updateDocumentSelection(
          state.selectedDocumentPurchaseOrderIds,
          [id],
          input.checked,
        );
        updateDocumentSelectionSummary();
        const page = currentDocumentSelectionPage();
        const selectedOnPage = page.items.filter(({ id: pageId }) =>
          state.selectedDocumentPurchaseOrderIds.has(pageId),
        ).length;
        const scope = document.querySelector<HTMLElement>(
          ".document-selection-head small",
        );
        if (scope) {
          scope.textContent = `当前显示 ${page.from}–${page.to} / ${page.total}，本页已选 ${selectedOnPage} 张`;
        }
      });
    });
}

async function renderDocuments(): Promise<void> {
  renderLoading("文件中心");
  const generationResponse = await api.documents();
  state.purchaseOrders = [];
  state.documentFilters = {};
  state.documentSelectionPage = 1;
  state.selectedDocumentPurchaseOrderIds = new Set();
  workspace().innerHTML = `
    ${pageHeading("05", "DOCUMENT STUDIO · 文件生成", "文件中心", "先筛选 PO，再选择需要生成的文件；不可用功能会明确标注。")}
    <section class="document-layout">
      <form class="document-filter" id="document-filter"><p class="section-code">STEP 01 · SELECT PO</p><h2>筛选并勾选 PO</h2><div class="form-grid"><label><span>客户</span><select name="customerId">${customerOptions()}</select></label><label><span>PO 状态</span><select name="state"><option value="">全部状态</option><option value="active">生产中</option><option value="completed">已完成</option><option value="cancelled">已取消</option></select></label><label><span>日期类型</span><select name="dateType"><option value="exFactoryDate">出货日期</option><option value="orderDate">订单日期</option></select></label><label><span>日期从</span><input type="date" name="from" /></label><label><span>日期到</span><input type="date" name="to" /></label><label><span>关键词</span><input name="keyword" placeholder="PO / 批号 / 款号" /></label></div><button class="button button-primary" type="submit">查找 PO</button><div id="selection-summary" class="selection-summary"><b>尚未筛选</b><span>将根据当前条件列出可用于生成文件的 PO。</span></div><div id="document-selection">${documentSelectionList([])}</div></form>
      <div class="document-types"><p class="section-code">STEP 02 · DOCUMENT</p><h2>选择文件类型</h2>
        <button data-action="generate-document" data-template="internal-progress-v1"><span>01</span><div><b>内部生产进度</b><small>完整进度 + 所有小状态 + 状态明细 XLSX</small></div><i class="available">可生成</i></button>
        <button data-action="generate-document" data-template="customer-progress-v1"><span>02</span><div><b>客户进度表</b><small>单客户导出，含 Current Progress 与 Comments</small></div><i class="available">可生成</i></button>
        <button data-action="generate-document" data-template="commercial-invoice-v1"><span>03</span><div><b>商业发票</b><small>主体、贸易条款与 PO 价格预检后生成</small></div><i class="available">XLSX</i></button>
        <button data-action="generate-document" data-template="packing-list-v1"><span>04</span><div><b>装箱单</b><small>按 PO 填写箱数、重量和装箱明细</small></div><i class="available">XLSX</i></button>
        <button data-action="generate-document" data-template="customs-invoice-v1"><span>05</span><div><b>清关发票</b><small>清关品名与申报价格独立于商业发票</small></div><i class="available">XLSX</i></button>
        <button data-action="generate-document" data-template="yarn-calculation-v1"><span>06</span><div><b>毛料计算表</b><small>汇总用量并保留到每张 PO 的追溯</small></div><i class="available">XLSX</i></button>
        <button data-action="generate-document" data-template="source-archive-v1"><span>07</span><div><b>原始 PO 打包</b><small>原文件去重 ZIP + manifest.xlsx 归档清单</small></div><i class="available">ZIP</i></button>
      </div>
    </section>
    <section class="generation-history"><header><div><p class="section-code">GENERATED FILES</p><h2>生成记录</h2></div><button class="button button-secondary" data-action="refresh-generations">刷新状态</button></header><form class="comments-import" id="comments-import-form"><div><b>回导客户 Comments</b><span>上传填写过 New Comments 的客户进度 XLSX，历史内容只追加、不覆盖。</span></div><label><input type="file" name="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" required /><span>选择 XLSX</span></label><button class="button button-secondary" type="submit">导入 Comments</button></form><div id="generation-results">${generationRows(generationResponse.items)}</div></section>`;
  document
    .querySelector<HTMLFormElement>("#document-filter")
    ?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const data = new FormData(event.currentTarget as HTMLFormElement);
      const dateType = String(data.get("dateType"));
      try {
        const response = await api.purchaseOrders(
          buildQuery({
            customerId: String(data.get("customerId") ?? ""),
            state: String(data.get("state") ?? ""),
            [`${dateType}From`]: String(data.get("from") ?? ""),
            [`${dateType}To`]: String(data.get("to") ?? ""),
            keyword: String(data.get("keyword") ?? ""),
            limit: 100,
          }),
        );
        state.purchaseOrders = response.items;
        state.documentSelectionPage = 1;
        state.selectedDocumentPurchaseOrderIds = new Set();
        state.documentFilters = {
          customerId: String(data.get("customerId") ?? ""),
          state: String(data.get("state") ?? ""),
          dateType,
          from: String(data.get("from") ?? ""),
          to: String(data.get("to") ?? ""),
          keyword: String(data.get("keyword") ?? ""),
        };
        renderDocumentSelectionResults();
      } catch (error) {
        toast(errorMessage(error), "error");
      }
    });
  document
    .querySelectorAll<HTMLElement>("[data-action=generate-document]")
    .forEach((button) => {
      button.addEventListener("click", () => {
        const template = button.dataset.template;
        if (isDocumentTemplateKey(template))
          void prepareSelectedDocument(template);
      });
    });
  document
    .querySelector("[data-action=refresh-generations]")
    ?.addEventListener("click", () => void refreshGenerationHistory());
  document
    .querySelector<HTMLFormElement>("#comments-import-form")
    ?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.currentTarget as HTMLFormElement;
      const file = new FormData(form).get("file");
      if (!(file instanceof File) || file.size === 0) {
        toast("请选择填写过 Comments 的 XLSX。", "error");
        return;
      }
      const button = form.querySelector<HTMLButtonElement>("button");
      if (button) {
        button.disabled = true;
        button.textContent = "正在导入...";
      }
      try {
        const result = await api.importComments(file);
        if (button) button.textContent = "后台处理中...";
        const importedCount =
          result.state === "completed"
            ? (result.importedCount ?? 0)
            : await waitForCommentImport(result.id);
        toast(
          result.duplicate
            ? "该文件已经处理过，本次未重复写入。"
            : `已为 ${importedCount} 张 PO 追加 Comments。`,
        );
        form.reset();
      } catch (error) {
        toast(errorMessage(error), "error");
      } finally {
        if (button) {
          button.disabled = false;
          button.textContent = "导入 Comments";
        }
      }
    });
  bindGenerationDownloads();
}

function generationRows(items: readonly GenerationBatch[]): string {
  if (items.length === 0) {
    return '<div class="empty-state"><b>暂无生成记录</b><span>先筛选 PO，再选择文件类型。</span></div>';
  }
  const labels: Record<GenerationBatch["state"], string> = {
    validating: "校验中",
    queued: "排队中",
    processing: "生成中",
    completed: "已完成",
    failed: "失败",
    cancelled: "已取消",
  };
  return `<div class="generation-list">${items
    .map(
      (batch) =>
        `<article><div><b>${escapeHtml(batch.templateTitle)}</b><small>${batch.validationResult.purchaseOrderCount ?? 0} 张 PO · ${batch.customerScope.length} 个客户 · ${formatDateTime(batch.createdAt)}</small></div><i class="status generation-${batch.state}">${labels[batch.state]}</i>${batch.failureMessage ? `<span title="${escapeHtml(batch.failureMessage)}">${escapeHtml(batch.failureMessage)}</span>` : "<span></span>"}${batch.state === "completed" && batch.fileId ? `<button data-action="download-generation" data-batch-id="${batch.id}" data-file-id="${batch.fileId}">下载 ${batch.filename?.endsWith(".zip") ? "ZIP" : "XLSX"} ↓</button>` : "<button disabled>等待文件</button>"}</article>`,
    )
    .join("")}</div>`;
}

function downloadGeneration(batchId: string, fileId: string): void {
  const link = document.createElement("a");
  link.href = `/api/v1/documents/${batchId}/files/${fileId}/download`;
  link.click();
}

function bindGenerationDownloads(): void {
  document
    .querySelectorAll<HTMLElement>("[data-action=download-generation]")
    .forEach((button) => {
      button.addEventListener("click", () =>
        downloadGeneration(
          button.dataset.batchId ?? "",
          button.dataset.fileId ?? "",
        ),
      );
    });
}

async function refreshGenerationHistory(): Promise<void> {
  try {
    const response = await api.documents();
    const target = document.querySelector<HTMLElement>("#generation-results");
    if (target) target.innerHTML = generationRows(response.items);
    bindGenerationDownloads();
  } catch (error) {
    toast(errorMessage(error), "error");
  }
}

async function waitForGeneration(batch: GenerationBatch): Promise<void> {
  let current = batch;
  for (let attempt = 0; attempt < 20; attempt += 1) {
    if (current.state === "completed" && current.fileId) {
      await refreshGenerationHistory();
      toast(
        `${current.filename?.endsWith(".zip") ? "ZIP" : "XLSX"} 已生成，开始下载。`,
      );
      downloadGeneration(current.id, current.fileId);
      return;
    }
    if (current.state === "failed") {
      await refreshGenerationHistory();
      toast(current.failureMessage ?? "文件生成失败。", "error");
      return;
    }
    await new Promise((resolve) => window.setTimeout(resolve, 750));
    current = await api.document(current.id);
  }
  await refreshGenerationHistory();
  toast("文件仍在后台生成，可稍后在生成记录中下载。");
}

function isDocumentTemplateKey(
  value: string | undefined,
): value is DocumentTemplateKey {
  return [
    "internal-progress-v1",
    "customer-progress-v1",
    "commercial-invoice-v1",
    "packing-list-v1",
    "customs-invoice-v1",
    "yarn-calculation-v1",
    "source-archive-v1",
  ].includes(value ?? "");
}

const businessDocumentTitles: Record<BusinessDocumentTemplateKey, string> = {
  "commercial-invoice-v1": "商业发票",
  "packing-list-v1": "装箱单",
  "customs-invoice-v1": "清关发票",
  "yarn-calculation-v1": "毛料计算表",
  "source-archive-v1": "原始 PO 打包",
};

async function queueSelectedDocument(
  template: DocumentTemplateKey,
): Promise<void> {
  const selected = selectedDocumentPurchaseOrders();
  try {
    const batch = await api.generateDocument(
      template,
      selected.map(({ id }) => id),
      state.documentFilters,
    );
    toast("已进入后台生成队列。");
    await refreshGenerationHistory();
    await waitForGeneration(batch);
  } catch (error) {
    toast(errorMessage(error), "error");
  }
}

function showPreflightProblems(
  template: BusinessDocumentTemplateKey,
  issues: readonly DocumentPreflightIssue[],
): void {
  const selectedById = new Map(
    selectedDocumentPurchaseOrders().map((purchaseOrder) => [
      purchaseOrder.id,
      purchaseOrder,
    ]),
  );
  modal(
    `<section class="compact-modal preflight-modal"><button class="modal-close" type="button" data-action="close-overlay">×</button><p class="section-code">PREFLIGHT · 生成前检查</p><h2>${businessDocumentTitles[template]}</h2><p>以下问题处理完成后才能生成，系统不会输出缺少关键资料的文件。</p><div class="preflight-issues">${issues
      .map((issue) => {
        const labels = issue.poIds
          .map((id) => selectedById.get(id))
          .filter((item): item is PurchaseOrder => Boolean(item))
          .map((po) => `${po.customerCode} · ${po.poNumber}`)
          .join("、");
        return `<article><b>${escapeHtml(issue.message)}</b>${labels ? `<span>${escapeHtml(labels)}</span>` : ""}</article>`;
      })
      .join(
        "",
      )}</div><button class="button button-secondary" type="button" data-action="close-overlay">返回文件中心</button></section>`,
  );
}

function nullableValue(form: FormData, key: string): string | null {
  const value = String(form.get(key) ?? "").trim();
  return value || null;
}

function profileDataFromForm(form: FormData): TradeProfileData {
  const nullable = (key: string) => nullableValue(form, key);
  return {
    address: String(form.get("address") ?? "").trim(),
    bankAccountName: nullable("bankAccountName"),
    bankAccountNumber: nullable("bankAccountNumber"),
    bankName: nullable("bankName"),
    contactEmail: nullable("contactEmail"),
    contactName: nullable("contactName"),
    contactPhone: nullable("contactPhone"),
    countryCode: String(form.get("countryCode") ?? "")
      .trim()
      .toUpperCase(),
    defaultCurrency: nullable("defaultCurrency")?.toUpperCase() ?? null,
    defaultIncoterm: nullable("defaultIncoterm"),
    defaultPaymentTerms: nullable("defaultPaymentTerms"),
    legalName: String(form.get("legalName") ?? "").trim(),
    registrationNumber: nullable("registrationNumber"),
    swiftCode: nullable("swiftCode"),
    taxNumber: nullable("taxNumber"),
  };
}

function profileOptions(
  profiles: readonly TradeProfile[],
  selected: string | null,
  emptyLabel: string,
): string {
  return [
    `<option value="">${emptyLabel}</option>`,
    ...profiles.map(
      (profile) =>
        `<option value="${profile.id}" ${profile.id === selected ? "selected" : ""}>${escapeHtml(profile.data.legalName)} · ${escapeHtml(profile.data.countryCode)}</option>`,
    ),
  ].join("");
}

function packingLinesText(data: PurchaseOrderDocumentData): string {
  return data.packingLines
    .map((line) => {
      const dimensions =
        line.lengthCm && line.widthCm && line.heightCm
          ? `${line.lengthCm}x${line.widthCm}x${line.heightCm}`
          : "";
      return [
        `${line.cartonFrom}-${line.cartonTo}`,
        line.size ?? "",
        line.quantity,
        line.netWeightKg ?? "",
        line.grossWeightKg ?? "",
        dimensions,
      ].join(" | ");
    })
    .join("\n");
}

function yarnLinesText(data: PurchaseOrderDocumentData): string {
  return data.yarnLines
    .map((line) =>
      [
        line.name,
        line.composition,
        line.color,
        line.count,
        line.consumptionPerUnit,
        line.wastagePercent,
        line.unit,
        line.supplier ?? "",
      ].join(" | "),
    )
    .join("\n");
}

function businessSpecificFields(
  template: BusinessDocumentTemplateKey,
  data: PurchaseOrderDocumentData,
): string {
  if (template === "commercial-invoice-v1") {
    return `<div class="business-form-grid"><label><span>单价 *</span><input name="unitPrice" inputmode="decimal" value="${escapeHtml(data.unitPrice ?? "")}" required /></label><label><span>HS Code *</span><input name="hsCode" value="${escapeHtml(data.hsCode ?? "")}" required /></label><label class="span-2"><span>发票英文品名</span><input name="invoiceDescription" value="${escapeHtml(data.invoiceDescription ?? "")}" /></label><label class="span-2"><span>成分</span><input name="materialComposition" value="${escapeHtml(data.materialComposition ?? "")}" /></label></div>`;
  }
  if (template === "packing-list-v1") {
    return `<div class="business-form-grid"><label><span>总箱数 *</span><input name="cartonCount" type="number" min="0" step="1" value="${data.cartonCount ?? ""}" required /></label><label><span>总体积 CBM</span><input name="volumeCbm" inputmode="decimal" value="${escapeHtml(data.volumeCbm ?? "")}" /></label><label><span>总净重 KG *</span><input name="netWeightKg" inputmode="decimal" value="${escapeHtml(data.netWeightKg ?? "")}" required /></label><label><span>总毛重 KG *</span><input name="grossWeightKg" inputmode="decimal" value="${escapeHtml(data.grossWeightKg ?? "")}" required /></label><label class="span-2"><span>装箱明细 * <small>箱号 | 尺码 | 数量 | 净重 | 毛重 | 长x宽x高</small></span><textarea name="packingLines" required placeholder="1-10 | Mixed | 251 | 110 | 125 | 60x40x30">${escapeHtml(packingLinesText(data))}</textarea></label><label class="span-2"><span>数量差异原因</span><textarea name="packingVarianceReason" placeholder="装箱数量不等于 PO 数量时必填">${escapeHtml(data.packingVarianceReason ?? "")}</textarea></label></div>`;
  }
  if (template === "customs-invoice-v1") {
    return `<div class="business-form-grid"><label><span>清关单价 *</span><input name="customsUnitPrice" inputmode="decimal" value="${escapeHtml(data.customsUnitPrice ?? "")}" required /></label><label><span>HS Code *</span><input name="hsCode" value="${escapeHtml(data.hsCode ?? "")}" required /></label><label class="span-2"><span>清关英文品名 *</span><input name="customsDescription" value="${escapeHtml(data.customsDescription ?? "")}" required /></label><label class="span-2"><span>清关备注</span><textarea name="customsNotes">${escapeHtml(data.customsNotes ?? "")}</textarea></label></div>`;
  }
  return `<div class="business-form-grid"><label class="span-2"><span>毛料明细 * <small>名称 | 成分 | 颜色 | 支数 | 单件用量 | 损耗% | 单位 | 供应商</small></span><textarea name="yarnLines" required placeholder="Cotton yarn | 100% Cotton | Navy | 2/30NM | 0.35 | 5 | kg | Supplier">${escapeHtml(yarnLinesText(data))}</textarea></label></div>`;
}

function parsePackingLines(
  value: string,
): PurchaseOrderDocumentData["packingLines"] {
  return value
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line, index) => {
      const [
        cartons = "",
        size = "",
        quantity = "",
        net = "",
        gross = "",
        dimensions = "",
      ] = line.split("|").map((part) => part.trim());
      const [cartonFrom, cartonTo] = cartons.split("-").map(Number);
      const [lengthCm, widthCm, heightCm] = dimensions
        .toLowerCase()
        .split("x")
        .map((part) => part.trim());
      if (
        !Number.isInteger(cartonFrom) ||
        !Number.isInteger(cartonTo) ||
        !Number.isInteger(Number(quantity))
      ) {
        throw new Error(`装箱明细第 ${index + 1} 行格式不正确。`);
      }
      return {
        cartonFrom: cartonFrom ?? 0,
        cartonTo: cartonTo ?? 0,
        grossWeightKg: gross || null,
        heightCm: heightCm || null,
        lengthCm: lengthCm || null,
        netWeightKg: net || null,
        quantity: Number(quantity),
        size: size || null,
        widthCm: widthCm || null,
      };
    });
}

function parseYarnLines(value: string): PurchaseOrderDocumentData["yarnLines"] {
  return value
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line, index) => {
      const [
        name = "",
        composition = "",
        color = "",
        count = "",
        consumption = "",
        wastage = "",
        rawUnit = "",
        supplier = "",
      ] = line.split("|").map((part) => part.trim());
      if (
        !name ||
        !composition ||
        !color ||
        !count ||
        !consumption ||
        !wastage ||
        !["kg", "g", "lb"].includes(rawUnit)
      ) {
        throw new Error(`毛料明细第 ${index + 1} 行格式不正确。`);
      }
      return {
        color,
        composition,
        consumptionPerUnit: consumption,
        count,
        name,
        supplier: supplier || null,
        unit: rawUnit as "kg" | "g" | "lb",
        wastagePercent: wastage,
      };
    });
}

function businessDataFromForm(
  template: BusinessDocumentTemplateKey,
  current: PurchaseOrderDocumentData,
  form: FormData,
): PurchaseOrderDocumentData {
  const next = { ...current };
  if (template === "commercial-invoice-v1") {
    next.unitPrice = nullableValue(form, "unitPrice");
    next.hsCode = nullableValue(form, "hsCode");
    next.invoiceDescription = nullableValue(form, "invoiceDescription");
    next.materialComposition = nullableValue(form, "materialComposition");
  } else if (template === "packing-list-v1") {
    const cartonCount = nullableValue(form, "cartonCount");
    next.cartonCount = cartonCount === null ? null : Number(cartonCount);
    next.volumeCbm = nullableValue(form, "volumeCbm");
    next.netWeightKg = nullableValue(form, "netWeightKg");
    next.grossWeightKg = nullableValue(form, "grossWeightKg");
    next.packingLines = parsePackingLines(
      String(form.get("packingLines") ?? ""),
    );
    next.packingVarianceReason = nullableValue(form, "packingVarianceReason");
  } else if (template === "customs-invoice-v1") {
    next.customsUnitPrice = nullableValue(form, "customsUnitPrice");
    next.hsCode = nullableValue(form, "hsCode");
    next.customsDescription = nullableValue(form, "customsDescription");
    next.customsNotes = nullableValue(form, "customsNotes");
  } else if (template === "yarn-calculation-v1") {
    next.yarnLines = parseYarnLines(String(form.get("yarnLines") ?? ""));
  }
  return next;
}

async function showBusinessDataModal(
  template: Exclude<BusinessDocumentTemplateKey, "source-archive-v1">,
  initialIssues: readonly DocumentPreflightIssue[],
): Promise<void> {
  const selected = selectedDocumentPurchaseOrders();
  const ids = selected.map(({ id }) => id);
  const customerId = selected[0]?.customerId;
  if (!customerId) return;
  const [selection, companyResponse, customerPartyResponse] = await Promise.all(
    [
      api.documentDataSelection(ids),
      api.tradeProfiles("?kind=company"),
      api.tradeProfiles(`?customerId=${encodeURIComponent(customerId)}`),
    ],
  );
  const records = new Map(
    selection.items.map((record) => [record.purchaseOrderId, record]),
  );
  let companies = companyResponse.items;
  const customerProfiles = customerPartyResponse.items.filter(
    ({ kind }) => kind === "customer",
  );
  const consigneeProfiles = customerPartyResponse.items.filter(
    ({ kind }) => kind === "consignee",
  );
  const notifyPartyProfiles = customerPartyResponse.items.filter(
    ({ kind }) => kind === "notify_party",
  );
  let activeId = selected[0]?.id ?? "";
  let issues = [...initialIssues];

  const render = (): void => {
    const activePo = selected.find(({ id }) => id === activeId) ?? selected[0];
    const record = activePo ? records.get(activePo.id) : undefined;
    if (!activePo || !record) return;
    const data = record.data;
    const root =
      modal(`<section class="business-modal" id="business-data-panel"><header><div><p class="section-code">DOCUMENT DATA · 文件资料</p><h2>${businessDocumentTitles[template]}</h2><span>${selected.length} 张 PO · 先补共用资料，再逐张保存明细</span></div><button class="modal-close" type="button" data-action="close-overlay">×</button></header>
      <div class="business-status ${issues.length ? "has-issues" : "ready"}"><b>${issues.length ? `仍有 ${issues.length} 项需要处理` : "资料检查已通过"}</b><span>${issues.length ? escapeHtml([...new Set(issues.map(({ message }) => message))].join("；")) : "可以生成正式文件"}</span></div>
      <section class="business-common"><div><p class="section-code">01 · COMMON</p><h3>所有已选 PO 的共用资料</h3></div><form id="business-common-form"><div class="business-form-grid"><label><span>我方主体 *</span><select name="companyProfileId">${profileOptions(companies, data.companyProfileId, "请选择我方主体")}</select></label><label><span>账单主体 *</span><select name="customerProfileId">${profileOptions(customerProfiles, data.customerProfileId, "请选择账单主体")}</select></label><label><span>收货方</span><select name="consigneeProfileId">${profileOptions(consigneeProfiles, data.consigneeProfileId, "不指定收货方")}</select></label><label><span>通知方</span><select name="notifyPartyProfileId">${profileOptions(notifyPartyProfiles, data.notifyPartyProfileId, "不指定通知方")}</select></label>${template === "customs-invoice-v1" ? `<label><span>清关币种 *</span><input name="customsCurrency" minlength="3" maxlength="3" value="${escapeHtml(data.customsCurrency ?? "")}" /></label>` : template !== "packing-list-v1" && template !== "yarn-calculation-v1" ? `<label><span>币种 *</span><input name="currency" minlength="3" maxlength="3" value="${escapeHtml(data.currency ?? "")}" /></label><label><span>贸易条款 *</span><input name="incoterm" value="${escapeHtml(data.incoterm ?? "")}" placeholder="FOB" /></label>` : ""}${template !== "yarn-calculation-v1" ? `<label><span>原产国 *</span><input name="countryOfOrigin" minlength="2" maxlength="2" value="${escapeHtml(data.countryOfOrigin ?? "")}" placeholder="CN" /></label>` : ""}<label><span>付款条款</span><input name="paymentTerms" value="${escapeHtml(data.paymentTerms ?? "")}" /></label></div><button class="button button-secondary" type="button" data-action="apply-document-defaults">应用到全部 ${selected.length} 张 PO</button></form>
        <div class="profile-creators">${hasPermission("system.admin") ? `<details><summary>+ 新增我方主体</summary>${profileCreateFields()}</details><a class="button button-secondary" href="#admin">到后台管理维护客户资料</a>` : "<p>客户、收货方与通知方资料由管理员在“后台管理 → 客户资料”中维护。</p>"}</div>
      </section>
      <form class="business-po" id="business-po-form"><div class="business-po-head"><div><p class="section-code">02 · PO DETAIL</p><h3>逐张填写明细</h3></div><label><span>当前 PO</span><select name="activePurchaseOrder">${selected.map((po) => `<option value="${po.id}" ${po.id === activePo.id ? "selected" : ""}>${escapeHtml(po.customerCode)} · ${escapeHtml(po.poNumber)} · ${escapeHtml(po.batchNumber)}</option>`).join("")}</select></label></div><div class="business-po-meta">${poImagePlaceholder("small")}<span>${escapeHtml(activePo.customerStyle)}</span><span>${formatQuantity(activePo.orderedQuantity)} 件</span><span>版本 ${record.version}</span></div>${businessSpecificFields(template, data)}<button class="button button-primary" type="submit">保存当前 PO 资料</button></form>
      <footer><button class="button button-secondary" type="button" data-action="business-preflight">重新检查</button><button class="button button-primary" type="button" data-action="business-generate">检查并生成</button></footer></section>`);

    const panel = root.querySelector<HTMLElement>("#business-data-panel");
    const commonForm = panel?.querySelector<HTMLFormElement>(
      "#business-common-form",
    );
    const poForm = panel?.querySelector<HTMLFormElement>("#business-po-form");
    poForm
      ?.querySelector<HTMLSelectElement>("[name=activePurchaseOrder]")
      ?.addEventListener("change", (event) => {
        activeId = (event.currentTarget as HTMLSelectElement).value;
        render();
      });
    commonForm
      ?.querySelector("[data-action=apply-document-defaults]")
      ?.addEventListener("click", async () => {
        const values = new FormData(commonForm);
        const defaults: Partial<PurchaseOrderDocumentData> = {
          companyProfileId: nullableValue(values, "companyProfileId"),
          consigneeProfileId: nullableValue(values, "consigneeProfileId"),
          customerProfileId: nullableValue(values, "customerProfileId"),
          notifyPartyProfileId: nullableValue(values, "notifyPartyProfileId"),
          paymentTerms: nullableValue(values, "paymentTerms"),
        };
        if (template === "customs-invoice-v1") {
          defaults.customsCurrency =
            nullableValue(values, "customsCurrency")?.toUpperCase() ?? null;
        } else if (
          template !== "packing-list-v1" &&
          template !== "yarn-calculation-v1"
        ) {
          defaults.currency =
            nullableValue(values, "currency")?.toUpperCase() ?? null;
          defaults.incoterm = nullableValue(values, "incoterm");
        }
        if (template !== "yarn-calculation-v1") {
          defaults.countryOfOrigin =
            nullableValue(values, "countryOfOrigin")?.toUpperCase() ?? null;
        }
        try {
          const updated = await api.applyDocumentDefaults(
            ids,
            defaults,
            `文件中心批量补充${businessDocumentTitles[template]}资料`,
          );
          for (const item of updated.items)
            records.set(item.purchaseOrderId, item);
          toast("共用资料已应用到全部已选 PO。");
          render();
        } catch (error) {
          toast(errorMessage(error), "error");
        }
      });
    panel
      ?.querySelectorAll<HTMLFormElement>("[data-profile-create]")
      .forEach((profileForm) => {
        profileForm.addEventListener("submit", async (event) => {
          event.preventDefault();
          const values = new FormData(profileForm);
          const kind = profileForm.dataset.profileCreate;
          if (kind !== "company") return;
          try {
            const created = await api.createTradeProfile(
              kind,
              kind === "company" ? null : customerId,
              profileDataFromForm(values),
              "文件生成前维护主体资料",
            );
            companies = [...companies, created];
            toast("主体资料已保存，请在上方选择后应用到 PO。");
            render();
          } catch (error) {
            toast(errorMessage(error), "error");
          }
        });
      });
    poForm?.addEventListener("submit", async (event) => {
      event.preventDefault();
      try {
        const nextData = businessDataFromForm(
          template,
          record.data,
          new FormData(poForm),
        );
        const updated = await api.updateDocumentData(
          activePo.id,
          nextData,
          record.version,
          `文件中心补充${businessDocumentTitles[template]}资料`,
        );
        records.set(activePo.id, updated);
        toast(`${activePo.poNumber} 的资料已保存。`);
        const currentIndex = selected.findIndex(({ id }) => id === activePo.id);
        activeId = selected[currentIndex + 1]?.id ?? activePo.id;
        render();
      } catch (error) {
        toast(errorMessage(error), "error");
      }
    });
    const runPreflight = async (generate: boolean) => {
      try {
        const result = await api.preflightDocument(template, ids);
        issues = result.issues;
        if (result.ready && generate) {
          closeModal();
          await queueSelectedDocument(template);
          return;
        }
        toast(
          result.ready
            ? "资料检查已通过。"
            : `仍有 ${issues.length} 项需要处理。`,
          result.ready ? "success" : "error",
        );
        render();
      } catch (error) {
        toast(errorMessage(error), "error");
      }
    };
    panel
      ?.querySelector("[data-action=business-preflight]")
      ?.addEventListener("click", () => void runPreflight(false));
    panel
      ?.querySelector("[data-action=business-generate]")
      ?.addEventListener("click", () => void runPreflight(true));
  };
  render();
}

function profileCreateFields(): string {
  return '<form data-profile-create="company"><div class="business-form-grid"><label><span>法定名称 *</span><input name="legalName" required /></label><label><span>国家代码 *</span><input name="countryCode" minlength="2" maxlength="2" required placeholder="CN" /></label><label class="span-2"><span>完整地址 *</span><textarea name="address" required></textarea></label><label><span>联系人</span><input name="contactName" /></label><label><span>邮箱</span><input name="contactEmail" type="email" /></label><label><span>默认币种</span><input name="defaultCurrency" minlength="3" maxlength="3" /></label><label><span>默认贸易条款</span><input name="defaultIncoterm" /></label></div><button class="button button-secondary" type="submit">保存我方主体</button></form>';
}

async function prepareSelectedDocument(
  template: DocumentTemplateKey,
): Promise<void> {
  const selected = selectedDocumentPurchaseOrders();
  if (selected.length === 0) {
    toast("请先筛选并勾选要生成文件的 PO。", "error");
    return;
  }
  const singleCustomerRequired = ![
    "internal-progress-v1",
    "source-archive-v1",
  ].includes(template);
  if (
    singleCustomerRequired &&
    new Set(selected.map(({ customerId }) => customerId)).size !== 1
  ) {
    toast("该文件只能选择同一个客户的 PO。", "error");
    return;
  }
  if (
    template === "internal-progress-v1" ||
    template === "customer-progress-v1"
  ) {
    await queueSelectedDocument(template);
    return;
  }
  try {
    const preflight = await api.preflightDocument(
      template,
      selected.map(({ id }) => id),
    );
    if (preflight.ready) {
      await queueSelectedDocument(template);
      return;
    }
    if (template === "source-archive-v1") {
      showPreflightProblems(template, preflight.issues);
      return;
    }
    await showBusinessDataModal(template, preflight.issues);
  } catch (error) {
    toast(errorMessage(error), "error");
  }
}

async function renderRoute(): Promise<void> {
  const decision = resolveSessionRoute(state.session, window.location.hash);
  if (decision.kind === "login") {
    renderLogin();
    return;
  }
  if (decision.kind === "password-change") {
    mountPasswordChange({
      forced: true,
      onSuccess: () => {
        state.session = null;
        renderLogin("密码修改成功，请使用新密码重新登录。");
      },
      root: workspace(),
    });
    return;
  }
  const activeSession = state.session;
  if (!activeSession) {
    renderLogin();
    return;
  }
  state.route = decision.route;
  if (decision.redirected) window.history.replaceState(null, "", "#overview");
  updateActiveNavigation();
  document.title = `${routes.find((route) => route.key === state.route)?.label ?? "建意"} · 建意`;
  try {
    switch (state.route) {
      case "overview":
        await renderOverview();
        break;
      case "purchase-orders":
        await renderPurchaseOrders();
        break;
      case "progress":
        await renderProgress();
        break;
      case "imports":
        await renderImports();
        break;
      case "documents":
        await renderDocuments();
        break;
      case "admin":
        await renderAdminPage({
          customers: state.customers,
          openPurchaseOrder: (purchaseOrderId) =>
            void showPurchaseOrder(purchaseOrderId),
          root: workspace(),
          session: activeSession,
          toast,
        });
        break;
    }
  } catch (error) {
    renderPageError(error);
  }
}

async function continueAfterAuthentication(): Promise<void> {
  renderShell();
  if (state.session?.user.mustChangePassword) {
    await renderRoute();
    return;
  }
  await loadCustomers();
  await renderRoute();
}

async function start(): Promise<void> {
  const restored = await restoreSession(
    api.session,
    (error) => error instanceof ApiError && error.status === 401,
  );
  if (restored.kind === "authenticated") {
    state.session = restored.session;
    await continueAfterAuthentication();
    return;
  }
  if (restored.kind === "unauthenticated") renderLogin();
  else renderLogin(errorMessage(restored.error), true);
}

if (publicInvitationToken) {
  renderPublicInvitation();
} else {
  bootstrapApplication({
    onEscape: closeModal,
    onHashChange: renderRoute,
    start,
    window,
  });
}
