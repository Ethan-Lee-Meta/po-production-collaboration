import { ApiError, api } from "./api.js";
import { escapeHtml, formatDateTime } from "./domain.js";
import type { AuthSession, PurchaseOrderProgress } from "./types.js";
import {
  currentStyleImage,
  formatStyleImageBytes,
  styleImageContext,
  styleImageSourceLabel,
  validateStyleImageFile,
  type StyleImageHistory,
  type StyleImageRecord,
  type StyleImageUploadResult,
} from "./style-images.js";

let activeRequest = 0;
let sessionPromise: Promise<AuthSession> | null = null;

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

async function imageRequest<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("accept", "application/json");
  headers.set("x-client-kind", "web");
  const method = (init.method ?? "GET").toUpperCase();
  if (!["GET", "HEAD", "OPTIONS"].includes(method)) {
    const csrf = csrfToken();
    if (csrf) headers.set("x-csrf-token", csrf);
  }
  const response = await fetch(`/api/v1${path}`, {
    ...init,
    credentials: "same-origin",
    headers,
  });
  const payload = (await response.json().catch(() => null)) as
    | { code?: string; detail?: string; message?: string }
    | T
    | null;
  if (!response.ok) {
    const problem = payload as {
      code?: string;
      detail?: string;
      message?: string;
    } | null;
    throw new ApiError(
      problem?.detail ?? problem?.message ?? "请求失败，请稍后重试。",
      problem?.code ?? "REQUEST_FAILED",
      response.status,
    );
  }
  return payload as T;
}

function styleImages(purchaseOrderId: string): Promise<StyleImageHistory> {
  return imageRequest<StyleImageHistory>(
    `/purchase-orders/${purchaseOrderId}/style-images`,
  );
}

function uploadStyleImage(
  taskId: string,
  expectedVersion: number,
  file: File,
): Promise<StyleImageUploadResult> {
  const form = new FormData();
  form.append("expectedVersion", String(expectedVersion));
  form.append("file", file, file.name);
  return imageRequest<StyleImageUploadResult>(
    `/workflow-tasks/${taskId}/style-image`,
    { body: form, method: "POST" },
  );
}

function currentSession(): Promise<AuthSession> {
  sessionPromise ??= api.session();
  return sessionPromise;
}

function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return "操作失败，请刷新后重试。";
}

function toast(message: string, kind: "success" | "error" = "success"): void {
  const root = document.querySelector<HTMLElement>("#toast-root");
  if (!root) return;
  root.innerHTML = `<div class="toast ${kind}" role="status"><b>${
    kind === "success" ? "已完成" : "未完成"
  }</b><span>${escapeHtml(message)}</span></div>`;
  window.setTimeout(() => {
    root.innerHTML = "";
  }, 4_000);
}

function frame(): Promise<void> {
  return new Promise((resolve) =>
    window.requestAnimationFrame(() => resolve()),
  );
}

async function waitForProgressDrawer(
  requestId: number,
): Promise<HTMLElement | null> {
  for (let attempt = 0; attempt < 180; attempt += 1) {
    if (requestId !== activeRequest) return null;
    const drawer = document.querySelector<HTMLElement>(
      ".progress-drawer:has(.progress-summary)",
    );
    if (drawer) return drawer;
    await frame();
  }
  return null;
}

function imageLink(image: StyleImageRecord, className: string): string {
  return `<a class="${className}" href="${escapeHtml(
    image.contentUrl,
  )}" target="_blank" rel="noreferrer"><img src="${escapeHtml(
    image.contentUrl,
  )}" alt="${escapeHtml(image.originalName)}" loading="lazy" /></a>`;
}

function currentImageMarkup(image: StyleImageRecord | null): string {
  if (!image) {
    return `<div class="style-image-empty"><span>IMAGE</span><b>尚未上传款式图片</b><small>支持 JPG、PNG、WebP，单张不超过 8 MB</small></div>`;
  }
  return `<div class="style-image-current">${imageLink(
    image,
    "style-image-current-link",
  )}<div><span class="style-image-current-badge">当前图片</span><h4>${escapeHtml(
    image.originalName,
  )}</h4><p>${escapeHtml(styleImageSourceLabel(image.source))} · ${escapeHtml(
    formatStyleImageBytes(image.sizeBytes),
  )}</p><small>${escapeHtml(image.createdByName ?? "系统")} · ${escapeHtml(
    formatDateTime(image.createdAt),
  )}</small><a href="${escapeHtml(
    image.contentUrl,
  )}" target="_blank" rel="noreferrer">查看原图</a></div></div>`;
}

function historyMarkup(history: StyleImageHistory): string {
  if (history.items.length === 0) {
    return '<p class="style-image-history-empty">上传第一张图片后，这里会保留不可变的替换历史。</p>';
  }
  return `<div class="style-image-history-grid">${history.items
    .map(
      (image, index) =>
        `<article class="style-image-history-item ${
          image.id === history.currentImageId ? "is-current" : ""
        }">${imageLink(image, "style-image-history-link")}<div><b>${escapeHtml(
          image.originalName,
        )}</b><span>${escapeHtml(styleImageSourceLabel(image.source))} · ${escapeHtml(
          formatStyleImageBytes(image.sizeBytes),
        )}</span><small>${escapeHtml(
          image.createdByName ?? "系统",
        )} · ${escapeHtml(formatDateTime(image.createdAt))}</small></div><i>${
          image.id === history.currentImageId ? "当前" : `历史 ${index}`
        }</i></article>`,
    )
    .join("")}</div>`;
}

function replaceDrawerHeaderImage(
  drawer: HTMLElement,
  image: StyleImageRecord | null,
): void {
  if (!image) return;
  const existing = drawer.querySelector<HTMLElement>(
    ".progress-drawer-head [data-current-style-image], .progress-drawer-head .po-image-placeholder",
  );
  if (!existing) return;
  const link = document.createElement("a");
  link.className = "drawer-style-image";
  link.dataset.currentStyleImage = image.id;
  link.href = image.contentUrl;
  link.target = "_blank";
  link.rel = "noreferrer";
  const picture = document.createElement("img");
  picture.src = image.contentUrl;
  picture.alt = image.originalName;
  link.append(picture);
  existing.replaceWith(link);
}

function bindUploadForm(
  panel: HTMLElement,
  progress: PurchaseOrderProgress,
  history: StyleImageHistory,
  session: AuthSession,
  requestId: number,
): void {
  const context = styleImageContext(progress, session);
  const form = panel.querySelector<HTMLFormElement>(
    "[data-style-image-upload]",
  );
  const input = form?.querySelector<HTMLInputElement>("input[type=file]");
  const selection = form?.querySelector<HTMLElement>(
    "[data-style-image-selection]",
  );
  input?.addEventListener("change", () => {
    const file = input.files?.[0];
    if (selection) {
      selection.textContent = file
        ? `${file.name} · ${formatStyleImageBytes(file.size)}`
        : "选择 JPG、PNG 或 WebP";
    }
  });
  form?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const file = input?.files?.[0];
    if (!context?.canUpload || !context.field.status || !file) {
      toast(context?.uploadBlockedReason ?? "请选择要上传的图片。", "error");
      return;
    }
    const validationError = validateStyleImageFile(file);
    if (validationError) {
      toast(validationError, "error");
      return;
    }
    const button = form.querySelector<HTMLButtonElement>("button[type=submit]");
    const status = form.querySelector<HTMLElement>("[data-style-image-status]");
    if (button) button.disabled = true;
    if (status) status.textContent = "正在校验并上传图片…";
    try {
      await uploadStyleImage(
        context.task.id,
        context.field.status.version,
        file,
      );
      toast(history.currentImageId ? "款式图片已替换。" : "款式图片已上传。");
      await loadStyleImagePanel(
        progress.purchaseOrder.id,
        requestId,
        panel.closest(".progress-drawer") as HTMLElement,
      );
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        toast("图片已被其他人更新，页面已刷新，请重新选择后上传。", "error");
        await loadStyleImagePanel(
          progress.purchaseOrder.id,
          requestId,
          panel.closest(".progress-drawer") as HTMLElement,
        );
        return;
      }
      if (status) status.textContent = errorMessage(error);
      toast(errorMessage(error), "error");
    } finally {
      if (button) button.disabled = false;
    }
  });
}

function renderPanel(
  drawer: HTMLElement,
  progress: PurchaseOrderProgress,
  history: StyleImageHistory,
  session: AuthSession,
  requestId: number,
): void {
  const context = styleImageContext(progress, session);
  const current = currentStyleImage(history);
  replaceDrawerHeaderImage(drawer, current);

  const panel = document.createElement("section");
  panel.className = "style-image-panel";
  panel.dataset.styleImagePanel = progress.purchaseOrder.id;
  panel.innerHTML = `<header><div><p class="section-code">STYLE IMAGE · 款式图片</p><h3>当前图片与替换历史</h3></div><span>${history.items.length} 个版本</span></header>${currentImageMarkup(
    current,
  )}<div class="style-image-actions">${
    context?.canUpload
      ? `<form data-style-image-upload><label><input type="file" accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp" required /><span data-style-image-selection>选择 JPG、PNG 或 WebP</span></label><button class="button button-primary" type="submit">${
          current ? "替换图片" : "上传图片"
        }</button><small data-style-image-status>上传后保留旧版本，不覆盖原始文件。</small></form>`
      : `<p class="style-image-readonly"><b>只读</b><span>${escapeHtml(
          context?.uploadBlockedReason ?? "当前工作流没有可用的图片字段。",
        )}</span></p>`
  }</div><details class="style-image-history" ${
    history.items.length > 0 ? "open" : ""
  }><summary>图片历史（${history.items.length}）</summary>${historyMarkup(
    history,
  )}</details>`;

  drawer.querySelector("[data-style-image-panel]")?.remove();
  const summary = drawer.querySelector(".progress-summary");
  summary?.insertAdjacentElement("afterend", panel);
  bindUploadForm(panel, progress, history, session, requestId);
}

async function loadStyleImagePanel(
  purchaseOrderId: string,
  requestId: number,
  knownDrawer?: HTMLElement | null,
): Promise<void> {
  const drawer = knownDrawer ?? (await waitForProgressDrawer(requestId));
  if (!drawer || requestId !== activeRequest) return;
  let loading = drawer.querySelector<HTMLElement>("[data-style-image-panel]");
  if (!loading) {
    loading = document.createElement("section");
    loading.className = "style-image-panel style-image-loading";
    loading.dataset.styleImagePanel = purchaseOrderId;
    loading.innerHTML = "<span></span><p>正在读取款式图片与历史版本…</p>";
    drawer
      .querySelector(".progress-summary")
      ?.insertAdjacentElement("afterend", loading);
  }
  try {
    const [progress, history, session] = await Promise.all([
      api.purchaseOrderProgress(purchaseOrderId),
      styleImages(purchaseOrderId),
      currentSession(),
    ]);
    if (requestId !== activeRequest || !drawer.isConnected) return;
    renderPanel(drawer, progress, history, session, requestId);
  } catch (error) {
    if (error instanceof ApiError && error.status === 401)
      sessionPromise = null;
    if (requestId !== activeRequest || !drawer.isConnected) return;
    loading.className = "style-image-panel style-image-error";
    loading.innerHTML = `<b>款式图片读取失败</b><p>${escapeHtml(
      errorMessage(error),
    )}</p><button class="button button-secondary" type="button">重新加载</button>`;
    loading.querySelector("button")?.addEventListener("click", () => {
      void loadStyleImagePanel(purchaseOrderId, requestId, drawer);
    });
  }
}

function progressDetailButton(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null;
  return target.closest<HTMLElement>("[data-action=progress-detail]");
}

document.addEventListener(
  "click",
  (event) => {
    const button = progressDetailButton(event.target);
    const purchaseOrderId = button?.dataset.poId;
    if (!purchaseOrderId) return;
    activeRequest += 1;
    void loadStyleImagePanel(purchaseOrderId, activeRequest);
  },
  true,
);
