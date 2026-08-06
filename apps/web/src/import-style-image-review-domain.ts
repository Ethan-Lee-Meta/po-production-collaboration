import type { SourceFileRecord } from "./types.js";

export type ImportStyleImageDecision = "accept" | "exclude";

export interface ImportStyleImageCandidate {
  draftKey: string;
  mediaType: "image/jpeg" | "image/png" | "image/webp";
  originalName: string;
  provenance: Record<string, unknown>;
  sha256: string;
  sizeBytes: number;
}

const sourceFiles = new Map<string, SourceFileRecord>();
const decisions = new Map<string, ImportStyleImageDecision>();

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : null;
}

function candidate(value: unknown): ImportStyleImageCandidate | null {
  const item = record(value);
  if (!item) return null;
  const mediaType = item.mediaType;
  if (
    typeof item.draftKey !== "string" ||
    item.draftKey.length === 0 ||
    (mediaType !== "image/jpeg" &&
      mediaType !== "image/png" &&
      mediaType !== "image/webp") ||
    typeof item.originalName !== "string" ||
    item.originalName.length === 0 ||
    typeof item.sha256 !== "string" ||
    !/^[a-f0-9]{64}$/i.test(item.sha256) ||
    typeof item.sizeBytes !== "number" ||
    !Number.isSafeInteger(item.sizeBytes) ||
    item.sizeBytes <= 0
  ) {
    return null;
  }
  return {
    draftKey: item.draftKey,
    mediaType,
    originalName: item.originalName,
    provenance: record(item.provenance) ?? {},
    sha256: item.sha256,
    sizeBytes: item.sizeBytes,
  };
}

function decisionKey(sourceFileId: string, draftKey: string): string {
  return `${sourceFileId}:${draftKey}`;
}

export function registerImportSourceFile<T extends SourceFileRecord>(
  sourceFile: T,
): T {
  sourceFiles.set(sourceFile.id, sourceFile);
  return sourceFile;
}

export function registeredImportSourceFiles(): readonly SourceFileRecord[] {
  return [...sourceFiles.values()];
}

export function importStyleImageCandidates(
  sourceFile: SourceFileRecord,
): readonly ImportStyleImageCandidate[] {
  if (!Array.isArray(sourceFile.metadata.styleImages)) return [];
  return sourceFile.metadata.styleImages.flatMap((value) => {
    const parsed = candidate(value);
    return parsed ? [parsed] : [];
  });
}

export function importStyleImageForDraft(
  sourceFile: SourceFileRecord,
  draftKey: string,
): ImportStyleImageCandidate | null {
  return (
    importStyleImageCandidates(sourceFile).find(
      (item) => item.draftKey === draftKey,
    ) ?? null
  );
}

export function importStyleImageDecision(
  sourceFileId: string,
  draftKey: string,
): ImportStyleImageDecision {
  return decisions.get(decisionKey(sourceFileId, draftKey)) ?? "accept";
}

export function setImportStyleImageDecision(
  sourceFileId: string,
  draftKey: string,
  decision: ImportStyleImageDecision,
): void {
  decisions.set(decisionKey(sourceFileId, draftKey), decision);
}

export function importStyleImageContentUrl(
  sourceFileId: string,
  draftKey: string,
): string {
  return `/api/v1/imports/${encodeURIComponent(sourceFileId)}/style-image?draftKey=${encodeURIComponent(draftKey)}`;
}

export function applyImportStyleImageDecisions(
  sourceFileId: string,
  body: Record<string, unknown>,
): Record<string, unknown> {
  const sourceFile = sourceFiles.get(sourceFileId);
  if (!sourceFile || !Array.isArray(body.drafts)) return body;
  return {
    ...body,
    drafts: body.drafts.map((value) => {
      const draft = record(value);
      if (!draft || typeof draft.draftKey !== "string") return value;
      const image = importStyleImageForDraft(sourceFile, draft.draftKey);
      if (!image) {
        const { styleImageDecision: _decision, ...unchanged } = draft;
        return unchanged;
      }
      return {
        ...draft,
        styleImageDecision: importStyleImageDecision(
          sourceFileId,
          draft.draftKey,
        ),
      };
    }),
  };
}

export function clearImportStyleImageReviewState(): void {
  sourceFiles.clear();
  decisions.clear();
}
