import { readFile, writeFile } from "node:fs/promises";

async function replaceOrThrow(path, before, after) {
  const source = await readFile(path, "utf8");
  if (!source.includes(before)) {
    throw new Error(`Expected source block was not found in ${path}`);
  }
  await writeFile(path, source.replace(before, after), "utf8");
}

await replaceOrThrow(
  "apps/web/src/main.ts",
  `import { ApiError, api } from "./api.js";
import {`,
  `import { ApiError, api } from "./api.js";
import {
  documentSelectionPage,
  selectAllDocumentResults,
  updateDocumentSelection,
} from "./document-selection.js";
import {`,
);

await replaceOrThrow(
  "apps/web/src/main.ts",
  `  progressFilters: ProgressExportFilters;
  documentFilters: Record<string, unknown>;
  selectedDocumentPurchaseOrderIds: Set<string>;`,
  `  progressFilters: ProgressExportFilters;
  documentFilters: Record<string, unknown>;
  documentSelectionPage: number;
  selectedDocumentPurchaseOrderIds: Set<string>;`,
);

await replaceOrThrow(
  "apps/web/src/main.ts",
  `  progressFilters: { bucket: "all" },
  documentFilters: {},
  selectedDocumentPurchaseOrderIds: new Set(),`,
  `  progressFilters: { bucket: "all" },
  documentFilters: {},
  documentSelectionPage: 1,
  selectedDocumentPurchaseOrderIds: new Set(),`,
);

const oldSelectionFunctions = `function documentSelectionList(items: readonly PurchaseOrder[]): string {
  if (items.length === 0) {
    return '<div class="document-selection-empty">应用筛选后，可在这里勾选需要生成文件的 PO。</div>';
  }
  return \`<div class="document-selection-head"><label><input type="checkbox" data-action="select-all-documents" checked /><span>全选当前 \${items.length} 张</span></label><small>可取消不需要导出的 PO</small></div><div class="document-selection-list">\${items
    .map(
      (po) =>
        \`<label><input type="checkbox" data-document-po-id="\${po.id}" \${state.selectedDocumentPurchaseOrderIds.has(po.id) ? "checked" : ""} />\${poImagePlaceholder("small")}<i>\${escapeHtml(po.customerCode)}</i><span><b>\${escapeHtml(po.poNumber)}</b><small>\${escapeHtml(po.batchNumber)} · \${escapeHtml(po.customerStyle)} · \${formatQuantity(po.orderedQuantity)} 件</small></span><time>\${formatDate(po.exFactoryDate)}</time></label>\`,
    )
    .join("")}</div>\`;
}

function updateDocumentSelectionSummary(): void {
  const selected = selectedDocumentPurchaseOrders();
  const quantity = selected.reduce((sum, po) => sum + po.orderedQuantity, 0);
  const summary = document.querySelector<HTMLElement>("#selection-summary");
  if (summary) {
    summary.innerHTML = \`<b>已勾选 \${selected.length} / \${state.purchaseOrders.length} 张 PO</b><span>合计 \${formatQuantity(quantity)} 件，涉及 \${new Set(selected.map((po) => po.customerId)).size} 个客户。</span>\`;
  }
  const selectAll = document.querySelector<HTMLInputElement>(
    "[data-action=select-all-documents]",
  );
  if (selectAll) {
    selectAll.checked =
      selected.length > 0 && selected.length === state.purchaseOrders.length;
    selectAll.indeterminate =
      selected.length > 0 && selected.length < state.purchaseOrders.length;
  }
}

function bindDocumentSelection(): void {
  document
    .querySelector<HTMLInputElement>("[data-action=select-all-documents]")
    ?.addEventListener("change", (event) => {
      const checked = (event.currentTarget as HTMLInputElement).checked;
      state.selectedDocumentPurchaseOrderIds = checked
        ? new Set(state.purchaseOrders.map(({ id }) => id))
        : new Set();
      document
        .querySelectorAll<HTMLInputElement>("[data-document-po-id]")
        .forEach((input) => {
          input.checked = checked;
        });
      updateDocumentSelectionSummary();
    });
  document
    .querySelectorAll<HTMLInputElement>("[data-document-po-id]")
    .forEach((input) => {
      input.addEventListener("change", () => {
        const id = input.dataset.documentPoId;
        if (!id) return;
        if (input.checked) state.selectedDocumentPurchaseOrderIds.add(id);
        else state.selectedDocumentPurchaseOrderIds.delete(id);
        updateDocumentSelectionSummary();
      });
    });
}`;

const newSelectionFunctions = `function currentDocumentSelectionPage() {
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
  return \`<div class="document-selection-head"><div class="document-selection-actions"><button class="button button-secondary" type="button" data-action="select-current-document-page">选择本页 \${page.items.length} 张</button><button class="button button-secondary" type="button" data-action="select-all-document-results">选择全部筛选结果 \${page.total} 张</button><button class="button button-ghost" type="button" data-action="clear-document-selection">清空选择</button></div><small>当前显示 \${page.from}–\${page.to} / \${page.total}，本页已选 \${selectedOnPage} 张</small></div><div class="document-selection-list">\${page.items
    .map(
      (po) =>
        \`<label><input type="checkbox" data-document-po-id="\${po.id}" \${state.selectedDocumentPurchaseOrderIds.has(po.id) ? "checked" : ""} />\${poImagePlaceholder("small")}<i>\${escapeHtml(po.customerCode)}</i><span><b>\${escapeHtml(po.poNumber)}</b><small>\${escapeHtml(po.batchNumber)} · \${escapeHtml(po.customerStyle)} · \${formatQuantity(po.orderedQuantity)} 件</small></span><time>\${formatDate(po.exFactoryDate)}</time></label>\`,
    )
    .join("")}</div><div class="document-selection-pagination"><button class="button button-ghost" type="button" data-action="previous-document-page" \${page.page === 1 ? "disabled" : ""}>上一页</button><span>第 \${page.page} / \${page.pageCount} 页</span><button class="button button-ghost" type="button" data-action="next-document-page" \${page.page === page.pageCount ? "disabled" : ""}>下一页</button></div>\`;
}

function updateDocumentSelectionSummary(): void {
  const selected = selectedDocumentPurchaseOrders();
  const quantity = selected.reduce((sum, po) => sum + po.orderedQuantity, 0);
  const summary = document.querySelector<HTMLElement>("#selection-summary");
  if (summary) {
    summary.innerHTML = \`<b>已勾选 \${selected.length} / \${state.purchaseOrders.length} 张筛选结果</b><span>合计 \${formatQuantity(quantity)} 件，涉及 \${new Set(selected.map((po) => po.customerId)).size} 个客户。</span>\`;
  }
}

function renderDocumentSelectionResults(): void {
  const selection = document.querySelector<HTMLElement>(
    "#document-selection",
  );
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
          scope.textContent = \`当前显示 \${page.from}–\${page.to} / \${page.total}，本页已选 \${selectedOnPage} 张\`;
        }
      });
    });
}`;

await replaceOrThrow(
  "apps/web/src/main.ts",
  oldSelectionFunctions,
  newSelectionFunctions,
);

await replaceOrThrow(
  "apps/web/src/main.ts",
  `  state.purchaseOrders = [];
  state.documentFilters = {};
  state.selectedDocumentPurchaseOrderIds = new Set();`,
  `  state.purchaseOrders = [];
  state.documentFilters = {};
  state.documentSelectionPage = 1;
  state.selectedDocumentPurchaseOrderIds = new Set();`,
);

await replaceOrThrow(
  "apps/web/src/main.ts",
  `        state.purchaseOrders = response.items;
        state.selectedDocumentPurchaseOrderIds = new Set(
          response.items.map(({ id }) => id),
        );
        state.documentFilters = {`,
  `        state.purchaseOrders = response.items;
        state.documentSelectionPage = 1;
        state.selectedDocumentPurchaseOrderIds = new Set();
        state.documentFilters = {`,
);

await replaceOrThrow(
  "apps/web/src/main.ts",
  `        const selection = document.querySelector<HTMLElement>(
          "#document-selection",
        );
        if (selection)
          selection.innerHTML = documentSelectionList(response.items);
        bindDocumentSelection();
        updateDocumentSelectionSummary();`,
  `        renderDocumentSelectionResults();`,
);
