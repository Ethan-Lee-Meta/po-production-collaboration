const EMPTY_PROGRESS_TEXT = new Set([
  "0",
  "--",
  "未分配",
  "未决定",
  "未激活",
  "等待上游",
]);

const QUEUE_REFRESH_INTERVAL_MS = 3_000;
const QUEUE_WARNING_AFTER_MS = 60_000;
const QUEUE_STOP_AFTER_MS = 5 * 60_000;

let queueTimer: number | undefined;
let queueFirstSeenAt = 0;
let queueRefreshInFlight = false;

function setText(element: Element | null, text: string): void {
  if (element && element.textContent !== text) element.textContent = text;
}

function blankPlaceholder(element: Element | null): void {
  if (!element) return;
  const text = element.textContent?.trim() ?? "";
  if (EMPTY_PROGRESS_TEXT.has(text)) setText(element, "");
}

function normalizeMatrixCell(cell: HTMLElement): void {
  const button = cell.querySelector<HTMLButtonElement>("button");
  if (!button) return;
  const quantity = button.querySelector("i")?.textContent?.trim() ?? "";
  const untouched =
    cell.classList.contains("matrix-locked") ||
    (cell.classList.contains("matrix-ready") &&
      (quantity === "" || quantity === "0"));
  if (untouched) {
    if (button.childElementCount > 0 || button.textContent?.trim()) {
      button.replaceChildren();
    }
    button.setAttribute("aria-label", "尚未填写");
    button.removeAttribute("title");
    cell.classList.add("matrix-blank");
    return;
  }
  blankPlaceholder(button.querySelector("small"));
  blankPlaceholder(button.querySelector("i"));
}

function normalizeProgressPresentation(root: ParentNode = document): void {
  root
    .querySelectorAll<HTMLElement>(".matrix-state")
    .forEach(normalizeMatrixCell);

  root
    .querySelectorAll<HTMLElement>(
      ".current-stage span, .field-ledger strong, .field-ledger small",
    )
    .forEach(blankPlaceholder);

  root.querySelectorAll<HTMLElement>(".progress-qty strong").forEach((item) => {
    if (item.textContent?.trim() === "0") setText(item, "");
  });

  root.querySelectorAll<HTMLElement>(".sidebar-note p").forEach((item) => {
    if (item.textContent?.includes("12 个生产节点")) {
      item.innerHTML = item.innerHTML.replace("12 个生产节点", "13 个生产节点");
    }
  });
}

function ensureQueueExplanation(section: HTMLElement): HTMLElement {
  let note = section.querySelector<HTMLElement>(".generation-queue-note");
  if (note) return note;
  note = document.createElement("p");
  note.className = "generation-queue-note";
  note.textContent =
    "文件先进入数据库后台生成队列，由 Worker 生成 XLSX/ZIP；本页会自动刷新状态。";
  section.querySelector("header")?.insertAdjacentElement("afterend", note);
  return note;
}

function stopQueueMonitor(): void {
  if (queueTimer !== undefined) window.clearInterval(queueTimer);
  queueTimer = undefined;
  queueFirstSeenAt = 0;
  queueRefreshInFlight = false;
}

function refreshGenerationHistory(): void {
  if (queueRefreshInFlight) return;
  const button = document.querySelector<HTMLButtonElement>(
    "[data-action=refresh-generations]",
  );
  if (!button || button.disabled) return;
  queueRefreshInFlight = true;
  button.click();
  window.setTimeout(() => {
    queueRefreshInFlight = false;
  }, 1_500);
}

function updateQueuePresentation(): void {
  const section = document.querySelector<HTMLElement>(".generation-history");
  if (!section) {
    stopQueueMonitor();
    return;
  }
  const queued = [
    ...section.querySelectorAll<HTMLElement>(".generation-queued"),
  ];
  const processing = [
    ...section.querySelectorAll<HTMLElement>(".generation-processing"),
  ];
  const pending = [...queued, ...processing];
  if (pending.length === 0) {
    stopQueueMonitor();
    return;
  }

  const note = ensureQueueExplanation(section);
  if (!queueFirstSeenAt) queueFirstSeenAt = Date.now();
  const elapsed = Date.now() - queueFirstSeenAt;
  const delayed = elapsed >= QUEUE_WARNING_AFTER_MS;

  queued.forEach((status) => {
    setText(status, delayed ? "后台生成服务未响应" : "等待后台文件服务");
  });
  processing.forEach((status) => {
    setText(status, "正在生成文件");
  });
  section
    .querySelectorAll<HTMLButtonElement>(".generation-list button:disabled")
    .forEach((button) => {
      setText(button, delayed ? "请检查 Worker" : "后台处理中");
    });

  note.classList.toggle("generation-queue-delayed", delayed);
  setText(
    note,
    delayed
      ? "文件已等待超过 1 分钟。页面仍会刷新，但应检查 Worker 是否运行、是否连接到与 API 相同的数据库。"
      : "文件先进入数据库后台生成队列，由 Worker 生成 XLSX/ZIP；本页会自动刷新状态。",
  );

  if (elapsed >= QUEUE_STOP_AFTER_MS) {
    stopQueueMonitor();
    return;
  }
  if (queueTimer === undefined) {
    queueTimer = window.setInterval(() => {
      updateQueuePresentation();
      refreshGenerationHistory();
    }, QUEUE_REFRESH_INTERVAL_MS);
  }
}

function installStyles(): void {
  if (document.querySelector("style[data-progress-presentation]")) return;
  const style = document.createElement("style");
  style.dataset.progressPresentation = "true";
  style.textContent = `
    .matrix-state.matrix-blank button { min-height: 72px; cursor: pointer; }
    .generation-queue-note { margin: 0; padding: 10px 20px; border-bottom: 1px solid #d8d2c4; color: #536365; font-size: 12px; line-height: 1.6; }
    .generation-queue-note.generation-queue-delayed { color: #9a3412; background: #fff7ed; }
  `;
  document.head.append(style);
}

function refreshPresentation(): void {
  normalizeProgressPresentation();
  updateQueuePresentation();
}

installStyles();
const observer = new MutationObserver(() => refreshPresentation());
observer.observe(document.body, { childList: true, subtree: true });
window.addEventListener("hashchange", () =>
  window.setTimeout(refreshPresentation),
);
refreshPresentation();
