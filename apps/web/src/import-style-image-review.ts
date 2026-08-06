import "./import-style-image-review.css";

import {
  importStyleImageContentUrl,
  importStyleImageDecision,
  importStyleImageForDraft,
  registeredImportSourceFiles,
  setImportStyleImageDecision,
} from "./import-style-image-review-domain.js";
import type { ImportReviewIssue, SourceFileRecord } from "./types.js";

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function assignedSourceIds(card: HTMLElement): Set<string> {
  return new Set(
    [...document.querySelectorAll<HTMLElement>(".import-batch-file")]
      .filter((candidate) => candidate !== card)
      .map((candidate) => candidate.dataset.importSourceId)
      .filter((value): value is string => Boolean(value)),
  );
}

function sourceFileForCard(card: HTMLElement): SourceFileRecord | null {
  const currentId = card.dataset.importSourceId;
  if (currentId) {
    return (
      registeredImportSourceFiles().find(({ id }) => id === currentId) ?? null
    );
  }
  const fileName =
    card.querySelector<HTMLElement>("header > div > b")?.textContent?.trim() ??
    "";
  const details =
    card.querySelector<HTMLElement>("header > div > small")?.textContent ?? "";
  const alreadyAssigned = assignedSourceIds(card);
  const candidates = registeredImportSourceFiles()
    .filter(
      (sourceFile) =>
        !alreadyAssigned.has(sourceFile.id) &&
        sourceFile.originalName === fileName &&
        details.includes(
          `${(sourceFile.sizeBytes / 1024 / 1024).toFixed(2)} MB`,
        ),
    )
    .sort((left, right) => left.createdAt.localeCompare(right.createdAt));
  const sourceFile = candidates[0] ?? null;
  if (sourceFile) card.dataset.importSourceId = sourceFile.id;
  return sourceFile;
}

function sourceDraftKey(
  sourceFile: SourceFileRecord,
  draftIndex: number,
): string | null {
  if (!Array.isArray(sourceFile.metadata.drafts)) return null;
  const draft = sourceFile.metadata.drafts[draftIndex];
  return typeof draft?.draftKey === "string" && draft.draftKey.length > 0
    ? draft.draftKey
    : null;
}

function imageIssue(
  sourceFile: SourceFileRecord,
  draftKey: string,
): ImportReviewIssue | null {
  if (!Array.isArray(sourceFile.metadata.issues)) return null;
  return (
    sourceFile.metadata.issues.find(
      (issue) =>
        issue.draftKey === draftKey &&
        issue.fieldKey === "image" &&
        ["STYLE_IMAGE_AMBIGUOUS", "STYLE_IMAGE_STORE_FAILED"].includes(
          issue.code,
        ),
    ) ?? null
  );
}

function provenanceLabel(value: Record<string, unknown>): string {
  if (typeof value.page === "number") return `PDF 第 ${value.page} 页`;
  const sheet = typeof value.sheet === "string" ? value.sheet : "";
  const cell = typeof value.cell === "string" ? value.cell : "";
  return [sheet, cell].filter(Boolean).join(" · ") || "原始 PO 内嵌图片";
}

function renderMissingImage(issue: ImportReviewIssue | null): string {
  if (issue) {
    return `<div class="import-style-image-empty is-warning"><b>需人工确认</b><small>${escapeHtml(issue.message)}</small></div>`;
  }
  return '<div class="import-style-image-empty"><b>未提取图片</b><small>导入后可在 PO 建档节点人工上传</small></div>';
}

function renderCandidate(
  sourceFile: SourceFileRecord,
  draftKey: string,
): string {
  const image = importStyleImageForDraft(sourceFile, draftKey);
  if (!image) return renderMissingImage(imageIssue(sourceFile, draftKey));
  const decision = importStyleImageDecision(sourceFile.id, draftKey);
  const checked = decision === "accept";
  return `<div class="import-style-image-review ${checked ? "is-accepted" : "is-excluded"}" data-import-image-card>
    <a href="${escapeHtml(importStyleImageContentUrl(sourceFile.id, draftKey))}" target="_blank" rel="noopener" title="打开原图预览">
      <img src="${escapeHtml(importStyleImageContentUrl(sourceFile.id, draftKey))}" alt="${escapeHtml(image.originalName)}" loading="lazy" />
    </a>
    <label><input type="checkbox" data-import-image-decision data-source-id="${escapeHtml(sourceFile.id)}" data-draft-key="${escapeHtml(draftKey)}" ${checked ? "checked" : ""} /><span>${checked ? "保留自动图片" : "已排除图片"}</span></label>
    <small title="${escapeHtml(image.originalName)}">${escapeHtml(provenanceLabel(image.provenance))} · ${(image.sizeBytes / 1024).toFixed(1)} KB</small>
  </div>`;
}

function enhanceRow(row: HTMLElement, sourceFile: SourceFileRecord): void {
  const draftInput = row.querySelector<HTMLInputElement>("[data-import-draft]");
  const draftIndex = Number(draftInput?.dataset.importDraft);
  if (!Number.isInteger(draftIndex)) return;
  const draftKey = sourceDraftKey(sourceFile, draftIndex);
  const imageCell = row.querySelector<HTMLTableCellElement>("td:first-child");
  if (!draftKey || !imageCell) return;
  const enhancementKey = `${sourceFile.id}:${draftKey}:${sourceFile.updatedAt}`;
  if (imageCell.dataset.importImageKey === enhancementKey) return;
  imageCell.dataset.importImageKey = enhancementKey;
  imageCell.innerHTML = renderCandidate(sourceFile, draftKey);
}

function enhanceImportPreview(): void {
  document
    .querySelectorAll<HTMLElement>(".import-batch-file")
    .forEach((card) => {
      const sourceFile = sourceFileForCard(card);
      if (sourceFile?.state !== "review") return;
      card
        .querySelectorAll<HTMLElement>(".import-editor-row")
        .forEach((row) => {
          enhanceRow(row, sourceFile);
        });
    });
}

function installImportImageReview(): void {
  let scheduled = false;
  const scheduleEnhancement = () => {
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      enhanceImportPreview();
    });
  };
  const observer = new MutationObserver(scheduleEnhancement);
  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
  });
  document.addEventListener("change", (event) => {
    const input = (event.target as HTMLElement).closest<HTMLInputElement>(
      "[data-import-image-decision]",
    );
    if (!input) return;
    const sourceFileId = input.dataset.sourceId;
    const draftKey = input.dataset.draftKey;
    if (!sourceFileId || !draftKey) return;
    setImportStyleImageDecision(
      sourceFileId,
      draftKey,
      input.checked ? "accept" : "exclude",
    );
    const card = input.closest<HTMLElement>("[data-import-image-card]");
    card?.classList.toggle("is-accepted", input.checked);
    card?.classList.toggle("is-excluded", !input.checked);
    const label = input.nextElementSibling;
    if (label)
      label.textContent = input.checked ? "保留自动图片" : "已排除图片";
  });
  scheduleEnhancement();
}

if (typeof document !== "undefined") installImportImageReview();
