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
  `export type PurchaseOrderState =
  | "draft"
  | "review"
  | "active"
  | "completed"
  | "cancelled";
`,
  `export type PurchaseOrderState =
  | "draft"
  | "review"
  | "active"
  | "completed"
  | "cancelled";

export type WorkflowTaskBucket = "ready" | "waiting" | "completed" | "all";

export interface ProgressExportFilters {
  bucket: WorkflowTaskBucket;
  customerId?: string;
  purchaseOrderState?: PurchaseOrderState;
  exFactoryDateFrom?: string;
  exFactoryDateTo?: string;
  keyword?: string;
}
`,
);

await replaceOrThrow(
  "apps/web/src/api.ts",
  `  OverviewSummary,
  PurchaseOrder,`,
  `  OverviewSummary,
  ProgressExportFilters,
  PurchaseOrder,`,
);

await replaceOrThrow(
  "apps/web/src/api.ts",
  `  generateDocument: (
    templateKey: DocumentTemplateKey,
    purchaseOrderIds: string[],
    filters: Record<string, unknown>,
  ) =>
    request<GenerationBatch>(
      "/documents",
      json("POST", { filters, purchaseOrderIds, templateKey }),
    ),
`,
  `  generateDocument: (
    templateKey: DocumentTemplateKey,
    purchaseOrderIds: string[],
    filters: Record<string, unknown>,
  ) =>
    request<GenerationBatch>(
      "/documents",
      json("POST", { filters, purchaseOrderIds, templateKey }),
    ),
  generateProgressDocument: (filters: ProgressExportFilters) =>
    request<GenerationBatch>(
      "/documents/progress",
      json("POST", { filters, templateKey: "internal-progress-v1" }),
    ),
`,
);

await replaceOrThrow(
  "apps/web/src/main.ts",
  `  PurchaseOrder,
  PurchaseOrderDocumentData,
  RouteKey,`,
  `  PurchaseOrder,
  PurchaseOrderDocumentData,
  ProgressExportFilters,
  RouteKey,`,
);

await replaceOrThrow(
  "apps/web/src/main.ts",
  `  purchaseOrders: PurchaseOrder[];
  documentFilters: Record<string, unknown>;`,
  `  purchaseOrders: PurchaseOrder[];
  progressFilters: ProgressExportFilters;
  documentFilters: Record<string, unknown>;`,
);

await replaceOrThrow(
  "apps/web/src/main.ts",
  `  purchaseOrders: [],
  documentFilters: {},`,
  `  purchaseOrders: [],
  progressFilters: { bucket: "all" },
  documentFilters: {},`,
);

await replaceOrThrow(
  "apps/web/src/main.ts",
  `function poRows(items: PurchaseOrder[]): string {`,
  `function progressFiltersFromForm(
  form: HTMLFormElement,
): ProgressExportFilters {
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

function poRows(items: PurchaseOrder[]): string {`,
);

await replaceOrThrow(
  "apps/web/src/main.ts",
  `async function renderProgress(): Promise<void> {
  renderLoading("完整生产进度");
  const response = await api.tasks(
    buildQuery({ scope: taskScope(), bucket: "all", limit: 200 }),
  );`,
  `async function renderProgress(): Promise<void> {
  renderLoading("完整生产进度");
  state.progressFilters = { bucket: "all" };
  const response = await api.tasks(
    buildQuery({ ...state.progressFilters, scope: taskScope(), limit: 200 }),
  );`,
);

await replaceOrThrow(
  "apps/web/src/main.ts",
  `  bindFilterForm(async (form) => {
    const data = new FormData(form);
    try {
      const filtered = await api.tasks(
        buildQuery({
          scope: taskScope(),
          bucket: String(data.get("bucket") ?? "all"),
          customerId: String(data.get("customerId") ?? ""),
          purchaseOrderState: String(data.get("purchaseOrderState") ?? ""),
          exFactoryDateFrom: String(data.get("exFactoryDateFrom") ?? ""),
          exFactoryDateTo: String(data.get("exFactoryDateTo") ?? ""),
          keyword: String(data.get("keyword") ?? ""),
          limit: 200,
        }),
      );
      state.tasks = filtered.items;`,
  `  bindFilterForm(async (form) => {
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
      state.tasks = filtered.items;`,
);

await replaceOrThrow(
  "apps/web/src/main.ts",
  `async function exportCurrentInternalProgress(): Promise<void> {
  const purchaseOrderIds = groupTasks(state.tasks).map(
    ({ po }) => po.purchaseOrderId,
  );
  if (purchaseOrderIds.length === 0) {
    toast("当前没有可导出的进度。", "error");
    return;
  }
  try {
    const batch = await api.generateDocument(
      "internal-progress-v1",
      purchaseOrderIds,
      {
        source: "progress-page",
        taskScope: taskScope(),
      },
    );
    toast(\`已提交 \${purchaseOrderIds.length} 张 PO，正在生成内部进度表。\`);
    await waitForGeneration(batch);
  } catch (error) {
    toast(errorMessage(error), "error");
  }
}`,
  `async function exportCurrentInternalProgress(): Promise<void> {
  try {
    const batch = await api.generateProgressDocument(state.progressFilters);
    const purchaseOrderCount =
      batch.validationResult.purchaseOrderCount ??
      new Set(state.tasks.map(({ purchaseOrderId }) => purchaseOrderId)).size;
    toast(\`已按当前筛选提交 \${purchaseOrderCount} 张 PO，正在生成内部进度表。\`);
    await waitForGeneration(batch);
  } catch (error) {
    toast(errorMessage(error), "error");
  }
}`,
);
