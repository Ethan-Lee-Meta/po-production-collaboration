import "./import-style-image-review.css";

import {
  excludeImportStyleImage,
  importStyleImageCandidatesForDraft,
  importStyleImageContentUrl,
  importStyleImageForDraft,
  importStyleImageSelection,
  registeredImportSourceFiles,
  selectImportStyleImageCandidate,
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

function renderAutomaticCandidate(
  sourceFile: SourceFileRecord,
  draftKey: string,
): string {
  const image = importStyleImageForDraft(sourceFile, draftKey);
  if (!image) return renderMissingImage(imageIssue(sourceFile, draftKey));
  const selection = importStyleImageSelection(sourceFile, draftKey);
  const checked =
    selection.decision === "accept" &&
    selection.candidateKey === image.candidateKey;
  return `<div class="import-style-image-review ${checked ? "is-accepted" : "is-excluded"}" data-import-image-card>
    <a href="${escapeHtml(importStyleImageContentUrl(sourceFile.id, image.candidateKey))}" target="_blank" rel="noopener" title="打开原图预览">
      <img src="${escapeHtml(importStyleImageContentUrl(sourceFile.id, image.candidateKey))}" alt="${escapeHtml(image.originalName)}" loading="lazy" />
    </a>
    <label><input type="checkbox" data-import-image-toggle data-source-id="${escapeHtml(sourceFile.id)}" data-draft-key="${escapeHtml(draftKey)}" data-candidate-key="${escapeHtml(image.candidateKey)}" ${checked ? "checked" : ""} /><span>${checked ? "保留自动图片" : "已排除图片"}</span></label>
    <small title="${escapeHtml(image.originalName)}">${escapeHtml(provenanceLabel(image.provenance))} · ${(image.sizeBytes / 1024).toFixed(1)} KB</small>
  </div>`;
}

function renderCandidateGallery(
  sourceFile: SourceFileRecord,
  draftKey: string,
): string {
  const candidates = importStyleImageCandidatesForDraft(sourceFile, draftKey);
  if (candidates.length === 0) {
    return renderMissingImage(imageIssue(sourceFile, draftKey));
  }
  const selection = importStyleImageSelection(sourceFile, draftKey);
  const issue = imageIssue(sourceFile, draftKey);
  const radioName = `import-image-${sourceFile.id}-${draftKey}`;
  const options = candidates
    .map((image, index) => {
      const selected =
        selection.decision === "accept" &&
        selection.candidateKey === image.candidateKey;
      return `<label class="import-style-image-option ${selected ? "is-selected" : ""}">
        <input type="radio" name="${escapeHtml(radioName)}" data-import-image-candidate data-source-id="${escapeHtml(sourceFile.id)}" data-draft-key="${escapeHtml(draftKey)}" value="${escapeHtml(image.candidateKey)}" ${selected ? "checked" : ""} />
        <span class="import-style-image-option-index">候选 ${index + 1}</span>
        <a href="${escapeHtml(importStyleImageContentUrl(sourceFile.id, image.candidateKey))}" target="_blank" rel="noopener" title="打开候选原图">
          <img src="${escapeHtml(importStyleImageContentUrl(sourceFile.id, image.candidateKey))}" alt="${escapeHtml(image.originalName)}" loading="lazy" />
        </a>
        <small>${escapeHtml(provenanceLabel(image.provenance))} · ${(image.sizeBytes / 1024).toFixed(1)} KB</small>
      </label>`;
    })
    .join("");
  const excluded = selection.decision === "exclude";
  return `<div class="import-style-image-candidates ${selection.decision ? "is-resolved" : "is-unresolved"}" data-import-image-card>
    <div class="import-style-image-candidates-title"><b>${selection.decision ? "图片已确认" : "请选择对应图片"}</b><small>${escapeHtml(issue?.message ?? "从候选图片中选择该 PO 对应的款式图片。")}</small></div>
    <div class="import-style-image-options">${options}</div>
    <label class="import-style-image-none ${excluded ? "is-selected" : ""}"><input type="radio" name="${escapeHtml(radioName)}" data-import-image-exclude data-source-id="${escapeHtml(sourceFile.id)}" data-draft-key="${escapeHtml(draftKey)}" ${excluded ? "checked" : ""} /><span>暂不使用自动图片，导入后人工上传</span></label>
  </div>`;
}

function renderCandidate(
  sourceFile: SourceFileRecord,
  draftKey: string,
): string {
  const candidates = importStyleImageCandidatesForDraft(sourceFile, draftKey);
  const automatic = importStyleImageForDraft(sourceFile, draftKey);
  const requiresChoice = candidates.length > 1 || !automatic;
  return requiresChoice
    ? renderCandidateGallery(sourceFile, draftKey)
    : renderAutomaticCandidate(sourceFile, draftKey);
}

function enhanceRow(row: HTMLElement, sourceFile: SourceFileRecord): void {
  const draftInput = row.querySelector<HTMLInputElement>("[data-import-draft]");
  const draftIndex = Number(draftInput?.dataset.importDraft);
  if (!Number.isInteger(draftIndex)) return;
  const draftKey = sourceDraftKey(sourceFile, draftIndex);
  const imageCell = row.querySelector<HTMLTableCellElement>("td:first-child");
  if (!draftKey || !imageCell) return;
  const selection = importStyleImageSelection(sourceFile, draftKey);
  const enhancementKey = `${sourceFile.id}:${draftKey}:${sourceFile.updatedAt}:${selection.decision ?? "pending"}:${selection.candidateKey ?? "none"}`;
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

function invalidateSourceFile(sourceFileId: string): void {
  document
    .querySelectorAll<HTMLElement>(
      `.import-batch-file[data-import-source-id="${CSS.escape(sourceFileId)}"] td:first-child`,
    )
    .forEach((cell) => {
      delete cell.dataset.importImageKey;
    });
  enhanceImportPreview();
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
    const target = event.target as HTMLInputElement;
    const sourceFileId = target.dataset.sourceId;
    const draftKey = target.dataset.draftKey;
    if (!sourceFileId || !draftKey) return;
    if (target.matches("[data-import-image-candidate]")) {
      selectImportStyleImageCandidate(sourceFileId, draftKey, target.value);
      invalidateSourceFile(sourceFileId);
      return;
    }
    if (target.matches("[data-import-image-exclude]")) {
      excludeImportStyleImage(sourceFileId, draftKey);
      invalidateSourceFile(sourceFileId);
      return;
    }
    if (target.matches("[data-import-image-toggle]")) {
      const candidateKey = target.dataset.candidateKey;
      if (!candidateKey) return;
      if (target.checked) {
        selectImportStyleImageCandidate(sourceFileId, draftKey, candidateKey);
      } else {
        excludeImportStyleImage(sourceFileId, draftKey);
      }
      invalidateSourceFile(sourceFileId);
    }
  });
  scheduleEnhancement();
}

if (typeof document !== "undefined") installImportImageReview();
