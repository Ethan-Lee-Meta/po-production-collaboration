import type { SourceFileRecord } from "./types.js";

export type ImportStyleImageDecision = "accept" | "exclude";

export interface ImportStyleImageCandidate {
  candidateKey: string;
  draftKey?: string | undefined;
  eligibleDraftKeys: readonly string[];
  mediaType: "image/jpeg" | "image/png" | "image/webp";
  originalName: string;
  provenance: Record<string, unknown>;
  sha256: string;
  sizeBytes: number;
}

export interface ImportStyleImageSelection {
  candidateKey?: string | undefined;
  decision?: ImportStyleImageDecision | undefined;
}

const sourceFiles = new Map<string, SourceFileRecord>();
const selections = new Map<string, ImportStyleImageSelection>();

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : null;
}

function stringList(value: unknown): readonly string[] | null {
  if (!Array.isArray(value)) return null;
  const items = [
    ...new Set(
      value.filter(
        (item): item is string =>
          typeof item === "string" && item.trim().length > 0,
      ),
    ),
  ];
  return items.length > 0 ? items : null;
}

function legacyCandidateKey(draftKey: string, sha256: string): string {
  return `legacy:${draftKey}:${sha256.slice(0, 20)}`;
}

function resolveCandidateKey(
  value: unknown,
  draftKey: string | undefined,
  sha256: string | null,
): string | null {
  if (value === undefined) {
    if (!draftKey || !sha256) return null;
    const legacy = legacyCandidateKey(draftKey, sha256);
    return legacy.length <= 180 ? legacy : null;
  }
  return typeof value === "string" && value.length > 0 && value.length <= 180
    ? value
    : null;
}

function candidate(value: unknown): ImportStyleImageCandidate | null {
  const item = record(value);
  if (!item) return null;
  const mediaType = item.mediaType;
  const draftKey =
    typeof item.draftKey === "string" && item.draftKey.length > 0
      ? item.draftKey
      : undefined;
  const sha256 =
    typeof item.sha256 === "string" && /^[a-f0-9]{64}$/i.test(item.sha256)
      ? item.sha256
      : null;
  const eligibleDraftKeys =
    stringList(item.eligibleDraftKeys) ?? (draftKey ? [draftKey] : null);
  const resolvedCandidateKey = resolveCandidateKey(
    item.candidateKey,
    draftKey,
    sha256,
  );
  if (
    !resolvedCandidateKey ||
    !eligibleDraftKeys ||
    (draftKey && !eligibleDraftKeys.includes(draftKey)) ||
    (mediaType !== "image/jpeg" &&
      mediaType !== "image/png" &&
      mediaType !== "image/webp") ||
    typeof item.originalName !== "string" ||
    item.originalName.length === 0 ||
    !sha256 ||
    typeof item.sizeBytes !== "number" ||
    !Number.isSafeInteger(item.sizeBytes) ||
    item.sizeBytes <= 0
  ) {
    return null;
  }
  return {
    candidateKey: resolvedCandidateKey,
    ...(draftKey ? { draftKey } : {}),
    eligibleDraftKeys,
    mediaType,
    originalName: item.originalName,
    provenance: record(item.provenance) ?? {},
    sha256,
    sizeBytes: item.sizeBytes,
  };
}

function selectionKey(sourceFileId: string, draftKey: string): string {
  return `${sourceFileId}:${draftKey}`;
}

function clearStaleSelections(sourceFile: SourceFileRecord): void {
  const prefix = `${sourceFile.id}:`;
  for (const [key, selection] of selections) {
    if (!key.startsWith(prefix)) continue;
    const draftKey = key.slice(prefix.length);
    const candidates = importStyleImageCandidatesForDraft(sourceFile, draftKey);
    if (
      candidates.length === 0 ||
      (selection.candidateKey &&
        !candidates.some(
          (candidate) => candidate.candidateKey === selection.candidateKey,
        ))
    ) {
      selections.delete(key);
    }
  }
}

export function registerImportSourceFile<T extends SourceFileRecord>(
  sourceFile: T,
): T {
  sourceFiles.set(sourceFile.id, sourceFile);
  clearStaleSelections(sourceFile);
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

export function importStyleImageCandidatesForDraft(
  sourceFile: SourceFileRecord,
  draftKey: string,
): readonly ImportStyleImageCandidate[] {
  return importStyleImageCandidates(sourceFile).filter((item) =>
    item.eligibleDraftKeys.includes(draftKey),
  );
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

export function importStyleImageSelection(
  sourceFile: SourceFileRecord,
  draftKey: string,
): ImportStyleImageSelection {
  const explicit = selections.get(selectionKey(sourceFile.id, draftKey));
  if (explicit) return explicit;
  const automatic = importStyleImageForDraft(sourceFile, draftKey);
  return automatic
    ? { candidateKey: automatic.candidateKey, decision: "accept" }
    : {};
}

export function selectImportStyleImageCandidate(
  sourceFileId: string,
  draftKey: string,
  candidateKey: string,
): void {
  for (const [key, value] of selections) {
    if (
      key.startsWith(`${sourceFileId}:`) &&
      key !== selectionKey(sourceFileId, draftKey) &&
      value.candidateKey === candidateKey
    ) {
      selections.set(key, {});
    }
  }
  selections.set(selectionKey(sourceFileId, draftKey), {
    candidateKey,
    decision: "accept",
  });
}

export function excludeImportStyleImage(
  sourceFileId: string,
  draftKey: string,
): void {
  selections.set(selectionKey(sourceFileId, draftKey), {
    decision: "exclude",
  });
}

export function importStyleImageContentUrl(
  sourceFileId: string,
  candidateKey: string,
): string {
  return `/api/v1/imports/${encodeURIComponent(sourceFileId)}/style-image?candidateKey=${encodeURIComponent(candidateKey)}`;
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
      const candidates = importStyleImageCandidatesForDraft(
        sourceFile,
        draft.draftKey,
      );
      const {
        styleImageCandidateKey: _candidateKey,
        styleImageDecision: _decision,
        ...base
      } = draft;
      if (candidates.length === 0) return base;
      const selection = importStyleImageSelection(sourceFile, draft.draftKey);
      if (selection.decision === "exclude") {
        return { ...base, styleImageDecision: "exclude" };
      }
      if (selection.decision === "accept" && selection.candidateKey) {
        return {
          ...base,
          styleImageCandidateKey: selection.candidateKey,
          styleImageDecision: "accept",
        };
      }
      return base;
    }),
  };
}

export function clearImportStyleImageReviewState(): void {
  sourceFiles.clear();
  selections.clear();
}
