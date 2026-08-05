type TranslationKind = "color" | "style" | "style_id";
type TranslationConfidence = "confirmed" | "review";

interface Session {
  user: {
    displayName: string;
    permissions: string[];
  };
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
  sampleStyleId: string | null;
  lastSeenAt: string;
}

interface ListResponse<T> {
  items: T[];
  nextCursor: null;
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
  return {
    color: "颜色",
    style: "英文款式描述",
    style_id: "客户 Style ID",
  }[kind];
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

function queryString(): string {
  const form = document.querySelector<HTMLFormElement>("#translation-filters");
  if (!form) return "";
  const data = new FormData(form);
  const params = new URLSearchParams();
  for (const key of ["kind", "customerCode", "query"]) {
    const value = String(data.get(key) ?? "").trim();
    if (value) params.set(key, value);
  }
  params.set("limit", "1000");
  return `?${params.toString()}`;
}

async function loadData(): Promise<void> {
  const [entryResponse, missingResponse] = await Promise.all([
    request<ListResponse<TranslationEntry>>(`/translations${queryString()}`),
    request<ListResponse<MissingTranslation>>(
      "/translations/missing?limit=1000",
    ),
  ]);
  entries = entryResponse.items;
  missing = missingResponse.items;
  renderTables();
}

function renderTables(): void {
  const tableBody =
    document.querySelector<HTMLTableSectionElement>("#translation-rows");
  if (tableBody) {
    tableBody.innerHTML = entries.length
      ? entries
          .map(
            (entry) => `
              <tr>
                <td><span class="badge">${kindLabel(entry.kind)}</span></td>
                <td><strong>${escapeHtml(entry.sourceText)}</strong><small>${escapeHtml(entry.customerCode ?? "全局")}</small></td>
                <td>${escapeHtml(entry.targetText)}</td>
                <td><span class="badge ${entry.confidence === "review" ? "badge-review" : ""}">${entry.confidence === "review" ? "待复核" : "已确认"}</span><br /><small>${entry.active ? "启用" : "停用"}</small></td>
                <td><small>${escapeHtml(entry.notes ?? "—")}</small></td>
                <td><div class="row-actions"><button type="button" data-action="edit" data-id="${entry.id}">编辑</button><button type="button" data-action="delete" data-id="${entry.id}">删除</button></div></td>
              </tr>`,
          )
          .join("")
      : '<tr><td colspan="6" class="table-empty">当前筛选条件下没有词条。</td></tr>';
  }

  const missingBody =
    document.querySelector<HTMLTableSectionElement>("#missing-rows");
  if (missingBody) {
    missingBody.innerHTML = missing.length
      ? missing
          .map(
            (item) => `
              <tr>
                <td><span class="badge">${kindLabel(item.kind)}</span></td>
                <td><strong>${escapeHtml(item.sourceText)}</strong><small>${escapeHtml(item.customerCode ?? "全局")} · Style ${escapeHtml(item.sampleStyleId ?? "—")}</small></td>
                <td>${item.occurrenceCount}</td>
                <td>${formatDateTime(item.lastSeenAt)}</td>
                <td><button type="button" data-action="fill-missing" data-id="${item.id}">补充翻译</button></td>
              </tr>`,
          )
          .join("")
      : '<tr><td colspan="5" class="pending-empty">暂时没有未识别词条。</td></tr>';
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
  const title = document.querySelector<HTMLElement>("#form-title");
  if (title) title.textContent = "新增对照";
  updateCustomerRequirement();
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
  if (title) title.textContent = "编辑对照";
  updateCustomerRequirement();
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
  if (customer instanceof HTMLInputElement) {
    customer.value = item.customerCode ?? "";
  }
  if (source instanceof HTMLInputElement) source.value = item.sourceText;
  updateCustomerRequirement();
  form.scrollIntoView({ behavior: "smooth", block: "start" });
}

function updateCustomerRequirement(): void {
  const form = document.querySelector<HTMLFormElement>("#translation-form");
  const kind = form?.elements.namedItem("kind");
  const customer = form?.elements.namedItem("customerCode");
  if (!(kind instanceof HTMLSelectElement)) return;
  if (!(customer instanceof HTMLInputElement)) return;
  customer.required = kind.value === "style_id";
  customer.placeholder =
    kind.value === "style_id" ? "必填，例如 WALLIS" : "可选；留空表示全局";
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
          <h1>中英文对照</h1>
          <p>颜色、英文款式描述和客户 Style ID 的可维护翻译字典。</p>
        </div>
        <div class="header-actions">
          <a href="/">返回工作台</a>
          <button class="button" id="refresh-all" type="button">刷新数据</button>
        </div>
      </header>

      <div class="translation-grid">
        <section class="panel">
          <div class="panel-head"><h2 id="form-title">新增对照</h2><small>${escapeHtml(session.user.displayName)}</small></div>
          <div class="panel-body">
            <form id="translation-form" class="translation-form">
              <div class="form-row">
                <label>类型
                  <select name="kind" required>
                    <option value="color">颜色</option>
                    <option value="style">英文款式描述</option>
                    <option value="style_id">客户 Style ID</option>
                  </select>
                </label>
                <label>客户代码
                  <input name="customerCode" maxlength="30" placeholder="可选；留空表示全局" />
                </label>
              </div>
              <label>英文原文
                <input name="sourceText" maxlength="2000" required placeholder="例如 Black 或 BYY15524" />
              </label>
              <label>中文翻译
                <input name="targetText" maxlength="2000" required placeholder="例如 黑色" />
              </label>
              <div class="form-row">
                <label>可信度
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
              <p class="form-help">导入优先级：客户 Style ID → 完整英文款式描述；颜色先整串精确匹配，再尝试拆分组合色。人工在导入预览中填写的中文始终优先。没有命中的中文保持空白，并进入下方“待补充词条”。</p>
              <div class="form-actions">
                <button class="button button-primary" type="submit">保存对照</button>
                <button class="button" id="clear-form" type="button">清空</button>
              </div>
            </form>
          </div>
        </section>

        <section class="panel">
          <div class="panel-head"><h2>现有词条</h2><small>管理员可编辑或停用</small></div>
          <form id="translation-filters" class="filters">
            <label>类型<select name="kind"><option value="">全部</option><option value="color">颜色</option><option value="style">英文款式描述</option><option value="style_id">客户 Style ID</option></select></label>
            <label>客户代码<input name="customerCode" maxlength="30" placeholder="例如 WALLIS" /></label>
            <label>搜索<input name="query" maxlength="200" placeholder="英文、中文或 Style ID" /></label>
            <button class="button" type="submit">查询</button>
          </form>
          <div class="table-wrap">
            <table>
              <thead><tr><th>类型</th><th>英文 / 范围</th><th>中文</th><th>状态</th><th>备注</th><th>操作</th></tr></thead>
              <tbody id="translation-rows"><tr><td colspan="6" class="table-empty">正在读取……</td></tr></tbody>
            </table>
          </div>
        </section>
      </div>

      <section class="panel pending-panel">
        <div class="panel-head"><h2>待补充词条</h2><span class="pending-count" id="pending-count">0</span></div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>类型</th><th>未识别英文 / 范围</th><th>出现次数</th><th>最近出现</th><th>操作</th></tr></thead>
            <tbody id="missing-rows"><tr><td colspan="5" class="pending-empty">正在读取……</td></tr></tbody>
          </table>
        </div>
      </section>
    </div>`;

  document
    .querySelector<HTMLSelectElement>("#translation-form [name=kind]")
    ?.addEventListener("change", updateCustomerRequirement);
  document
    .querySelector<HTMLButtonElement>("#clear-form")
    ?.addEventListener("click", clearForm);
  document
    .querySelector<HTMLButtonElement>("#refresh-all")
    ?.addEventListener("click", () => void loadData());
  document
    .querySelector<HTMLFormElement>("#translation-filters")
    ?.addEventListener("submit", (event) => {
      event.preventDefault();
      void loadData();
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

  updateCustomerRequirement();
}

async function start(): Promise<void> {
  try {
    const session = await request<Session>("/auth/session");
    if (!session.user.permissions.includes("system.admin")) {
      throw new ApiError("只有管理员可以维护中英文对照。", 403);
    }
    renderPage(session);
    await loadData();
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "无法读取翻译字典。";
    root.innerHTML = `<main class="error-card"><h1>无法进入中英文对照</h1><p>${escapeHtml(message)}</p><p><a class="button" href="/">返回工作台或重新登录</a></p></main>`;
  }
}

void start();
