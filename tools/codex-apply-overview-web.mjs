import { readFile, writeFile } from "node:fs/promises";

async function replaceOrThrow(path, before, after) {
  const source = await readFile(path, "utf8");
  if (!source.includes(before)) {
    throw new Error(`Expected source block was not found in ${path}`);
  }
  await writeFile(path, source.replace(before, after), "utf8");
}

await replaceOrThrow(
  "apps/web/src/types.ts",
  `export interface SourceFileRecord {`,
  `export interface OverviewSummary {
  asOfDate: string;
  metrics: {
    activePurchaseOrders: number;
    overduePurchaseOrders: number;
    readyTasks: number;
    urgentPurchaseOrders: number;
    waitingTasks: number;
  };
  customerDistribution: Array<{
    customerId: string;
    customerCode: string;
    customerName: string;
    purchaseOrderCount: number;
  }>;
  upcomingPurchaseOrders: Array<{
    id: string;
    customerId: string;
    customerCode: string;
    customerName: string;
    poNumber: string;
    batchNumber: string;
    customerStyle: string;
    orderedQuantity: number;
    exFactoryDate: string | null;
  }>;
}

export interface SourceFileRecord {`,
);

await replaceOrThrow(
  "apps/web/src/types.ts",
  `export interface ListResponse<T> {
  items: T[];
  nextCursor?: string | null;
}`,
  `export interface ListResponse<T> {
  items: T[];
  nextCursor?: string | null;
  total?: number;
}`,
);

await replaceOrThrow(
  "apps/web/src/api.ts",
  `  MissingTranslation,
  PurchaseOrder,`,
  `  MissingTranslation,
  OverviewSummary,
  PurchaseOrder,`,
);

await replaceOrThrow(
  "apps/web/src/api.ts",
  `  customers: () => request<ListResponse<Customer>>("/customers"),`,
  `  customers: () => request<ListResponse<Customer>>("/customers"),
  overview: () => request<OverviewSummary>("/overview"),`,
);

const oldOverview = `async function renderOverview(): Promise<void> {
  renderLoading("生产总览");
  const [poResponse, readyResponse, waitingResponse] = await Promise.all([
    api.purchaseOrders(buildQuery({ limit: 100 })),
    api.tasks(buildQuery({ scope: taskScope(), bucket: "ready", limit: 200 })),
    api.tasks(
      buildQuery({ scope: taskScope(), bucket: "waiting", limit: 200 }),
    ),
  ]);
  state.purchaseOrders = poResponse.items;
  const active = poResponse.items.filter((po) => po.state === "active");
  const urgent = active.filter((po) => daysUntil(po.exFactoryDate) <= 14);
  const overdue = active.filter((po) => daysUntil(po.exFactoryDate) < 0);
  const customers = new Map<string, number>();
  for (const po of active)
    customers.set(po.customerName, (customers.get(po.customerName) ?? 0) + 1);
  const customerBars = [...customers.entries()].sort((a, b) => b[1] - a[1]);
  const maxCustomer = Math.max(...customerBars.map(([, count]) => count), 1);
  workspace().innerHTML = \`
    \${pageHeading("01", "TODAY · 今日生产", "生产总览", "先处理异常与临近货期，再进入具体 PO。")}
    <section class="metric-grid reveal-group">
      <a href="#purchase-orders" class="metric-card"><span>生产中 PO</span><strong>\${active.length}</strong><small>当前有效订单</small><i>→</i></a>
      <a href="#progress" class="metric-card accent"><span>待处理节点</span><strong>\${readyResponse.items.length}</strong><small>已由上游放行</small><i>→</i></a>
      <a href="#progress" class="metric-card warning"><span>14 天内货期</span><strong>\${urgent.length}</strong><small>\${overdue.length ? \`\${overdue.length} 张已经逾期\` : "暂无逾期"}</small><i>→</i></a>
      <a href="#progress" class="metric-card"><span>等待节点</span><strong>\${waitingResponse.items.length}</strong><small>尚未由上游放行</small><i>→</i></a>
    </section>
    <section class="overview-grid">
      <article class="ledger-panel urgent-panel">
        <header><div><p>SHIPMENT RADAR</p><h2>近期货期</h2></div><a href="#purchase-orders">查看全部</a></header>
        <div class="urgent-list">
          \${
            urgent.length
              ? urgent
                  .sort((a, b) =>
                    (a.exFactoryDate ?? "9999-12-31").localeCompare(
                      b.exFactoryDate ?? "9999-12-31",
                    ),
                  )
                  .slice(0, 7)
                  .map((po) => {
                    const days = daysUntil(po.exFactoryDate);
                    return \`<button data-action="po-detail" data-id="\${po.id}" class="urgent-row">\${poImagePlaceholder("small")}<span class="date-block"><strong>\${formatDate(po.exFactoryDate, false)}</strong><small>\${days < 0 ? \`逾期 \${Math.abs(days)} 天\` : \`\${days} 天后\`}</small></span><span class="urgent-identity"><span class="customer-stamp">\${escapeHtml(po.customerCode)}</span><b>\${escapeHtml(po.batchNumber)} · \${escapeHtml(po.poNumber)}</b><small>\${escapeHtml(po.customerName)} · \${escapeHtml(po.customerStyle)}</small></span><strong>\${formatQuantity(po.orderedQuantity)}<small> 件</small></strong></button>\`;
                  })
                  .join("")
              : '<div class="empty-state"><b>近期没有到期 PO</b><span>未来 14 天的生产订单会显示在这里。</span></div>'
          }
        </div>
      </article>
      <article class="ledger-panel customer-panel">
        <header><div><p>CUSTOMER LOAD</p><h2>客户分布</h2></div><span>\${customerBars.length} 个客户</span></header>
        <div class="customer-bars">
          \${customerBars.length ? customerBars.map(([name, count], index) => \`<div><span>\${String(index + 1).padStart(2, "0")}</span><b>\${escapeHtml(name)}</b><i><span style="width:\${Math.round((count / maxCustomer) * 100)}%"></span></i><strong>\${count}</strong></div>\`).join("") : '<div class="empty-state"><b>暂无生产中 PO</b></div>'}
        </div>
      </article>
    </section>\`;
  bindPoDetailButtons();
}`;

const newOverview = `async function renderOverview(): Promise<void> {
  renderLoading("生产总览");
  const summary = await api.overview();
  const urgent = summary.upcomingPurchaseOrders;
  const customerBars = summary.customerDistribution;
  const maxCustomer = Math.max(
    ...customerBars.map(({ purchaseOrderCount }) => purchaseOrderCount),
    1,
  );
  workspace().innerHTML = \`
    \${pageHeading("01", "TODAY · 今日生产", "生产总览", "先处理异常与临近货期，再进入具体 PO。")}
    <section class="metric-grid reveal-group">
      <a href="#purchase-orders" class="metric-card"><span>生产中 PO</span><strong>\${summary.metrics.activePurchaseOrders}</strong><small>当前有效订单</small><i>→</i></a>
      <a href="#progress" class="metric-card accent"><span>待处理节点</span><strong>\${summary.metrics.readyTasks}</strong><small>已由上游放行</small><i>→</i></a>
      <a href="#progress" class="metric-card warning"><span>14 天内货期</span><strong>\${summary.metrics.urgentPurchaseOrders}</strong><small>\${summary.metrics.overduePurchaseOrders ? \`\${summary.metrics.overduePurchaseOrders} 张已经逾期\` : "暂无逾期"}</small><i>→</i></a>
      <a href="#progress" class="metric-card"><span>等待节点</span><strong>\${summary.metrics.waitingTasks}</strong><small>尚未由上游放行</small><i>→</i></a>
    </section>
    <section class="overview-grid">
      <article class="ledger-panel urgent-panel">
        <header><div><p>SHIPMENT RADAR</p><h2>近期货期</h2></div><a href="#purchase-orders">查看全部</a></header>
        <div class="urgent-list">
          \${
            urgent.length
              ? urgent
                  .map((po) => {
                    const days = daysUntil(po.exFactoryDate);
                    return \`<button data-action="po-detail" data-id="\${po.id}" class="urgent-row">\${poImagePlaceholder("small")}<span class="date-block"><strong>\${formatDate(po.exFactoryDate, false)}</strong><small>\${days < 0 ? \`逾期 \${Math.abs(days)} 天\` : \`\${days} 天后\`}</small></span><span class="urgent-identity"><span class="customer-stamp">\${escapeHtml(po.customerCode)}</span><b>\${escapeHtml(po.batchNumber)} · \${escapeHtml(po.poNumber)}</b><small>\${escapeHtml(po.customerName)} · \${escapeHtml(po.customerStyle)}</small></span><strong>\${formatQuantity(po.orderedQuantity)}<small> 件</small></strong></button>\`;
                  })
                  .join("")
              : '<div class="empty-state"><b>近期没有到期 PO</b><span>未来 14 天的生产订单会显示在这里。</span></div>'
          }
        </div>
      </article>
      <article class="ledger-panel customer-panel">
        <header><div><p>CUSTOMER LOAD</p><h2>客户分布</h2></div><span>\${customerBars.length} 个客户</span></header>
        <div class="customer-bars">
          \${customerBars.length ? customerBars.map(({ customerName, purchaseOrderCount }, index) => \`<div><span>\${String(index + 1).padStart(2, "0")}</span><b>\${escapeHtml(customerName)}</b><i><span style="width:\${Math.round((purchaseOrderCount / maxCustomer) * 100)}%"></span></i><strong>\${purchaseOrderCount}</strong></div>\`).join("") : '<div class="empty-state"><b>暂无生产中 PO</b></div>'}
        </div>
      </article>
    </section>\`;
  bindPoDetailButtons();
}`;

await replaceOrThrow("apps/web/src/main.ts", oldOverview, newOverview);
