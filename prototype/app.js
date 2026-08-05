import {
  activities,
  customers,
  documentTemplates,
  exportHistory,
  importFiles,
  priorityItems,
  purchaseOrders,
  workflow,
} from "./data.js";
import {
  buildProgressExportRows,
  buildUpdateEventRows,
  filterPurchaseOrders,
  getCustomerById,
  validateDocumentSelection,
  validateQuantityUpdate,
} from "./domain.js";
import {
  getMiniRole,
  getMiniTask,
  getMiniTasksForRole,
  miniRoles,
} from "./v3-mini.js";

const app = document.querySelector("#app");
const toastRegion = document.querySelector("#toast-region");
const numberFormatter = new Intl.NumberFormat("zh-CN");

const state = {
  mode: "admin",
  view: "today",
  progressMode: "compact",
  priorityFilter: "all",
  poFilter: "all",
  customerFilter: "all",
  search: "",
  overlay: null,
  poTab: "progress",
  miniRole: "jeven",
  miniTab: "tasks",
  miniTaskId: null,
  fileCategory: "all",
  selectedTemplateId: "internal-progress",
  selectedPOIds: ["po-1087", "po-1088"],
  exportSheet: "progress",
  generationFilters: {
    customerId: "all",
    dateType: "shipDate",
    dateFrom: "2026-08-01",
    dateTo: "2026-09-30",
    poState: "all",
    currentStage: "all",
    statusCompletion: "all",
    owner: "all",
    query: "",
  },
};

const initialRoute = window.location.hash.replace("#", "");
if (initialRoute === "mini") state.mode = "mini";
if (["today", "pos", "progress", "exports", "settings"].includes(initialRoute)) state.view = initialRoute;

const statusMeta = {
  complete: { label: "已完成", icon: "check", tone: "success" },
  partial: { label: "部分完成", icon: "progress", tone: "partial" },
  ready: { label: "可处理", icon: "arrow", tone: "ready" },
  attention: { label: "待确认", icon: "alert", tone: "danger" },
  locked: { label: "未解锁", icon: "lock", tone: "muted" },
  skip: { label: "不需要", icon: "minus", tone: "muted" },
};

const pageMeta = {
  today: ["今日首页", "先处理影响出货的事情"],
  pos: ["PO 管理", "从原始文件到生产任务"],
  progress: ["全部进度", "一张表看清每个 PO 的全部节点"],
  exports: ["文件生成", "筛选 PO，生成进度与业务文件"],
  settings: ["系统设置", "人员、分配和流程规则"],
};

function icon(name, size = 18) {
  const paths = {
    home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5.5 9.5V21h13V9.5M9 21v-7h6v7"/>',
    file: '<path d="M6 2h8l4 4v16H6z"/><path d="M14 2v5h5M9 12h6M9 16h6"/>',
    grid: '<rect x="3" y="4" width="18" height="16" rx="1"/><path d="M3 9h18M9 4v16M15 4v16"/>',
    export: '<path d="M12 3v12M7 8l5-5 5 5"/><path d="M5 13v7h14v-7"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-2.8 2.8-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.6v.2h-4V21a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1L4.2 17l.1-.1a1.7 1.7 0 0 0 .3-1.9A1.7 1.7 0 0 0 3 14H2.8v-4H3a1.7 1.7 0 0 0 1.6-1 1.7 1.7 0 0 0-.3-1.9L4.2 7 7 4.2l.1.1a1.7 1.7 0 0 0 1.9.3A1.7 1.7 0 0 0 10 3V2.8h4V3a1.7 1.7 0 0 0 1 1.6 1.7 1.7 0 0 0 1.9-.3l.1-.1L19.8 7l-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.6 1h.2v4H21a1.7 1.7 0 0 0-1.6 1Z"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    bell: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 7h18s-3 0-3-7M10 20h4"/>',
    arrow: '<path d="m9 18 6-6-6-6"/>',
    check: '<path d="m5 12 4 4L19 6"/>',
    progress: '<path d="M21 12a9 9 0 1 1-9-9"/><path d="M12 3v9h9"/>',
    alert: '<path d="M10.3 4.1 2.7 18a2 2 0 0 0 1.8 3h15a2 2 0 0 0 1.8-3L13.7 4.1a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4M12 17h.01"/>',
    lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
    minus: '<path d="M5 12h14"/>',
    filter: '<path d="M4 5h16M7 12h10M10 19h4"/>',
    columns: '<rect x="3" y="4" width="18" height="16" rx="1"/><path d="M12 4v16"/>',
    close: '<path d="m6 6 12 12M18 6 6 18"/>',
    upload: '<path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 15v5h16v-5"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/>',
    dots: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    back: '<path d="m15 18-6-6 6-6"/>',
    camera: '<path d="M14.5 5 13 3h-2L9.5 5H5a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2Z"/><circle cx="12" cy="13" r="4"/>',
    note: '<path d="M4 4h16v13H8l-4 4z"/><path d="M8 9h8M8 13h5"/>',
    download: '<path d="M12 3v12M7 10l5 5 5-5"/><path d="M4 21h16"/>',
    refresh: '<path d="M20 7v5h-5M4 17v-5h5"/><path d="M18.5 9A7 7 0 0 0 6 6.5L4 9M5.5 15A7 7 0 0 0 18 17.5l2-2.5"/>',
  };
  return `<svg class="icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || paths.dots}</svg>`;
}

function formatNumber(value) {
  return numberFormatter.format(value ?? 0);
}

function getPO(id) {
  return purchaseOrders.find((po) => po.id === id);
}

function getCustomer(poOrId) {
  const customerId = typeof poOrId === "string" ? poOrId : poOrId?.customerId;
  return getCustomerById(customers, customerId);
}

function customerMark(po, compact = false) {
  const customer = getCustomer(po);
  const code = customer?.code || "UNK";
  const name = customer?.name || po.customer;
  return `<span class="customer-mark ${compact ? "is-compact" : ""}" style="--customer-color:${customer?.color || "#75807d"}"><i>${code}</i><span>${name}</span></span>`;
}

function getStatusValue(po, fieldId) {
  po.statusValues ||= {};
  po.statusValues[fieldId] ||= { value: null, completed: false, actor: null, updatedAt: null, note: "", history: [] };
  return po.statusValues[fieldId];
}

function formatStatusValue(field, status) {
  if (status.skipped) return "不需要";
  if (!status.updatedAt && (status.value == null || status.value === false)) return "待更新";
  if (status.value == null || status.value === "") return "待更新";
  if (field.booleanMode === "decision") return status.value ? "需要" : "不需要";
  if (field.type === "boolean") return status.value ? "完成" : "未完成";
  if (field.type === "image") return status.value || "未上传";
  return `${status.value}${field.unit ? ` ${field.unit}` : ""}`;
}

function fieldTypeLabel(field) {
  return { boolean: "确认", number: "数量", date: "日期", datetime: "时间", text: "文本", image: "图片" }[field.type] || "字段";
}

function formatEventValue(value) {
  if (value === true) return "完成";
  if (value === false) return "未完成";
  return value ?? "--";
}

function statePill(stateName, label) {
  const tone = stateName === "normal" ? "ready" : stateName;
  return `<span class="state-pill state-${tone}"><span class="state-dot"></span>${label}</span>`;
}

function workflowStatus(stage) {
  const meta = statusMeta[stage.state] || statusMeta.locked;
  return `<span class="workflow-label tone-${meta.tone}">${icon(meta.icon, 13)}${meta.label}</span>`;
}

function progressText(stage) {
  if (stage.state === "skip") return "不需要";
  if (stage.done == null) return "--";
  return `${formatNumber(stage.done)} / ${formatNumber(stage.limit)}`;
}

function progressSummary(po) {
  const segments = workflow
    .filter((item) => po.stages[item.id]?.state !== "locked")
    .map((item) => {
      const stage = po.stages[item.id];
      if (stage.state === "skip") return `${item.label}不需要`;
      return `${item.label}${stage.done}/${stage.limit}`;
    });
  const current = po.state === "cancelled" ? "PO已取消" : `当前由${po.owner}处理${po.currentStage}`;
  return `${segments.join("；")}；${current}。`;
}

function navItem(view, label, iconName) {
  const active = state.view === view;
  return `<button class="nav-item ${active ? "is-active" : ""}" data-action="navigate" data-view="${view}" ${active ? 'aria-current="page"' : ""}>${icon(iconName)}<span>${label}</span></button>`;
}

function renderAdmin() {
  const [title, subtitle] = pageMeta[state.view] || pageMeta.today;
  return `
    <div class="admin-shell">
      <aside class="sidebar">
        <div class="brand-lockup">
          <div class="brand-mark">建</div>
          <div><strong>建意</strong><span>PO FLOW</span></div>
        </div>
        <div class="side-edition"><span>生产协同台账</span><b>01</b></div>
        <nav class="side-nav" aria-label="管理员导航">
          ${navItem("today", "今日首页", "home")}
          ${navItem("pos", "PO 管理", "file")}
          ${navItem("progress", "全部进度", "grid")}
          ${navItem("exports", "文件生成", "export")}
          ${navItem("settings", "系统设置", "settings")}
        </nav>
        <div class="sidebar-note">
          <span class="live-pulse"></span>
          <div><b>数据已同步</b><small>刚刚 · 42 个进行中 PO</small></div>
        </div>
        <button class="profile-card" data-action="set-mode" data-mode="mini">
          <span class="avatar">J</span>
          <span><b>Jeven</b><small>管理员 · 查看小程序</small></span>
          ${icon("arrow", 16)}
        </button>
      </aside>
      <main class="admin-main">
        <header class="topbar">
          <div class="page-title"><span>${subtitle}</span><h1>${title}</h1></div>
          <div class="topbar-actions">
            <form class="global-search" data-action="search-form">
              ${icon("search", 17)}
              <input aria-label="搜索 PO" name="q" value="${state.search}" placeholder="批号 / PO号 / 客户 / 款号" />
              <kbd>⌘ K</kbd>
            </form>
            <button class="icon-button" aria-label="通知">${icon("bell")}<span class="notification-dot">3</span></button>
            <button class="primary-button" data-action="open-import">${icon("plus", 17)}导入 PO</button>
          </div>
        </header>
        <section class="workspace" aria-live="polite">
          ${renderAdminPage()}
        </section>
      </main>
    </div>
    ${renderOverlay()}
  `;
}

function renderAdminPage() {
  switch (state.view) {
    case "pos": return renderPOManagement();
    case "progress": return renderAllProgress();
    case "exports": return renderExports();
    case "settings": return renderSettings();
    default: return renderToday();
  }
}

function renderToday() {
  const filteredPriority = state.priorityFilter === "all"
    ? priorityItems
    : priorityItems.filter((item) => item.type === state.priorityFilter);
  const signals = [
    ["review", "待核对", 6, "有 2 个字段冲突"],
    ["blocked", "流程卡住", 2, "最长已等待 1 天"],
    ["risk", "临近出货", 8, "7 天内需重点关注"],
    ["change", "PO 变更", 3, "1 个等待确认"],
  ];
  return `
    <div class="today-intro reveal">
      <div>
        <p class="date-line">2026年8月1日 · 星期六</p>
        <h2>今天先处理 <mark>4 件事</mark></h2>
        <p>异常已经按出货影响排序。处理完成后，它们会自动从这里消失。</p>
      </div>
      <div class="today-stamp"><small>ACTIVE PO</small><strong>42</strong><span>本周新增 7</span></div>
    </div>
    <div class="signal-strip reveal delay-1" role="group" aria-label="事项筛选">
      ${signals.map(([type, label, count, note]) => `
        <button class="signal ${state.priorityFilter === type ? "is-active" : ""}" data-action="priority-filter" data-filter="${type}">
          <span>${label}</span><strong>${count}</strong><small>${note}</small>
        </button>
      `).join("")}
      <button class="signal-clear ${state.priorityFilter === "all" ? "is-hidden" : ""}" data-action="priority-filter" data-filter="all">显示全部</button>
    </div>
    <div class="dashboard-grid reveal delay-2">
      <section class="panel priority-panel">
        <header class="panel-header"><div><span class="section-index">01</span><h3>优先事项</h3></div><small>按出货风险排序</small></header>
        <div class="priority-list">
          ${filteredPriority.map((item, index) => `
            <article class="priority-row">
              <span class="priority-number">${String(index + 1).padStart(2, "0")}</span>
              <span class="priority-mark mark-${item.type}"></span>
              <div class="priority-copy"><b>${item.title}</b><span>${item.detail}</span></div>
              <span class="priority-age">${item.age}</span>
              <button class="text-button" data-action="open-po" data-po-id="${item.poId}">${item.action}${icon("arrow", 14)}</button>
            </article>
          `).join("") || '<div class="empty-state">这一类事项已经处理完成。</div>'}
        </div>
      </section>
      <section class="panel activity-panel">
        <header class="panel-header"><div><span class="section-index">02</span><h3>最近动态</h3></div><button class="plain-button">查看日志</button></header>
        <div class="activity-ledger">
          ${activities.map((item) => `
            <div class="activity-row">
              <time>${item.time}</time>
              <span class="activity-pin"></span>
              <div><b>${item.actor}</b> ${item.action}<button data-action="open-po" data-po-id="${purchaseOrders.find((po) => po.batch === item.target)?.id || ""}">${item.target}</button><small>${item.value}</small></div>
            </div>
          `).join("")}
        </div>
      </section>
    </div>
    <section class="shipment-watch reveal delay-3">
      <header class="panel-header"><div><span class="section-index">03</span><h3>近期出货</h3></div><button class="plain-button" data-action="navigate" data-view="progress">打开全部进度${icon("arrow", 14)}</button></header>
      <div class="shipment-rail">
        ${purchaseOrders.filter((po) => po.state !== "cancelled" && po.state !== "review").slice(0, 5).map((po) => `
          <button class="shipment-ticket" data-action="open-po" data-po-id="${po.id}">
            <span class="ticket-date">${po.shipDate.slice(5).replace("-", "/")}</span>
            <span><b>${po.batch}</b><small>${getCustomer(po)?.code} · ${po.customer}</small></span>
            <span class="ticket-progress"><i style="--progress:${po.progress}%"></i></span>
            <em>${po.progress}%</em>
          </button>
        `).join("")}
      </div>
    </section>
  `;
}

function filteredPOs() {
  return purchaseOrders.filter((po) => {
    const matchesTab = state.poFilter === "all"
      || (state.poFilter === "active" && !["review", "cancelled"].includes(po.state))
      || po.state === state.poFilter;
    const matchesCustomer = state.customerFilter === "all" || po.customerId === state.customerFilter;
    const haystack = `${po.batch} ${po.customer} ${po.poNumber} ${po.style}`.toLowerCase();
    return matchesTab && matchesCustomer && haystack.includes(state.search.toLowerCase());
  });
}

function renderPOManagement() {
  const records = filteredPOs();
  return `
    <section class="table-page reveal">
      <div class="table-toolbar">
        <div class="tab-list" role="tablist">
          ${[["all", "全部", 47], ["active", "生产中", 42], ["review", "待核对", 4], ["cancelled", "已取消", 1]].map(([key, label, count]) => `
            <button role="tab" class="tab-button ${state.poFilter === key ? "is-active" : ""}" data-action="po-filter" data-filter="${key}">${label}<span>${count}</span></button>
          `).join("")}
        </div>
        <div class="toolbar-actions">
          <button class="secondary-button">${icon("filter", 16)}筛选</button>
          <button class="secondary-button">${icon("download", 16)}批量下载</button>
        </div>
      </div>
      <div class="table-frame po-list-frame">
        <table class="data-table po-table">
          <thead><tr><th>批号</th><th>客户与 PO</th><th>客款号</th><th class="numeric">订单数量</th><th>出货日期</th><th>当前节点</th><th>状态</th><th aria-label="操作"></th></tr></thead>
          <tbody>
            ${records.map((po) => `
              <tr class="clickable-row" data-action="open-po" data-po-id="${po.id}">
                <td><span class="batch-code">${po.batch}</span></td>
                <td>${customerMark(po)}<small>PO ${po.poNumber}</small></td>
                <td><b>${po.style}</b><small>${po.descriptionZh}</small></td>
                <td class="numeric"><b>${formatNumber(po.quantity)}</b><small>件</small></td>
                <td><b>${po.shipDate.slice(5)}</b><small>${po.destination} · ${po.freight}</small></td>
                <td><b>${po.currentStage}</b><small>${po.owner}</small></td>
                <td>${statePill(po.state, po.stateLabel)}</td>
                <td><button class="row-more" aria-label="查看 ${po.batch}">${icon("arrow", 16)}</button></td>
              </tr>
            `).join("")}
          </tbody>
        </table>
        ${records.length ? "" : '<div class="empty-state large">没有符合当前条件的 PO。</div>'}
      </div>
      <footer class="table-footer"><span>显示 ${records.length} 条原型数据</span><span>真实系统将使用服务端分页</span></footer>
    </section>
  `;
}

function renderAllProgress() {
  const records = filteredPOs().filter((po) => po.state !== "review");
  return `
    <section class="progress-page reveal">
      <div class="progress-toolbar">
        <div class="toolbar-line">
          <div class="segmented" aria-label="进度视图">
            <button class="${state.progressMode === "compact" ? "is-active" : ""}" data-action="progress-mode" data-mode="compact">简洁视图</button>
            <button class="${state.progressMode === "complete" ? "is-active" : ""}" data-action="progress-mode" data-mode="complete">完整视图</button>
          </div>
          <span class="view-explainer">${state.progressMode === "compact" ? "每个角色一列，适合日常查看" : "展开 V3 状态字段，适合核对与导入"}</span>
          <div class="toolbar-actions push-right">
            <button class="secondary-button" data-action="comments-import">${icon("refresh", 16)}导入更新</button>
            <button class="primary-button" data-action="goto-generation" data-template-id="internal-progress">${icon("export", 16)}生成进度表</button>
          </div>
        </div>
        <div class="filter-line">
          <label class="select-control">客户<select data-action="customer-filter"><option value="all">全部客户</option>${customers.map((customer) => `<option value="${customer.id}" ${state.customerFilter === customer.id ? "selected" : ""}>${customer.code} · ${customer.name}</option>`).join("")}</select></label>
          <button class="filter-chip">出货日期：未来 30 天</button>
          <button class="filter-chip">PO 状态：生产中</button>
          <button class="filter-chip">当前角色：全部</button>
          <button class="filter-chip">${icon("columns", 14)}列设置</button>
          <span class="result-count">${records.length} 个 PO</span>
        </div>
      </div>
      <div class="progress-table-frame">
        <table class="progress-table ${state.progressMode}">
          ${renderProgressHead()}
          <tbody>
            ${records.map((po) => renderProgressRow(po)).join("")}
          </tbody>
        </table>
      </div>
      <div class="progress-legend">
        <span>${statePill("complete", "已完成")}</span>
        <span>${statePill("partial", "部分完成")}</span>
        <span>${statePill("ready", "可处理")}</span>
        <span>${statePill("locked", "未解锁")}</span>
        <small>数量格式：累计完成 / 当前可处理上限</small>
      </div>
    </section>
  `;
}

function renderProgressHead() {
  if (state.progressMode === "compact") {
    return `<thead><tr><th class="frozen batch-col">批号</th><th class="frozen po-col">客户 / PO</th><th class="frozen qty-col">数量</th><th>出货日期</th>${workflow.map((item) => `<th class="role-head"><span>${item.label}</span><small>${item.owner}</small></th>`).join("")}<th>当前状态</th></tr></thead>`;
  }
  return `<thead>
    <tr><th class="frozen batch-col" rowspan="2">批号</th><th class="frozen po-col" rowspan="2">客户 / PO</th><th class="frozen qty-col" rowspan="2">数量</th><th rowspan="2">出货日期</th>${workflow.map((item) => `<th class="role-group" colspan="${item.fields.length}">${item.label}<small>${item.owner}</small></th>`).join("")}<th rowspan="2">当前状态</th></tr>
    <tr>${workflow.map((item) => item.fields.map((field) => `<th><span class="field-type-mini type-${field.type}">${fieldTypeLabel(field)}</span>${field.label}</th>`).join("")).join("")}</tr>
  </thead>`;
}

function renderProgressRow(po) {
  const identity = `
    <td class="frozen batch-col"><button class="batch-link" data-action="open-po" data-po-id="${po.id}">${po.batch}</button></td>
    <td class="frozen po-col">${customerMark(po, true)}<small>PO ${po.poNumber} · ${po.style}</small></td>
    <td class="frozen qty-col numeric"><b>${formatNumber(po.quantity)}</b></td>
    <td><b>${po.shipDate.slice(5)}</b><small>${po.destination}</small></td>`;
  const stages = workflow.map((item) => {
    const stage = po.stages[item.id];
    if (state.progressMode === "compact") {
      return `<td><button class="progress-cell cell-${stage.state}" data-action="open-progress" data-po-id="${po.id}" data-stage-id="${item.id}">${workflowStatus(stage)}<b>${progressText(stage)}</b><small>${stage.updated}</small><i style="--fill:${stage.done && stage.limit ? Math.min(100, Math.round(stage.done / stage.limit * 100)) : 0}%"></i></button></td>`;
    }
    return item.fields.map((field) => {
      const status = getStatusValue(po, field.id);
      return `<td><button class="detail-cell status-${status.completed ? "done" : "waiting"}" data-action="open-progress" data-po-id="${po.id}" data-stage-id="${item.id}" data-field-id="${field.id}"><span>${formatStatusValue(field, status)}</span><small>${status.actor ? `${status.actor} · ${status.updatedAt}` : "暂无更新"}</small></button></td>`;
    }).join("");
  }).join("");
  return `<tr class="row-${po.state}">${identity}${stages}<td><b>${po.currentStage}</b><small>${po.owner}</small>${statePill(po.state, po.stateLabel)}</td></tr>`;
}

const documentCategories = {
  all: { label: "全部文件", index: "00" },
  progress: { label: "进度沟通", index: "01" },
  trade: { label: "贸易单据", index: "02" },
  shipping: { label: "运输文件", index: "03" },
  production: { label: "生产文件", index: "04" },
  source: { label: "源文件", index: "05" },
};

function getSelectedTemplate() {
  return documentTemplates.find((template) => template.id === state.selectedTemplateId) || documentTemplates[0];
}

function generationRecords(template) {
  return filterPurchaseOrders(purchaseOrders, state.generationFilters)
    .filter((po) => template.allowedStates.includes(po.state));
}

function renderExports() {
  const template = getSelectedTemplate();
  const templates = state.fileCategory === "all"
    ? documentTemplates
    : documentTemplates.filter((item) => item.category === state.fileCategory);
  const records = generationRecords(template);
  const selectedPOs = state.selectedPOIds.map(getPO).filter(Boolean);
  const validation = validateDocumentSelection(template, selectedPOs);
  const filteredBeforeTemplateRules = filterPurchaseOrders(purchaseOrders, state.generationFilters).length;
  const hiddenByTemplate = filteredBeforeTemplateRules - records.length;
  const customerCount = new Set(selectedPOs.map((po) => po.customerId)).size;
  const dateTypeLabels = { shipDate: "出货日期", orderDate: "订单日期", importDate: "导入日期", latestUpdatedAt: "最近更新" };
  const owners = [...new Set(purchaseOrders.map((po) => po.owner))];

  return `
    <section class="export-page generator-page reveal">
      <header class="generator-intro">
        <div><span class="eyebrow">DOCUMENT WORKSHOP / 08.01</span><h2>文件生成</h2><p>先选文件，再筛 PO。每一次生成都保留客户范围、筛选条件和数据时间点。</p></div>
        <div class="generator-rule"><span>${icon("lock", 16)}客户隔离规则</span><b>贸易与运输文件不能混合客户</b><small>内部进度可跨客户，所有明细保留客户代码。</small></div>
      </header>

      <nav class="document-categories" aria-label="文件分类">
        ${Object.entries(documentCategories).map(([key, category]) => `<button class="${state.fileCategory === key ? "is-active" : ""}" data-action="file-category" data-category="${key}"><span>${category.index}</span>${category.label}</button>`).join("")}
      </nav>

      <div class="template-rail">
        ${templates.map((item) => `<button class="template-card ${state.selectedTemplateId === item.id ? "is-active" : ""}" data-action="select-template" data-template-id="${item.id}">
          <span class="template-top"><i>${item.format.split(" ")[0]}</i><em class="${item.available ? "is-open" : "is-reserved"}">${item.available ? "可生成" : "已预留"}</em></span>
          <b>${item.title}</b><small>${documentCategories[item.category].label} · ${item.scope === "single" ? "单 PO" : "可选多个 PO"}</small>
          <p>${item.description}</p>
        </button>`).join("")}
      </div>

      <div class="generator-workspace">
        <main class="generator-main">
          <header class="generator-step-head"><span>02</span><div><h3>筛选并选择 PO</h3><p>${template.title} · ${template.available ? `模板 ${template.version}` : "功能入口已预留"}</p></div><button class="plain-button" data-action="reset-generation-filters">重置筛选</button></header>
          <div class="generation-filters">
            <label><span>客户</span><select data-generation-filter="customerId"><option value="all">全部客户</option>${customers.map((customer) => `<option value="${customer.id}" ${state.generationFilters.customerId === customer.id ? "selected" : ""}>${customer.code} · ${customer.name}</option>`).join("")}</select></label>
            <label><span>日期类型</span><select data-generation-filter="dateType">${Object.entries(dateTypeLabels).map(([value, label]) => `<option value="${value}" ${state.generationFilters.dateType === value ? "selected" : ""}>${label}</option>`).join("")}</select></label>
            <label><span>开始日期</span><input data-generation-filter="dateFrom" type="date" value="${state.generationFilters.dateFrom}" /></label>
            <label><span>结束日期</span><input data-generation-filter="dateTo" type="date" value="${state.generationFilters.dateTo}" /></label>
            <label><span>PO 状态</span><select data-generation-filter="poState"><option value="all">全部状态</option><option value="active" ${state.generationFilters.poState === "active" ? "selected" : ""}>生产中</option><option value="risk" ${state.generationFilters.poState === "risk" ? "selected" : ""}>临近出货</option><option value="blocked" ${state.generationFilters.poState === "blocked" ? "selected" : ""}>流程卡住</option><option value="cancelled" ${state.generationFilters.poState === "cancelled" ? "selected" : ""}>已取消</option></select></label>
            <label><span>当前节点</span><select data-generation-filter="currentStage"><option value="all">全部节点</option>${workflow.map((item) => `<option value="${item.label}" ${state.generationFilters.currentStage === item.label ? "selected" : ""}>${item.label}</option>`).join("")}</select></label>
            <label><span>小状态</span><select data-generation-filter="statusCompletion"><option value="all">全部完成情况</option><option value="complete" ${state.generationFilters.statusCompletion === "complete" ? "selected" : ""}>全部小状态完成</option><option value="incomplete" ${state.generationFilters.statusCompletion === "incomplete" ? "selected" : ""}>仍有小状态未完成</option></select></label>
            <label><span>负责人</span><select data-generation-filter="owner"><option value="all">全部负责人</option>${owners.map((owner) => `<option value="${owner}" ${state.generationFilters.owner === owner ? "selected" : ""}>${owner}</option>`).join("")}</select></label>
            <label class="generation-search"><span>查找 PO</span><div>${icon("search", 15)}<input data-generation-filter="query" value="${state.generationFilters.query}" placeholder="PO号 / 批号 / 款号 / 目的地" /></div></label>
          </div>

          <div class="selection-toolbar"><div><b>${records.length}</b><span>个 PO 符合条件</span>${hiddenByTemplate > 0 ? `<small>${hiddenByTemplate} 个因文件生成条件未显示</small>` : ""}</div><button data-action="select-generation-results">全选当前结果</button><button data-action="clear-generation-selection">清空选择</button></div>
          <div class="generation-po-list">
            ${records.length ? records.map((po) => {
              const selected = state.selectedPOIds.includes(po.id);
              return `<button class="generation-po-row ${selected ? "is-selected" : ""}" data-action="toggle-generation-po" data-po-id="${po.id}"><span class="selection-check">${selected ? icon("check", 13) : ""}</span><span class="generation-customer">${customerMark(po)}<small>${po.destination} · ${po.freight}</small></span><span><b>PO ${po.poNumber}</b><small>${po.batch} · ${po.style} · ${po.color}</small></span><span class="numeric"><b>${formatNumber(po.quantity)}</b><small>件</small></span><span><b>${po[state.generationFilters.dateType] || po.shipDate}</b><small>${dateTypeLabels[state.generationFilters.dateType]}</small></span><span><b>${po.currentStage}</b><small>${po.owner}</small></span>${statePill(po.state, po.stateLabel)}</button>`;
            }).join("") : '<div class="generator-empty"><b>没有符合条件的 PO</b><p>调整客户、日期范围或 PO 状态后再试。</p></div>'}
          </div>
        </main>

        <aside class="selection-basket">
          <header><span>03</span><div><h3>已选 PO</h3><p>${selectedPOs.length} 个 PO · ${customerCount} 个客户</p></div></header>
          <div class="basket-template"><span class="file-glyph">${template.format.slice(0, 3)}</span><div><b>${template.title}</b><small>${template.scope === "single" ? "仅限单个 PO" : "支持多个 PO"} · ${template.customerPolicy === "single" ? "同一客户" : template.customerPolicy === "mixed" ? "可跨客户" : "按客户分文件夹"}</small></div></div>
          <div class="basket-list">${selectedPOs.length ? selectedPOs.map((po) => `<button data-action="toggle-generation-po" data-po-id="${po.id}">${customerMark(po, true)}<span><b>${po.batch}</b><small>PO ${po.poNumber}</small></span>${icon("close", 13)}</button>`).join("") : '<div class="basket-empty">从左侧选择要生成文件的 PO</div>'}</div>
          <div class="generation-validation validation-${validation.valid ? "ready" : "blocked"}">${icon(validation.valid ? "check" : "alert", 16)}<div><b>${validation.valid ? (template.available ? "生成条件已满足" : "可保存生成方案") : "暂时不能继续"}</b><p>${validation.message}</p></div></div>
          <div class="required-data"><span>生成前检查</span><p>${template.requiredFields.map((field) => `<i>${icon("check", 11)}${field}</i>`).join("")}</p></div>
          <button class="generator-primary" data-action="generation-preview" ${validation.valid ? "" : "disabled"}>${template.available ? `预览并生成${icon("arrow", 15)}` : `查看预留方案${icon("arrow", 15)}`}</button>
        </aside>
      </div>

      <section class="panel export-history-panel compact-history">
        <header class="panel-header"><div><span class="section-index">LOG</span><h3>最近生成记录</h3></div><button class="plain-button">查看全部</button></header>
        <div class="export-history-list">${exportHistory.map((item) => `<div class="export-history-row"><span class="file-glyph">XLS</span><div><b>${item.name}</b><small>${item.id} · ${item.scope}</small></div><span>${item.type}</span><span>${item.time}<small>${item.by}</small></span><button class="icon-button" aria-label="下载 ${item.name}">${icon("download", 17)}</button></div>`).join("")}</div>
      </section>
    </section>
  `;
}

function renderSettings() {
  return `
    <section class="settings-page reveal">
      <div class="settings-grid">
        <section class="panel settings-panel">
          <header class="panel-header"><div><span class="section-index">01</span><h3>角色与负责人</h3></div><button class="secondary-button">调整负责人</button></header>
          <div class="role-list">
            ${workflow.map((item, index) => `<div class="role-row"><span class="role-order">${String(index + 1).padStart(2, "0")}</span><div><b>${item.label}</b><small>${item.fields.map((field) => field.label).join(" · ")}</small></div><span class="role-owner">${item.owner}</span><button class="row-more">${icon("dots")}</button></div>`).join("")}
          </div>
        </section>
        <aside class="settings-stack">
          <section class="rule-card"><span>批号分配</span><strong>K + 最大数字递增</strong><p>奇数批号分配李强，偶数批号分配赵青。</p><button>查看规则${icon("arrow", 14)}</button></section>
          <section class="rule-card"><span>特殊工序</span><strong>由刘良确认</strong><p>埋夹 02 → 前整；其他特殊工序 → 后整。</p><button>查看规则${icon("arrow", 14)}</button></section>
          <section class="rule-card"><span>流程模板</span><strong>订单进度 V3</strong><p>当前版本已用于 42 个生产中 PO，节点顺序已锁定。</p><button>查看版本${icon("arrow", 14)}</button></section>
        </aside>
      </div>
    </section>
  `;
}

function renderMini() {
  const role = getMiniRole(state.miniRole);
  return `
    <div class="mini-stage">
      <aside class="mini-context">
        <button class="back-to-admin" data-action="set-mode" data-mode="admin">${icon("back", 16)}返回管理员网页</button>
        <span class="eyebrow">WECHAT MINI PROGRAM</span>
        <h1>一个入口<br/>八种职责</h1>
        <p>设计验收身份 · 正式使用时由登录账号锁定</p>
        <div class="role-switch">
          ${miniRoles.map((item) => `<button class="${state.miniRole === item.key ? "is-active" : ""}" data-action="mini-role" data-role="${item.key}"><span>${item.name}</span><small>${item.responsibility}</small></button>`).join("")}
        </div>
        <div class="context-rule"><i></i><span>${role.name}只看到本人已解锁任务；下游数量受上游放行限制</span></div>
      </aside>
      <div class="phone-shell">
        <div class="phone-status"><span>9:41</span><span class="phone-island"></span><span>5G · 86%</span></div>
        <div class="mini-app">
          ${state.miniTaskId ? renderMiniTaskDetail() : renderMiniPage()}
        </div>
        ${state.miniTaskId ? "" : renderMiniNav()}
      </div>
    </div>
    ${renderOverlay()}
  `;
}

function renderMiniPage() {
  if (state.miniTab === "search" || state.miniTab === "all") return renderMiniSearch();
  if (state.miniTab === "me") return renderMiniProfile();
  return renderMiniTasks();
}

function renderMiniTasks() {
  const role = getMiniRole(state.miniRole);
  const tasks = getMiniTasksForRole(state.miniRole);
  const isAdmin = role.roleKey === "administrator";
  return `
    <header class="mini-header">
      <div><span>8月1日 · ${role.responsibility}</span><h2>${isAdmin ? "待我核对" : "待我处理"}</h2></div>
      <button class="mini-avatar" data-action="mini-tab" data-tab="me" aria-label="打开我的页面">${role.initials}<i></i></button>
    </header>
    <div class="mini-summary">
      <div><strong>${tasks.length}</strong><span>个可处理任务</span></div>
      <p>${isAdmin ? "可从全部 PO 查看整体流程" : "只显示上游已经放行的任务"}</p>
    </div>
    <section class="mini-task-list">
      ${tasks.map((task, index) => {
        const po = getPO(task.poId);
        return `<button class="mini-task-card ${task.state === "attention" ? "is-blocked" : ""}" data-action="mini-task" data-task-id="${task.id}" style="--delay:${index * 55}ms">
          <span class="mini-task-top"><b>${po.batch}</b>${statePill(task.state, task.stateLabel)}</span>
          <span class="mini-client">${customerMark(po)}<small>PO ${po.poNumber}</small></span>
          <span class="mini-task-stage"><span>${String(task.sequence).padStart(2, "0")} · ${task.stageLabel}</span><strong>${formatNumber(task.done)} / ${formatNumber(task.limit)}</strong></span>
          <span class="mini-progress-track"><i style="--fill:${task.done && task.limit ? Math.min(100, task.done / task.limit * 100) : 0}%"></i></span>
          <span class="mini-task-bottom"><span>${icon("calendar", 14)}${po.shipDate.slice(5)} 出货</span><em>更新 ${task.fields.length} 项${icon("arrow", 14)}</em></span>
        </button>`;
      }).join("") || '<div class="empty-state">目前没有已解锁任务。</div>'}
    </section>
  `;
}

function findCurrentStageKey(po) {
  return workflow.find((item) => item.label === po.currentStage)?.id || "sales";
}

function renderMiniField(po, field, task) {
  const status = getStatusValue(po, field.id);
  const meta = `<span class="mini-field-meta"><i class="field-type-mini type-${field.type}">${field.column || fieldTypeLabel(field)}</i><small>${status.actor ? `${status.actor} · ${status.updatedAt}` : fieldTypeLabel(field)}</small></span>`;

  if (field.type === "boolean") {
    return `<label class="mini-status-field boolean-field">${meta}<span class="mini-field-title"><b>${field.label}</b>${field.required ? "<em>必填</em>" : ""}</span><span class="status-switch"><input data-status-input data-field-id="${field.id}" type="checkbox" ${status.value ? "checked" : ""}/><i></i><strong>${formatStatusValue(field, status)}</strong></span></label>`;
  }
  if (field.type === "number") {
    const isReleasedQuantity = field.releaseGate;
    const remaining = Math.max(0, (task.limit || 0) - Number(status.value || 0));
    return `<label class="mini-status-field number-field">${meta}<span class="mini-field-title"><b>${field.label}</b><em>${isReleasedQuantity ? `累计 ${formatNumber(status.value || 0)}` : "填写数量"}</em></span><span class="number-entry"><input data-status-input ${isReleasedQuantity ? "data-qty-input" : ""} data-field-id="${field.id}" data-number-mode="${isReleasedQuantity ? "addition" : "absolute"}" type="number" inputmode="numeric" min="0" ${isReleasedQuantity ? `placeholder="本次新增"` : `value="${status.value || ""}" placeholder="输入数量"`} /><i>${field.unit || ""}</i></span>${isReleasedQuantity ? `<span class="field-limit">上游放行 ${formatNumber(task.limit)} · 当前还差 ${formatNumber(remaining)}</span>` : ""}</label>`;
  }
  if (field.type === "date") {
    return `<label class="mini-status-field">${meta}<span class="mini-field-title"><b>${field.label}</b>${field.required ? "<em>必填</em>" : ""}</span><input class="mini-line-input" data-status-input data-field-id="${field.id}" type="date" value="${status.value || ""}" /></label>`;
  }
  if (field.type === "datetime") {
    return `<label class="mini-status-field">${meta}<span class="mini-field-title"><b>${field.label}</b>${field.required ? "<em>必填</em>" : ""}</span><input class="mini-line-input" data-status-input data-field-id="${field.id}" type="datetime-local" value="${status.value || ""}" /></label>`;
  }
  if (field.type === "image") {
    return `<div class="mini-status-field image-field">${meta}<span class="mini-field-title"><b>${field.label}</b><em>选填</em></span><button class="attach-button" data-action="mini-attach" data-field-id="${field.id}">${icon("camera", 18)}${status.value || "添加图片或拍照"}<small>${status.value ? "重新上传" : "支持多张"}</small></button></div>`;
  }
  return `<label class="mini-status-field">${meta}<span class="mini-field-title"><b>${field.label}</b>${field.required ? "<em>必填</em>" : ""}</span><input class="mini-line-input" data-status-input data-field-id="${field.id}" type="text" value="${status.value || ""}" placeholder="请输入${field.label}" /></label>`;
}

function renderMiniTaskDetail() {
  const task = getMiniTask(state.miniTaskId);
  const po = getPO(task.poId);
  const remaining = Math.max(0, (task.limit || 0) - (task.done || 0));
  return `
    <header class="mini-detail-header"><button data-action="mini-back" aria-label="返回">${icon("back", 19)}</button><span>${po.batch} · ${task.stageLabel}</span><button aria-label="更多">${icon("dots", 19)}</button></header>
    <div class="mini-po-identity">
      ${customerMark(po)}
      <span>PO ${po.poNumber} · ${po.batch}</span>
      <h2>${po.descriptionZh}</h2>
      <p>${po.style} · ${po.color} · ${po.destination} · ${formatNumber(po.quantity)} 件</p>
      <p>${po.shipDate.slice(5)} 出货 · ${po.freight}</p>
    </div>
    <div class="quantity-gate">
      <span>本节点可处理</span><strong>${formatNumber(task.limit)}</strong><small>上游已放行 ${formatNumber(task.limit)} 件</small>
      <div><i style="--fill:${task.limit ? Math.min(100, task.done / task.limit * 100) : 0}%"></i></div>
      <p><span>已放行 ${formatNumber(task.done)}</span><span>尚未完成 ${formatNumber(remaining)}</span></p>
    </div>
    <section class="mini-update-form">
      <div class="mini-section-label"><span>${task.stageLabel} · 全部状态</span><small>${task.fields.length} 项，可任意顺序更新</small></div>
      <div class="mini-status-fields">${task.fields.map((field) => renderMiniField(po, field, task)).join("")}</div>
      <div class="quantity-preview" data-qty-preview><span>本次数量提交后</span><strong>${formatNumber(task.done)}</strong><small>超过订单数量时会再次确认</small></div>
      <label class="mini-note"><span>本次更新备注 <small>选填，会进入更新明细</small></span><textarea data-mini-note rows="2" placeholder="记录异常、数量差异或处理说明"></textarea></label>
      <p class="form-error" data-qty-error role="alert"></p>
      <button class="mini-primary" data-action="mini-submit" data-task-id="${task.id}">保存本次更新</button>
      <button class="correction-link" data-action="show-correction">发现历史数据有误？申请更正</button>
    </section>
  `;
}

function renderMiniSearch() {
  const isAdmin = getMiniRole(state.miniRole).roleKey === "administrator";
  return `
    <header class="mini-header compact"><div><span>${isAdmin ? "全部客户范围" : "只读查询"}</span><h2>${isAdmin ? "全部 PO" : "PO 查询"}</h2></div></header>
    <div class="mini-search-box">${icon("search", 17)}<input placeholder="批号 / PO号 / 客户" aria-label="搜索 PO" /></div>
    <div class="mini-filter-scroll"><button class="is-active">全部</button><button>生产中</button><button>临期</button><button>已完成</button></div>
    <section class="mini-result-list">
      ${purchaseOrders.filter((po) => po.state !== "cancelled").slice(0, 6).map((po) => `<button data-action="mini-task" data-po-id="${po.id}"><span class="batch-code">${po.batch}</span><span>${customerMark(po, true)}<small>${po.poNumber} · ${po.currentStage}</small></span>${statePill(po.state, po.stateLabel)}${icon("arrow", 15)}</button>`).join("")}
    </section>
  `;
}

function renderMiniProfile() {
  const role = getMiniRole(state.miniRole);
  const isAdmin = role.roleKey === "administrator";
  const taskCount = getMiniTasksForRole(state.miniRole).length;
  return `
    <header class="mini-profile-head"><span class="large-avatar">${role.initials}</span><div><h2>${role.name}</h2><p>${role.responsibility} · ${role.roleKey}</p></div></header>
    <section class="mini-profile-stats"><div><strong>${isAdmin ? 42 : 18}</strong><span>${isAdmin ? "生产中 PO" : "本月完成"}</span></div><div><strong>${taskCount}</strong><span>待处理任务</span></div></section>
    <section class="mini-menu">
      <button>${icon("progress")}我的更新记录${icon("arrow", 15)}</button>
      <button>${icon("bell")}消息与提醒<span>3</span>${icon("arrow", 15)}</button>
      <button>${icon("user")}角色与权限${icon("arrow", 15)}</button>
      ${isAdmin ? `<button data-action="open-export">${icon("export")}导出客户进度${icon("arrow", 15)}</button>` : ""}
    </section>
  `;
}

function renderMiniNav() {
  const tabs = getMiniRole(state.miniRole).roleKey === "administrator"
    ? [["tasks", "异常", "alert"], ["all", "全部PO", "grid"], ["me", "我的", "user"]]
    : [["tasks", "待办", "check"], ["search", "PO查询", "search"], ["me", "我的", "user"]];
  return `<nav class="mini-nav">${tabs.map(([key, label, iconName]) => `<button class="${state.miniTab === key ? "is-active" : ""}" data-action="mini-tab" data-tab="${key}">${icon(iconName, 19)}<span>${label}</span></button>`).join("")}</nav>`;
}

function renderOverlay() {
  if (!state.overlay) return "";
  const { type } = state.overlay;
  if (type === "import") return renderImportModal();
  if (type === "po") return renderPODrawer();
  if (type === "progress") return renderProgressDrawer();
  if (type === "export") return renderExportDrawer();
  if (type === "comments") return renderCommentsModal();
  if (type === "correction") return renderCorrectionModal();
  return "";
}

function overlayClose() {
  return `<button class="overlay-close" data-action="close-overlay" aria-label="关闭">${icon("close", 19)}</button>`;
}

function renderImportModal() {
  const step = state.overlay.step || "summary";
  if (step === "review") return renderImportReview();
  return `
    <div class="overlay-backdrop" data-action="close-overlay"></div>
    <section class="modal import-modal" role="dialog" aria-modal="true" aria-labelledby="import-title">
      ${overlayClose()}
      <header class="modal-heading"><span class="eyebrow">IMPORT / 5 FILES</span><h2 id="import-title">导入 PO</h2><p>系统已经完成识别，只需要处理有问题的文件。</p></header>
      <div class="import-summary"><div><strong>5</strong><span>已上传</span></div><div><strong>1</strong><span>待核对</span></div><div><strong>1</strong><span>重复文件</span></div><div><strong>1</strong><span>识别失败</span></div></div>
      <div class="import-list">
        ${importFiles.map((file) => `<div class="import-row"><span class="file-glyph">${file.name.endsWith("xlsx") ? "XLS" : "PDF"}</span><div><b>${file.name}</b><small>${file.customer} · ${file.detail}</small></div><span class="import-result result-${file.result}">${file.label}</span>${file.result === "review" ? `<button class="text-button" data-action="import-review">核对${icon("arrow", 14)}</button>` : ""}</div>`).join("")}
      </div>
      <footer class="modal-footer"><button class="secondary-button">${icon("upload", 16)}继续添加文件</button><div><span>1 个文件需要人工处理</span><button class="primary-button" data-action="import-review">开始核对</button></div></footer>
    </section>
  `;
}

function renderImportReview() {
  return `
    <div class="overlay-backdrop" data-action="close-overlay"></div>
    <section class="modal import-review-modal" role="dialog" aria-modal="true" aria-labelledby="review-title">
      ${overlayClose()}
      <header class="review-header"><div><span class="eyebrow">2 / 2 · URBAN OUTFITTERS</span><h2 id="review-title">核对关键字段</h2></div><span class="review-warning">${icon("alert", 15)}1 个字段需要确认</span></header>
      <div class="review-split">
        <div class="document-preview">
          <div class="document-toolbar"><span>UR PO.pdf</span><span>第 1 / 2 页 · 82%</span></div>
          <div class="paper-sheet">
            <span class="fake-logo">URBAN<br/>OUTFITTERS</span>
            <div class="fake-lines"><i></i><i></i><i></i><i></i></div>
            <div class="fake-po-line"><b>PURCHASE ORDER #</b><span>4500831267</span></div>
            <div class="fake-doc-grid"><span>ORDER DATE<br/><b>07/05/2026</b></span><span class="is-highlight">SHIP DATE<br/><b>08/15/2026 ?</b></span><span>SHIP VIA<br/><b>AIR</b></span></div>
            <div class="fake-description">LOOM ZIP THRU LOOSE KNIT</div>
            <div class="fake-table"><i></i><i></i><i></i><i></i><i></i><i></i></div>
          </div>
        </div>
        <form class="review-fields">
          <label><span>客户</span><input value="Urban Outfitters" /><small>已自动识别</small></label>
          <label><span>PO号</span><input value="4500831267" /><small>已自动识别</small></label>
          <label><span>款式描述</span><input value="LOOM ZIP THRU LOOSE KNIT" /><small>中文：宽松拉链针织衫</small></label>
          <label><span>订单数量</span><input value="450" /><small>表格最后一行 Total Units</small></label>
          <label class="needs-review"><span>出货日期 ${icon("alert", 13)}</span><input type="date" value="2026-08-15" /><small>页眉文字较模糊，请与原文确认</small></label>
          <div class="collapsed-fields">其他 7 个字段已通过校验 <button type="button">展开查看</button></div>
        </form>
      </div>
      <footer class="modal-footer sticky"><button class="secondary-button" data-action="import-back">返回导入结果</button><div><span>确认后将生成批号 K1093</span><button class="primary-button" data-action="import-confirm">确认并生成 PO</button></div></footer>
    </section>
  `;
}

function renderPODrawer() {
  const po = getPO(state.overlay.poId);
  return `
    <div class="overlay-backdrop" data-action="close-overlay"></div>
    <aside class="drawer po-drawer" role="dialog" aria-modal="true" aria-labelledby="po-title">
      ${overlayClose()}
      <header class="po-drawer-head"><span class="batch-stamp">${po.batch}</span><div>${customerMark(po)}<span>PO ${po.poNumber}</span><h2 id="po-title">${po.descriptionZh}</h2><p>${po.style} · ${po.color} · ${po.destination}</p></div>${statePill(po.state, po.stateLabel)}</header>
      <div class="po-facts"><div><span>订单数量</span><strong>${formatNumber(po.quantity)}<small> 件</small></strong></div><div><span>出货日期</span><strong>${po.shipDate.slice(5)}<small> 2026</small></strong></div><div><span>当前负责人</span><strong>${po.owner}</strong></div><div><span>运输方式</span><strong>${po.freight}</strong></div></div>
      <nav class="drawer-tabs">${[["progress", "生产进度"], ["data", "PO资料"], ["files", "文件版本"], ["log", "操作记录"]].map(([key, label]) => `<button class="${state.poTab === key ? "is-active" : ""}" data-action="po-tab" data-tab="${key}">${label}</button>`).join("")}</nav>
      <div class="drawer-body">${renderPOTab(po)}</div>
      <footer class="drawer-footer"><button class="secondary-button">${icon("download", 16)}下载原文件</button><div><button class="danger-link">取消 PO</button><button class="primary-button">修改 PO</button></div></footer>
    </aside>
  `;
}

function renderPOTab(po) {
  if (state.poTab === "data") {
    return `<div class="detail-grid">${[["客户", `${getCustomer(po)?.code} · ${po.customer}`], ["PO号", po.poNumber], ["客款号", po.style], ["颜色", po.color], ["订单日期", po.orderDate], ["出货日期", po.shipDate], ["出货方式", po.freight], ["目的国家", po.destination], ["款式原文", po.description], ["中文描述", po.descriptionZh]].map(([label, value]) => `<div><span>${label}</span><b>${value}</b></div>`).join("")}</div><button class="change-date-card">${icon("calendar")}<span><b>快捷修改出货日期</b><small>修改原因和前后值将进入日志</small></span>${icon("arrow", 16)}</button>`;
  }
  if (state.poTab === "files") {
    return `<div class="version-list">${po.files.map((file, index) => `<article><span class="version-node"></span><div><span>${file.version}</span><b>${file.name}</b><small>${file.note}</small><time>${index === 0 ? "当前版本" : "历史版本"}</time></div><button class="icon-button">${icon("download", 16)}</button></article>`).join("")}</div>`;
  }
  if (state.poTab === "log") {
    return `<div class="po-log">${activities.filter((item) => item.target === po.batch).map((item) => `<article><time>${item.time}</time><span></span><div><b>${item.actor} · ${item.action}</b><p>${item.value}</p><small>来源：${item.actor === "Jeven" ? "管理员网页" : "微信小程序"}</small></div></article>`).join("") || '<div class="empty-state">暂无新的操作记录。</div>'}</div>`;
  }
  return `<div class="flow-summary"><span>当前进度描述</span><p>${progressSummary(po)}</p></div><div class="vertical-flow">${workflow.map((item, index) => {
    const stage = po.stages[item.id];
    return `<button class="flow-node node-${stage.state}" data-action="open-progress" data-po-id="${po.id}" data-stage-id="${item.id}"><span class="flow-line"></span><span class="flow-order">${String(index + 1).padStart(2, "0")}</span><div><span>${item.label}</span><b>${stage.process || progressText(stage)}</b><small>${item.owner} · ${stage.updated}</small></div>${workflowStatus(stage)}${icon("arrow", 16)}</button>`;
  }).join("")}</div>`;
}

function renderProgressDrawer() {
  const po = getPO(state.overlay.poId);
  const def = workflow.find((item) => item.id === state.overlay.stageId);
  const stage = po.stages[def.id];
  const focusedField = def.fields.find((field) => field.id === state.overlay.fieldId);
  const historyFields = focusedField ? [focusedField] : def.fields;
  const history = historyFields.flatMap((field) => getStatusValue(po, field.id).history.map((event) => ({ ...event, field })))
    .sort((a, b) => String(b.at).localeCompare(String(a.at)));
  return `
    <div class="overlay-backdrop" data-action="close-overlay"></div>
    <aside class="drawer progress-drawer" role="dialog" aria-modal="true" aria-labelledby="progress-title">
      ${overlayClose()}
      <header class="drawer-simple-head"><span>${po.batch} · ${getCustomer(po)?.code} · ${po.customer}</span><h2 id="progress-title">${focusedField?.label || `${def.label}全部状态`}</h2><p>${def.fields.length} 个小状态 · 负责人：${stage.state === "locked" ? "未分配" : def.owner}</p></header>
      <div class="drawer-body">
        <div class="stage-quantity"><div><span>累计完成</span><strong>${stage.done == null ? "--" : formatNumber(stage.done)}</strong></div><div><span>上游放行</span><strong>${formatNumber(stage.limit)}</strong></div><div><span>订单数量</span><strong>${formatNumber(po.quantity)}</strong></div></div>
        <div class="stage-bar"><i style="--fill:${stage.done && stage.limit ? Math.min(100, stage.done / stage.limit * 100) : 0}%"></i></div>
        <section class="field-status detailed"><h3>全部小状态</h3>${def.fields.map((field) => {
          const status = getStatusValue(po, field.id);
          return `<button class="${focusedField?.id === field.id ? "is-focused" : ""}" data-action="open-progress" data-po-id="${po.id}" data-stage-id="${def.id}" data-field-id="${field.id}"><span><i class="field-type-mini type-${field.type}">${fieldTypeLabel(field)}</i>${field.label}</span><b>${formatStatusValue(field, status)}</b><small>${status.actor ? `${status.actor} · ${status.updatedAt}` : "暂无更新"}</small></button>`;
        }).join("")}</section>
        <section class="stage-history"><h3>${focusedField ? `${focusedField.label} · 更新记录` : "节点更新记录"}</h3>${history.length ? history.map((event) => `<article><span class="avatar small">${event.actor?.slice(0, 1) || "-"}</span><div><b>${event.actor} 更新${event.field.label}</b><p>${formatEventValue(event.oldValue)} → ${formatEventValue(event.newValue)}</p><small>${event.at} · ${event.note || "微信小程序"}</small></div></article>`).join("") : '<div class="empty-state">这个状态还没有更新记录。</div>'}</section>
        ${stage.state === "locked" ? `<div class="locked-explainer">${icon("lock")}<div><b>节点尚未解锁</b><p>上游完成并放行数量后，这里会自动变为可处理。</p></div></div>` : ""}
      </div>
    </aside>
  `;
}

function renderExportDrawer() {
  const preview = state.overlay.step === "preview";
  const template = getSelectedTemplate();
  const selectedPOs = state.selectedPOIds.map(getPO).filter(Boolean);
  return `
    <div class="overlay-backdrop" data-action="close-overlay"></div>
    <aside class="drawer export-drawer" role="dialog" aria-modal="true" aria-labelledby="export-title">
      ${overlayClose()}
      <header class="drawer-simple-head"><span>DOCUMENT / ${template.category.toUpperCase()}</span><h2 id="export-title">${preview ? template.title : "生成设置"}</h2><p>${preview ? `${selectedPOs.length} 个 PO · 数据快照 2026-08-01 16:24` : `${template.title} · ${selectedPOs.length} 个已选 PO`}</p></header>
      <div class="drawer-body">
        ${preview ? renderExportPreview() : renderExportConfig()}
      </div>
      <footer class="drawer-footer"><button class="secondary-button" data-action="${preview ? "export-back" : "close-overlay"}">${preview ? "返回设置" : "取消"}</button><button class="primary-button" data-action="${preview ? "export-finish" : "export-preview"}">${preview ? `${icon(template.available ? "download" : "note", 16)}${template.available ? `生成 ${template.format.split(" ")[0]}` : "保存生成方案"}` : `预览文件${icon("arrow", 15)}`}</button></footer>
    </aside>
  `;
}

function renderExportConfig() {
  const template = getSelectedTemplate();
  const selectedPOs = state.selectedPOIds.map(getPO).filter(Boolean);
  const validation = validateDocumentSelection(template, selectedPOs);
  return `
    <div class="export-config">
      <label><span>文件类型</span><button class="selected-option"><span class="file-glyph">${template.format.slice(0, 3)}</span><span><b>${template.title}</b><small>${template.description}</small></span>${icon("check", 17)}</button></label>
      <label><span>数据范围</span><select><option>文件生成页面已选 · ${selectedPOs.length} 个 PO</option></select></label>
      <label><span>Comments 历史</span><div class="option-grid"><button class="is-active">最近 3 轮<small>推荐</small></button><button>全部历史<small>共 7 轮</small></button></div></label>
      <label class="toggle-row"><span><b>包含产品图片</b><small>没有图片的 PO 保持空白</small></span><input type="checkbox" checked /><i></i></label>
      <label class="toggle-row"><span><b>保留客户代码与名称</b><small>所有工作表都写入客户身份</small></span><input type="checkbox" checked /><i></i></label>
      <div class="export-info">${icon(validation.valid ? "check" : "alert", 17)}<span><b>${validation.message}</b>${template.id === "internal-progress" ? " 将生成完整进度与更新明细两个工作表。" : ""}</span></div>
    </div>
  `;
}

function renderExportPreview() {
  const template = getSelectedTemplate();
  const selectedPOs = state.selectedPOIds.map(getPO).filter(Boolean);
  if (!template.available) {
    return `<div class="reserved-preview"><span>${icon("note", 25)}</span><h3>${template.title}已预留</h3><p>当前已定义适用 PO 状态、客户隔离、必填数据和输出格式。接入正式模板后可直接启用生成。</p><div>${template.requiredFields.map((field) => `<span>${icon("check", 12)}${field}</span>`).join("")}</div></div>`;
  }
  if (template.id === "internal-progress") return renderInternalProgressPreview(selectedPOs);
  if (template.id === "source-po") {
    return `<div class="preview-summary"><span class="file-glyph large">ZIP</span><div><b>Source_PO_2026-08-01.zip</b><small>${selectedPOs.length} 个 PO · 按客户建立文件夹</small></div><span class="ready-label">可以生成</span></div><div class="source-file-preview">${customers.map((customer) => {
      const files = selectedPOs.filter((po) => po.customerId === customer.id).flatMap((po) => po.files);
      return files.length ? `<section><b>${customer.code}_${customer.name}/</b>${files.map((file) => `<span>${icon("file", 13)}${file.name}</span>`).join("")}</section>` : "";
    }).join("")}</div>`;
  }
  return `
    <div class="preview-summary"><span class="file-glyph large">XLS</span><div><b>Customer_Progress_2026-08-01.xlsx</b><small>${selectedPOs.length} 个 PO · 3 轮 Comments · 包含图片</small></div><span class="ready-label">可以生成</span></div>
    <div class="excel-preview">
      <div class="excel-head"><span>Batch</span><span>Customer / PO</span><span>Qty</span><span>Current progress</span><span>Comments 07-25</span><span>Comments 08-01 #2</span></div>
      ${selectedPOs.slice(0, 4).map((po) => `<div class="excel-row"><b>${po.batch}</b><span>${getCustomer(po)?.code} · ${po.customer}<small>${po.poNumber}</small></span><span>${po.quantity}</span><p>${progressSummary(po)}</p><span>${po.comments.at(-1)?.text || "--"}</span><span class="blank-comment">Waiting for customer</span></div>`).join("")}
    </div>
    <div class="preview-checks"><span>${icon("check", 14)}${selectedPOs.length} 个 PO 匹配成功</span><span>${icon("check", 14)}客户范围已锁定</span><span>${icon("check", 14)}Comments 历史完整</span></div>
  `;
}

function renderInternalProgressPreview(selectedPOs) {
  const progressRows = buildProgressExportRows(selectedPOs, customers, workflow);
  const eventRows = buildUpdateEventRows(selectedPOs, customers, workflow);
  const statusColumns = workflow.flatMap((stage) => stage.fields.map((field) => ({ key: `${stage.id}.${field.id}`, label: `${stage.label} / ${field.label}` })));
  return `
    <div class="preview-summary"><span class="file-glyph large">XLS</span><div><b>Internal_Progress_2026-08-01.xlsx</b><small>${selectedPOs.length} 个 PO · ${new Set(selectedPOs.map((po) => po.customerId)).size} 个客户 · 2 个工作表</small></div><span class="ready-label">可以生成</span></div>
    <nav class="workbook-tabs"><button class="${state.exportSheet === "progress" ? "is-active" : ""}" data-action="export-sheet" data-sheet="progress">完整进度 <span>${progressRows.length}</span></button><button class="${state.exportSheet === "events" ? "is-active" : ""}" data-action="export-sheet" data-sheet="events">更新明细 <span>${eventRows.length}</span></button></nav>
    ${state.exportSheet === "progress" ? `<div class="workbook-preview"><table class="workbook-table"><thead><tr><th>客户代码</th><th>客户名称</th><th>批号</th><th>PO号</th><th>款号</th><th>数量</th>${statusColumns.map((column) => `<th>${column.label}</th>`).join("")}</tr></thead><tbody>${progressRows.map((row) => `<tr><td><b>${row.customerCode}</b></td><td>${row.customerName}</td><td>${row.batch}</td><td>${row.poNumber}</td><td>${row.style}</td><td>${row.quantity}</td>${statusColumns.map((column) => `<td>${row[column.key] || "--"}</td>`).join("")}</tr>`).join("")}</tbody></table></div>` : `<div class="workbook-preview"><table class="workbook-table event-table"><thead><tr><th>客户</th><th>批号 / PO</th><th>角色</th><th>小状态</th><th>原值</th><th>新值</th><th>操作人</th><th>更新时间</th><th>备注</th></tr></thead><tbody>${eventRows.map((row) => `<tr><td><b>${row.customerCode}</b><small>${row.customerName}</small></td><td>${row.batch}<small>${row.poNumber}</small></td><td>${row.stage}</td><td>${row.field}</td><td>${formatEventValue(row.oldValue)}</td><td>${formatEventValue(row.newValue)}</td><td>${row.actor}</td><td>${row.updatedAt}</td><td>${row.note || "--"}</td></tr>`).join("")}</tbody></table></div>`}
    <div class="preview-checks"><span>${icon("check", 14)}全部 ${statusColumns.length} 个小状态已展开</span><span>${icon("check", 14)}客户代码与名称已保留</span><span>${icon("check", 14)}更新事件可追溯</span></div>
  `;
}

function renderCommentsModal() {
  return `
    <div class="overlay-backdrop" data-action="close-overlay"></div>
    <section class="modal comments-modal" role="dialog" aria-modal="true" aria-labelledby="comments-title">
      ${overlayClose()}
      <header class="modal-heading"><span class="eyebrow">COMMENTS ROUND TRIP</span><h2 id="comments-title">导入客户 Comments</h2><p>系统按隐藏 PO 标识匹配，不依赖 Excel 行号。</p></header>
      <div class="comment-file"><span class="file-glyph large">XLS</span><div><b>Wallis_Progress_Returned_2026-08-01.xlsx</b><small>导出批次 EX-260801-03 · 28 行</small></div><span class="ready-label">已识别</span></div>
      <div class="comments-summary"><div><strong>28</strong><span>成功匹配</span></div><div><strong>12</strong><span>新增 Comments</span></div><div><strong>15</strong><span>没有变化</span></div><div class="has-warning"><strong>1</strong><span>历史被修改</span></div></div>
      <div class="comment-change"><span>${icon("alert", 16)}</span><div><b>K1087 的历史 Comments 被客户修改</b><p>原内容：Need updated packing status next week.</p><p>新内容：Need updated packing status by Friday.</p></div><button>作为新记录保存</button></div>
      <footer class="modal-footer"><button class="secondary-button" data-action="close-overlay">取消</button><div><span>确认后不会覆盖历史内容</span><button class="primary-button" data-action="comments-confirm">导入 12 条 Comments</button></div></footer>
    </section>
  `;
}

function renderCorrectionModal() {
  return `
    <div class="overlay-backdrop" data-action="close-overlay"></div>
    <section class="modal correction-modal" role="dialog" aria-modal="true" aria-labelledby="correction-title">${overlayClose()}<header class="modal-heading"><span class="eyebrow">CORRECTION REQUEST</span><h2 id="correction-title">申请更正</h2><p>原始更新不会删除，Jeven 审批后将追加更正记录。</p></header><label class="modal-textarea"><span>更正原因</span><textarea rows="4" placeholder="说明哪次更新有误，以及正确数量"></textarea></label><footer class="modal-footer"><button class="secondary-button" data-action="close-overlay">取消</button><button class="primary-button" data-action="correction-confirm">提交申请</button></footer></section>
  `;
}

function showToast(message) {
  const toast = document.createElement("div");
  toast.className = "toast";
  toast.innerHTML = `${icon("check", 16)}<span>${message}</span>`;
  toastRegion.append(toast);
  setTimeout(() => toast.classList.add("is-visible"), 10);
  setTimeout(() => {
    toast.classList.remove("is-visible");
    setTimeout(() => toast.remove(), 250);
  }, 2600);
}

function render() {
  app.innerHTML = state.mode === "admin" ? renderAdmin() : renderMini();
  if (state.overlay) {
    window.requestAnimationFrame(() => app.querySelector(".overlay-close")?.focus());
  }
}

app.addEventListener("click", (event) => {
  const target = event.target.closest("[data-action]");
  if (!target) return;
  const action = target.dataset.action;

  if (action === "navigate") {
    state.view = target.dataset.view;
    state.overlay = null;
    window.history.replaceState(null, "", `#${state.view}`);
  } else if (action === "set-mode") {
    state.mode = target.dataset.mode;
    state.overlay = null;
    state.miniTaskId = null;
    window.history.replaceState(null, "", state.mode === "mini" ? "#mini" : `#${state.view}`);
  } else if (action === "priority-filter") {
    state.priorityFilter = target.dataset.filter;
  } else if (action === "po-filter") {
    state.poFilter = target.dataset.filter;
  } else if (action === "progress-mode") {
    state.progressMode = target.dataset.mode;
  } else if (action === "open-import") {
    state.overlay = { type: "import", step: "summary" };
  } else if (action === "import-review") {
    state.overlay = { type: "import", step: "review" };
  } else if (action === "import-back") {
    state.overlay = { type: "import", step: "summary" };
  } else if (action === "import-confirm") {
    state.overlay = null;
    showToast("PO 已确认，批号 K1093 已生成");
  } else if (action === "open-po") {
    state.poTab = "progress";
    state.overlay = { type: "po", poId: target.dataset.poId };
  } else if (action === "po-tab") {
    state.poTab = target.dataset.tab;
  } else if (action === "open-progress") {
    state.overlay = { type: "progress", poId: target.dataset.poId, stageId: target.dataset.stageId, fieldId: target.dataset.fieldId || null };
  } else if (action === "goto-generation") {
    state.mode = "admin";
    state.view = "exports";
    state.selectedTemplateId = target.dataset.templateId || "internal-progress";
    state.fileCategory = "progress";
    state.overlay = null;
    window.history.replaceState(null, "", "#exports");
  } else if (action === "file-category") {
    state.fileCategory = target.dataset.category;
    if (state.fileCategory !== "all") {
      state.selectedTemplateId = documentTemplates.find((template) => template.category === state.fileCategory)?.id || state.selectedTemplateId;
    }
  } else if (action === "select-template") {
    state.selectedTemplateId = target.dataset.templateId;
  } else if (action === "reset-generation-filters") {
    state.generationFilters = { customerId: "all", dateType: "shipDate", dateFrom: "2026-08-01", dateTo: "2026-09-30", poState: "all", currentStage: "all", statusCompletion: "all", owner: "all", query: "" };
  } else if (action === "toggle-generation-po") {
    const poId = target.dataset.poId;
    state.selectedPOIds = state.selectedPOIds.includes(poId) ? state.selectedPOIds.filter((id) => id !== poId) : [...state.selectedPOIds, poId];
  } else if (action === "select-generation-results") {
    const ids = generationRecords(getSelectedTemplate()).map((po) => po.id);
    state.selectedPOIds = [...new Set([...state.selectedPOIds, ...ids])];
  } else if (action === "clear-generation-selection") {
    state.selectedPOIds = [];
  } else if (action === "generation-preview") {
    state.exportSheet = "progress";
    state.overlay = { type: "export", step: "preview" };
  } else if (action === "export-sheet") {
    state.exportSheet = target.dataset.sheet;
  } else if (action === "open-export") {
    if (state.mode === "mini") {
      state.selectedTemplateId = "customer-progress";
      state.selectedPOIds = ["po-1087"];
    }
    state.overlay = { type: "export", step: "config" };
  } else if (action === "export-preview") {
    state.overlay = { type: "export", step: "preview" };
  } else if (action === "export-back") {
    state.overlay = { type: "export", step: "config" };
  } else if (action === "export-finish") {
    const template = getSelectedTemplate();
    state.overlay = null;
    showToast(template.available ? `${template.title}已生成并进入记录` : `${template.title}生成方案已保存`);
  } else if (action === "comments-import") {
    state.overlay = { type: "comments" };
  } else if (action === "comments-confirm") {
    state.overlay = null;
    showToast("12 条 Comments 已保存为新的历史记录");
  } else if (action === "close-overlay") {
    if (target.classList.contains("overlay-backdrop") || target.classList.contains("overlay-close") || target.closest(".overlay-close") || target.matches("[data-action='close-overlay']")) state.overlay = null;
  } else if (action === "mini-role") {
    state.miniRole = target.dataset.role;
    state.miniTab = "tasks";
    state.miniTaskId = null;
  } else if (action === "mini-tab") {
    state.miniTab = target.dataset.tab;
  } else if (action === "mini-task") {
    state.miniTaskId = target.dataset.taskId;
  } else if (action === "mini-back") {
    state.miniTaskId = null;
  } else if (action === "mini-submit") {
    submitMiniUpdate(target.dataset.taskId);
    return;
  } else if (action === "mini-attach") {
    attachMiniImage(target.dataset.fieldId);
    return;
  } else if (action === "show-correction") {
    state.overlay = { type: "correction" };
  } else if (action === "correction-confirm") {
    state.overlay = null;
    showToast("更正申请已提交给 Jeven");
  }
  render();
});

app.addEventListener("change", (event) => {
  if (event.target.matches("[data-action='customer-filter']")) {
    state.customerFilter = event.target.value;
    render();
  } else if (event.target.matches("[data-generation-filter]")) {
    state.generationFilters[event.target.dataset.generationFilter] = event.target.value;
    render();
  }
});

app.addEventListener("submit", (event) => {
  if (!event.target.matches("[data-action='search-form']")) return;
  event.preventDefault();
  state.search = new FormData(event.target).get("q")?.trim() || "";
  state.view = "pos";
  render();
});

app.addEventListener("input", (event) => {
  if (!event.target.matches("[data-qty-input]")) return;
  const task = getMiniTask(state.miniTaskId);
  const added = Number(event.target.value || 0);
  const po = getPO(task.poId);
  const status = getStatusValue(po, event.target.dataset.fieldId);
  const current = Number(status.value || 0);
  const result = validateQuantityUpdate({ current, upstreamLimit: task.limit, addition: added });
  const total = current + Math.max(0, added);
  const preview = app.querySelector("[data-qty-preview]");
  const error = app.querySelector("[data-qty-error]");
  preview.querySelector("strong").textContent = formatNumber(total);
  preview.classList.toggle("is-over", result.code === "UPSTREAM_LIMIT");
  error.textContent = result.code === "UPSTREAM_LIMIT" ? result.message : "";
});

function attachMiniImage(fieldId) {
  const task = getMiniTask(state.miniTaskId);
  const po = getPO(task.poId);
  const status = getStatusValue(po, fieldId);
  const oldValue = status.value;
  status.value = "现场图片 1 张";
  status.completed = true;
  status.actor = getMiniRole(state.miniRole).name;
  status.updatedAt = "刚刚";
  status.history.push({ at: "08-01 16:24", actor: status.actor, oldValue, newValue: status.value, note: "小程序上传现场图片" });
  po.latestUpdatedAt = "2026-08-01";
  render();
  showToast("图片已加入本次进度记录");
}

function submitMiniUpdate(taskId) {
  const task = getMiniTask(taskId);
  const po = getPO(task.poId);
  const error = app.querySelector("[data-qty-error]");
  const note = app.querySelector("[data-mini-note]")?.value.trim() || "";
  const changes = [];

  for (const field of task.fields) {
    if (field.type === "image") continue;
    const input = app.querySelector(`[data-status-input][data-field-id="${field.id}"]`);
    const status = getStatusValue(po, field.id);
    let nextValue = field.type === "boolean" ? input.checked : input.value.trim();
    if (field.type === "number" && input.dataset.numberMode === "addition") {
      if (nextValue === "") continue;
      const result = validateQuantityUpdate({ current: Number(status.value || 0), upstreamLimit: task.limit, addition: Number(nextValue) });
      if (!result.valid) {
        error.textContent = result.message;
        input.focus();
        return;
      }
      nextValue = result.total;
      changes.push({ field, status, nextValue, quantityResult: result });
      continue;
    }
    if (field.type === "number") nextValue = nextValue === "" ? null : Number(nextValue);
    if (nextValue === status.value || (nextValue == null && status.value == null)) continue;
    changes.push({ field, status, nextValue });
  }

  if (!changes.length && !note) {
    error.textContent = "请至少更新一个状态或填写备注。";
    return;
  }
  if (!changes.length && note) {
    const field = task.fields[0];
    const status = getStatusValue(po, field.id);
    changes.push({ field, status, nextValue: status.value });
  }

  const actor = getMiniRole(state.miniRole).name;
  changes.forEach(({ field, status, nextValue, quantityResult }) => {
    const oldValue = status.value;
    status.value = nextValue;
    status.completed = field.type === "boolean" ? (field.booleanMode === "decision" || Boolean(nextValue)) : nextValue != null && nextValue !== "" && nextValue !== 0;
    status.actor = actor;
    status.updatedAt = "刚刚";
    status.note = note;
    status.history.push({ at: "08-01 16:24", actor, oldValue, newValue: nextValue, note: note || `${field.label}已更新` });
  });
  const releaseFields = task.fields.filter((field) => field.releaseGate);
  const requiredFields = task.fields.filter((field) => field.required);
  const prerequisitesComplete = requiredFields
    .filter((field) => !field.releaseGate)
    .every((field) => getStatusValue(po, field.id).completed);
  if (releaseFields.length && prerequisitesComplete) {
    task.done = Math.min(...releaseFields.map((field) => Number(getStatusValue(po, field.id).value || 0)));
  } else if (!releaseFields.length && requiredFields.every((field) => getStatusValue(po, field.id).completed)) {
    task.done = task.limit;
  }
  task.state = task.done >= task.limit ? "complete" : task.done > 0 ? "partial" : "ready";
  task.stateLabel = task.state === "complete" ? "已完成" : task.state === "partial" ? "部分完成" : "可处理";
  po.latestUpdatedAt = "2026-08-01";
  render();
  showToast(`${po.batch} 已保存 ${changes.length || 1} 项更新`);
}

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && state.overlay) {
    state.overlay = null;
    render();
  }
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k" && state.mode === "admin") {
    event.preventDefault();
    app.querySelector(".global-search input")?.focus();
  }
  if (event.key === "Tab" && state.overlay) {
    const overlay = app.querySelector(".modal, .drawer");
    const focusable = [...(overlay?.querySelectorAll("button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled])") || [])]
      .filter((element) => element.offsetParent !== null);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }
});

window.addEventListener("hashchange", () => {
  const route = window.location.hash.replace("#", "");
  if (pageMeta[route]) {
    state.mode = "admin";
    state.view = route;
    render();
  } else if (route === "mini") {
    state.mode = "mini";
    state.overlay = null;
    state.miniTaskId = null;
    render();
  }
});

render();
