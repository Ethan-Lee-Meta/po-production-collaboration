type TranslationKind = "color" | "style";
type TranslationConfidence = "confirmed" | "review";

interface Session {
  user: {
    displayName: string;
    permissions: string[];
  };
}

interface Customer {
  code: string;
  name: string;
  active: boolean;
}

interface TranslationEntry {
  id: string;
  kind: TranslationKind;
  customerCode: string | null;
  scope: string;
  sourceText: string;
  sourceNormalized: string;
  targetText: string;
  confidence: TranslationConfidence;
  notes: string | null;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

interface MissingTranslation {
  id: string;
  kind: TranslationKind;
  customerCode: string | null;
  sourceText: string;
  occurrenceCount: number;
  lastSeenAt: string;
}

interface ListResponse<T> {
  items: T[];
  nextCursor: null;
}

interface CustomerListResponse {
  items: Customer[];
}

interface TranslationInput {
  kind: TranslationKind;
  customerCode: string | null;
  sourceText: string;
  targetText: string;
  confidence: TranslationConfidence;
  notes: string | null;
  active: boolean;
}

class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

function requireRoot(): HTMLDivElement {
  const element = document.querySelector<HTMLDivElement>("#translation-app");
  if (!element) throw new Error("Translation application root is missing");
  return element;
}

const root = requireRoot();

let entries: TranslationEntry[] = [];
let missing: MissingTranslation[] = [];
let customers: Customer[] = [];
let editingId: string | null = null;

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function cookie(name: string): string | null {
  const prefix = `${encodeURIComponent(name)}=`;
  const item = document.cookie
    .split("; ")
    .find((value) => value.startsWith(prefix));
  return item ? decodeURIComponent(item.slice(prefix.length)) : null;
}

function csrfToken(): string | null {
  return cookie("__Host-po_csrf") ?? cookie("po_csrf");
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("accept", "application/json");
  headers.set("x-client-kind", "web");
  const method = (init.method ?? "GET").toUpperCase();
  if (init.body !== undefined) headers.set("content-type", "application/json");
  if (!["GET", "HEAD", "OPTIONS"].includes(method)) {
    const csrf = csrfToken();
    if (csrf) headers.set("x-csrf-token", csrf);
  }
  const response = await fetch(`/api/v1${path}`, {
    ...init,
    credentials: "same-origin",
    headers,
  });
  if (response.status === 204) return undefined as T;
  const payload = (await response.json().catch(() => null)) as
    | { detail?: string; message?: string }
    | T
    | null;
  if (!response.ok) {
    const problem = payload as { detail?: string; message?: string } | null;
    throw new ApiError(
      problem?.detail ?? problem?.message ?? "请求失败，请稍后重试。",
      response.status,
    );
  }
  return payload as T;
}

function kindLabel(kind: TranslationKind): string {
  return kind === "color" ? "颜色" : "款式";
}

function customerLabel(customerCode: string | null): string {
  if (!customerCode) return "全部客户";
  const customer = customers.find(({ code }) => code === customerCode);
  return customer ? `${customer.name}（${customer.code}）` : customerCode;
}

function formatDateTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
}

function toast(message: string, type: "success" | "error" = "success"): void {
  document.querySelector(".toast")?.remove();
  const element = document.createElement("div");
  element.className = `toast ${type === "error" ? "toast-error" : ""}`;
  element.textContent = message;
  document.body.append(element);
  window.setTimeout(() => element.remove(), 3600);
}

function kindRank(kind: TranslationKind): number {
  return kind === "color" ? 0 : 1;
}

function sortedEntries(
  values: readonly TranslationEntry[],
): TranslationEntry[] {
  return [...values].sort((left, right) => {
    const kindDifference = kindRank(left.kind) - kindRank(right.kind);
    if (kindDifference !== 0) return kindDifference;
    const leftScope = left.customerCode ? 1 : 0;
    const rightScope = right.customerCode ? 1 : 0;
    if (leftScope !== rightScope) return leftScope - rightScope;
    const customerDifference = (left.customerCode ?? "").localeCompare(
      right.customerCode ?? "",
      "en",
    );
    if (customerDifference !== 0) return customerDifference;
    return left.sourceText.localeCompare(right.sourceText, "en", {
      sensitivity: "base",
    });
  });
}

function filteredEntries(): TranslationEntry[] {
  const form = document.querySelector<HTMLFormElement>("#translation-filters");
  if (!form) return sortedEntries(entries);
  const data = new FormData(form);
  const kind = String(data.get("kind") ?? "") as TranslationKind | "";
  const customerCode = String(data.get("customerCode") ?? "");
  const status = String(data.get("status") ?? "");
  const query = String(data.get("query") ?? "")
    .trim()
    .toLocaleLowerCase();

  return sortedEntries(
    entries.filter((entry) => {
      if (kind && entry.kind !== kind) return false;
      if (customerCode === "__GLOBAL__" && entry.customerCode !== null) {
        return false;
      }
      if (
        customerCode &&
        customerCode !== "__GLOBAL__" &&
        entry.customerCode !== customerCode
      ) {
        return false;
      }
      if (status === "active" && !entry.active) return false;
      if (status === "inactive" && entry.active) return false;
      if (status === "review" && entry.confidence !== "review") return false;
      if (query) {
        const searchable = [
          entry.sourceText,
          entry.targetText,
          entry.notes ?? "",
          entry.customerCode ?? "全部客户",
        ]
          .join("\n")
          .toLocaleLowerCase();
        if (!searchable.includes(query)) return false;
      }
      return true;
    }),
  );
}

function customerOptions(mode: "form" | "filter", selected = ""): string {
  const first =
    mode === "form"
      ? '<option value="">全部客户</option>'
      : '<option value="">全部适用范围</option><option value="__GLOBAL__">全部客户</option>';
  const options = customers
    .filter(({ active }) => active)
    .map(
      (customer) =>
        `<option value="${escapeHtml(customer.code)}" ${
          selected === customer.code ? "selected" : ""
        }>${escapeHtml(customer.name)}（${escapeHtml(customer.code)}）</option>`,
    )
    .join("");
  return first + options;
}

function refreshCustomerSelects(): void {
  for (const [selector, mode] of [
    ["#translation-form [name=customerCode]", "form"],
    ["#translation-filters [name=customerCode]", "filter"],
  ] as const) {
    const select = document.querySelector<HTMLSelectElement>(selector);
    if (!select) continue;
    const selected = select.value;
    select.innerHTML = customerOptions(mode, selected);
    select.value = selected;
  }
}

async function loadData(): Promise<void> {
  const [entryResponse, missingResponse, customerResponse] = await Promise.all([
    request<ListResponse<TranslationEntry>>("/translations?limit=1000"),
    request<ListResponse<MissingTranslation>>(
      "/translations/missing?limit=1000",
    ),
    request<CustomerListResponse>("/customers"),
  ]);
  entries = entryResponse.items;
  missing = missingResponse.items;
  customers = customerResponse.items;
  refreshCustomerSelects();
  renderTables();
}

function statusMarkup(entry: TranslationEntry): string {
  const confidence =
    entry.confidence === "review"
      ? '<span class="badge badge-review">待复核</span>'
      : '<span class="badge">已确认</span>';
  const active = entry.active
    ? '<span class="status-active">启用</span>'
    : '<span class="status-inactive">停用</span>';
  return `${active}<br />${confidence}`;
}

function renderTables(): void {
  const visible = filteredEntries();
  const tableBody =
    document.querySelector<HTMLTableSectionElement>("#translation-rows");
  if (tableBody) {
    tableBody.innerHTML = visible.length
      ? visible
          .map(
            (entry) => `
              <tr>
                <td><strong>${escapeHtml(customerLabel(entry.customerCode))}</strong></td>
                <td><span class="badge badge-kind-${entry.kind}">${kindLabel(entry.kind)}</span></td>
                <td><strong>${escapeHtml(entry.sourceText)}</strong></td>
                <td>${escapeHtml(entry.targetText)}</td>
                <td>${statusMarkup(entry)}</td>
                <td><small>${escapeHtml(entry.notes ?? "—")}</small></td>
                <td><div class="row-actions"><button type="button" data-action="edit" data-id="${entry.id}">编辑</button><button type="button" data-action="delete" data-id="${entry.id}">删除</button></div></td>
              </tr>`,
          )
          .join("")
      : '<tr><td colspan="7" class="table-empty">当前筛选条件下没有词条。</td></tr>';
  }

  const resultCount = document.querySelector<HTMLElement>("#result-count");
  if (resultCount) {
    const colorCount = visible.filter(({ kind }) => kind === "color").length;
    const styleCount = visible.filter(({ kind }) => kind === "style").length;
    resultCount.textContent = `当前 ${visible.length} 条：颜色 ${colorCount}，款式 ${styleCount}`;
  }

  const missingBody =
    document.querySelector<HTMLTableSectionElement>("#missing-rows");
  const sortedMissing = [...missing].sort(
    (left, right) =>
      kindRank(left.kind) - kindRank(right.kind) ||
      right.occurrenceCount - left.occurrenceCount ||
      right.lastSeenAt.localeCompare(left.lastSeenAt),
  );
  if (missingBody) {
    missingBody.innerHTML = sortedMissing.length
      ? sortedMissing
          .map(
            (item) => `
              <tr>
                <td>${escapeHtml(customerLabel(item.customerCode))}</td>
                <td><span class="badge badge-kind-${item.kind}">${kindLabel(item.kind)}</span></td>
                <td><strong>${escapeHtml(item.sourceText)}</strong></td>
                <td>${item.occurrenceCount}</td>
                <td>${formatDateTime(item.lastSeenAt)}</td>
                <td><button type="button" data-action="fill-missing" data-id="${item.id}">补充翻译</button></td>
              </tr>`,
          )
          .join("")
      : '<tr><td colspan="6" class="pending-empty">暂时没有未识别词条。</td></tr>';
  }
  const count = document.querySelector<HTMLElement>("#pending-count");
  if (count) count.textContent = String(missing.length);
}

function clearForm(): void {
  editingId = null;
  const form = document.querySelector<HTMLFormElement>("#translation-form");
  form?.reset();
  const active = form?.elements.namedItem("active");
  if (active instanceof HTMLInputElement) active.checked = true;
  const kind = form?.elements.namedItem("kind");
  const filterKind = document.querySelector<HTMLSelectElement>(
    "#translation-filters [name=kind]",
  )?.value;
  if (kind instanceof HTMLSelectElement) {
    kind.value =
      filterKind === "color" || filterKind === "style" ? filterKind : "color";
  }
  const customer = form?.elements.namedItem("customerCode");
  if (customer instanceof HTMLSelectElement) customer.value = "";
  const title = document.querySelector<HTMLElement>("#form-title");
  if (title) title.textContent = "新增翻译";
}

function fillForm(entry: TranslationEntry): void {
  editingId = entry.id;
  const form = document.querySelector<HTMLFormElement>("#translation-form");
  if (!form) return;
  const set = (name: string, value: string): void => {
    const field = form.elements.namedItem(name);
    if (
      field instanceof HTMLInputElement ||
      field instanceof HTMLSelectElement ||
      field instanceof HTMLTextAreaElement
    ) {
      field.value = value;
    }
  };
  set("kind", entry.kind);
  set("customerCode", entry.customerCode ?? "");
  set("sourceText", entry.sourceText);
  set("targetText", entry.targetText);
  set("confidence", entry.confidence);
  set("notes", entry.notes ?? "");
  const active = form.elements.namedItem("active");
  if (active instanceof HTMLInputElement) active.checked = entry.active;
  const title = document.querySelector<HTMLElement>("#form-title");
  if (title) title.textContent = "编辑翻译";
  form.scrollIntoView({ behavior: "smooth", block: "start" });
}

function fillMissing(item: MissingTranslation): void {
  clearForm();
  const form = document.querySelector<HTMLFormElement>("#translation-form");
  if (!form) return;
  const kind = form.elements.namedItem("kind");
  const customer = form.elements.namedItem("customerCode");
  const source = form.elements.namedItem("sourceText");
  if (kind instanceof HTMLSelectElement) kind.value = item.kind;
  // 待补充词条默认建立为“全部客户”，管理员也可以改成指定客户。
  if (customer instanceof HTMLSelectElement) customer.value = "";
  if (source instanceof HTMLInputElement) source.value = item.sourceText;
  form.scrollIntoView({ behavior: "smooth", block: "start" });
}

function inputFromForm(form: HTMLFormElement): TranslationInput {
  const data = new FormData(form);
  const customerCode = String(data.get("customerCode") ?? "")
    .trim()
    .toUpperCase();
  return {
    active: data.get("active") === "on",
    confidence: String(data.get("confidence")) as TranslationConfidence,
    customerCode: customerCode || null,
    kind: String(data.get("kind")) as TranslationKind,
    notes: String(data.get("notes") ?? "").trim() || null,
    sourceText: String(data.get("sourceText") ?? "").trim(),
    targetText: String(data.get("targetText") ?? "").trim(),
  };
}

function renderPage(session: Session): void {
  root.innerHTML = `
    <div class="translation-shell">
      <header class="translation-header">
        <div>
          <small>ADMIN · TRANSLATION DICTIONARY</small>
          <h1>中英文翻译词库</h1>
          <p>颜色与款式默认适用于全部客户；客户专属翻译会优先覆盖公共翻译。</p>
        </div>
        <div class="header-actions">
          <a href="/">返回工作台</a>
          <button class="button" id="refresh-all" type="button">刷新数据</button>
        </div>
      </header>

      <div class="translation-grid">
        <section class="panel">
          <div class="panel-head"><h2 id="form-title">新增翻译</h2><small>${escapeHtml(session.user.displayName)}</small></div>
          <div class="panel-body">
            <form id="translation-form" class="translation-form">
              <div class="form-row">
                <label>适用客户
                  <select name="customerCode">${customerOptions("form")}</select>
                </label>
                <label>翻译类型
                  <select name="kind" required>
                    <option value="color">颜色</option>
                    <option value="style">款式</option>
                  </select>
                </label>
              </div>
              <label>英文原文
                <input name="sourceText" maxlength="2000" required placeholder="例如 Black 或 Cardigan" />
              </label>
              <label>中文翻译
                <input name="targetText" maxlength="2000" required placeholder="例如 黑色 或 针织开衫" />
              </label>
              <div class="form-row">
                <label>确认状态
                  <select name="confidence">
                    <option value="confirmed">已确认</option>
                    <option value="review">待复核</option>
                  </select>
                </label>
                <label class="checkbox-row"><input type="checkbox" name="active" checked />启用该词条</label>
              </div>
              <label>备注
                <textarea name="notes" maxlength="2000" placeholder="记录客户习惯、颜色冲突或使用限制"></textarea>
              </label>
              <p class="form-help">导入时先查当前客户专属翻译，再查“全部客户”公共翻译。款式只按 PO 的英文款式描述匹配，不关联 Customer Style ID。人工填写的中文始终优先；没有命中的中文保持空白并进入待补充列表。</p>
              <div class="form-actions">
                <button class="button button-primary" type="submit">保存翻译</button>
                <button class="button" id="clear-form" type="button">清空</button>
              </div>
            </form>
          </div>
        </section>

        <section class="panel">
          <div class="panel-head"><h2>翻译词条</h2><small id="result-count">正在读取……</small></div>
          <form id="translation-filters" class="filters">
            <label>适用客户<select name="customerCode">${customerOptions("filter")}</select></label>
            <label>翻译类型<select name="kind"><option value="">全部</option><option value="color">颜色</option><option value="style">款式</option></select></label>
            <label>状态<select name="status"><option value="">全部</option><option value="active">启用</option><option value="inactive">停用</option><option value="review">待复核</option></select></label>
            <label>搜索<input name="query" maxlength="200" placeholder="英文、中文或备注" /></label>
            <button class="button" type="submit">筛选</button>
            <button class="button" id="clear-filters" type="button">清除筛选</button>
          </form>
          <div class="table-wrap">
            <table>
              <thead><tr><th>适用客户</th><th>翻译类型</th><th>英文原文</th><th>中文翻译</th><th>状态</th><th>备注</th><th>操作</th></tr></thead>
              <tbody id="translation-rows"><tr><td colspan="7" class="table-empty">正在读取……</td></tr></tbody>
            </table>
          </div>
        </section>
      </div>

      <section class="panel pending-panel">
        <div class="panel-head"><h2>待补充翻译</h2><span class="pending-count" id="pending-count">0</span></div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>出现客户</th><th>翻译类型</th><th>未识别英文</th><th>出现次数</th><th>最近出现</th><th>操作</th></tr></thead>
            <tbody id="missing-rows"><tr><td colspan="6" class="pending-empty">正在读取……</td></tr></tbody>
          </table>
        </div>
      </section>
    </div>`;

  document
    .querySelector<HTMLButtonElement>("#clear-form")
    ?.addEventListener("click", clearForm);
  document
    .querySelector<HTMLButtonElement>("#refresh-all")
    ?.addEventListener("click", () => void loadData());
  document
    .querySelector<HTMLButtonElement>("#clear-filters")
    ?.addEventListener("click", () => {
      document.querySelector<HTMLFormElement>("#translation-filters")?.reset();
      renderTables();
    });
  document
    .querySelector<HTMLFormElement>("#translation-filters")
    ?.addEventListener("submit", (event) => {
      event.preventDefault();
      renderTables();
    });
  document
    .querySelector<HTMLFormElement>("#translation-form")
    ?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.currentTarget as HTMLFormElement;
      const input = inputFromForm(form);
      try {
        await request(
          editingId ? `/translations/${editingId}` : "/translations",
          {
            body: JSON.stringify(input),
            method: editingId ? "PUT" : "POST",
          },
        );
        toast(editingId ? "翻译词条已更新。" : "翻译词条已新增。");
        clearForm();
        await loadData();
      } catch (error) {
        toast(error instanceof Error ? error.message : "保存失败。", "error");
      }
    });

  root.addEventListener("click", async (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>(
      "button[data-action]",
    );
    if (!button) return;
    const id = button.dataset.id;
    if (!id) return;
    if (button.dataset.action === "edit") {
      const entry = entries.find((item) => item.id === id);
      if (entry) fillForm(entry);
      return;
    }
    if (button.dataset.action === "fill-missing") {
      const item = missing.find((value) => value.id === id);
      if (item) fillMissing(item);
      return;
    }
    if (button.dataset.action === "delete") {
      const entry = entries.find((item) => item.id === id);
      if (!entry) return;
      if (
        !window.confirm(
          `确定删除“${entry.sourceText} → ${entry.targetText}”吗？`,
        )
      ) {
        return;
      }
      try {
        await request(`/translations/${id}`, { method: "DELETE" });
        toast("翻译词条已删除。");
        await loadData();
      } catch (error) {
        toast(error instanceof Error ? error.message : "删除失败。", "error");
      }
    }
  });
}

async function start(): Promise<void> {
  try {
    const session = await request<Session>("/auth/session");
    if (!session.user.permissions.includes("system.admin")) {
      throw new ApiError("只有管理员可以维护中英文翻译词库。", 403);
    }
    renderPage(session);
    clearForm();
    await loadData();
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "无法读取翻译词库。";
    root.innerHTML = `<main class="error-card"><h1>无法进入中英文翻译词库</h1><p>${escapeHtml(message)}</p><p><a class="button" href="/">返回工作台或重新登录</a></p></main>`;
  }
}

void start();
