export const IMPORTED_STYLE_IMAGE_EXTRA_KEY = "styleImageImport";

export interface StoredImportedStyleImageCandidate {
  candidateKey: string;
  draftKey?: string | undefined;
  eligibleDraftKeys: readonly string[];
  mediaType: "image/jpeg" | "image/png" | "image/webp";
  originalName: string;
  provenance: Record<string, unknown>;
  sha256: string;
  sizeBytes: number;
  storageKey: string;
}

export interface StoredImportedStyleImage
  extends StoredImportedStyleImageCandidate {
  draftKey: string;
}

export interface ImportedStyleImageDescriptor extends StoredImportedStyleImage {
  acceptedBy: string;
  sourceFileId: string;
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : null;
}

function mediaType(
  value: unknown,
): StoredImportedStyleImageCandidate["mediaType"] | null {
  return value === "image/jpeg" ||
    value === "image/png" ||
    value === "image/webp"
    ? value
    : null;
}

function draftKeys(value: unknown): readonly string[] | null {
  if (!Array.isArray(value)) return null;
  const keys = [
    ...new Set(
      value.filter(
        (item): item is string =>
          typeof item === "string" && item.trim().length > 0,
      ),
    ),
  ];
  return keys.length > 0 ? keys : null;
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

export function storedImportedStyleImageCandidate(
  value: unknown,
): StoredImportedStyleImageCandidate | null {
  const candidate = record(value);
  if (!candidate) return null;
  const type = mediaType(candidate.mediaType);
  const assignedDraftKey =
    typeof candidate.draftKey === "string" && candidate.draftKey.length > 0
      ? candidate.draftKey
      : undefined;
  const sha256 =
    typeof candidate.sha256 === "string" &&
    /^[a-f0-9]{64}$/i.test(candidate.sha256)
      ? candidate.sha256
      : null;
  const eligibleDraftKeys =
    draftKeys(candidate.eligibleDraftKeys) ??
    (assignedDraftKey ? [assignedDraftKey] : null);
  const resolvedCandidateKey = resolveCandidateKey(
    candidate.candidateKey,
    assignedDraftKey,
    sha256,
  );
  if (
    !resolvedCandidateKey ||
    !eligibleDraftKeys ||
    (assignedDraftKey && !eligibleDraftKeys.includes(assignedDraftKey)) ||
    !type ||
    typeof candidate.originalName !== "string" ||
    candidate.originalName.length === 0 ||
    !sha256 ||
    typeof candidate.sizeBytes !== "number" ||
    !Number.isSafeInteger(candidate.sizeBytes) ||
    candidate.sizeBytes <= 0 ||
    typeof candidate.storageKey !== "string" ||
    candidate.storageKey.length === 0
  ) {
    return null;
  }
  return {
    candidateKey: resolvedCandidateKey,
    ...(assignedDraftKey ? { draftKey: assignedDraftKey } : {}),
    eligibleDraftKeys,
    mediaType: type,
    originalName: candidate.originalName,
    provenance: record(candidate.provenance) ?? {},
    sha256,
    sizeBytes: candidate.sizeBytes,
    storageKey: candidate.storageKey,
  };
}

export function storedImportedStyleImage(
  value: unknown,
): StoredImportedStyleImage | null {
  const candidate = storedImportedStyleImageCandidate(value);
  return candidate?.draftKey ? (candidate as StoredImportedStyleImage) : null;
}

export function importedStyleImageDescriptor(
  value: unknown,
): ImportedStyleImageDescriptor | null {
  const stored = storedImportedStyleImage(value);
  const candidate = record(value);
  if (
    !stored ||
    !candidate ||
    typeof candidate.acceptedBy !== "string" ||
    candidate.acceptedBy.length === 0 ||
    typeof candidate.sourceFileId !== "string" ||
    candidate.sourceFileId.length === 0
  ) {
    return null;
  }
  return {
    ...stored,
    acceptedBy: candidate.acceptedBy,
    sourceFileId: candidate.sourceFileId,
  };
}

export function importedStyleImageFromExtraData(
  value: unknown,
): ImportedStyleImageDescriptor | null {
  const extraData = record(value);
  return extraData
    ? importedStyleImageDescriptor(extraData[IMPORTED_STYLE_IMAGE_EXTRA_KEY])
    : null;
}

export function importedStyleImageCandidates(
  metadata: Record<string, unknown>,
): readonly StoredImportedStyleImageCandidate[] {
  if (!Array.isArray(metadata.styleImages)) return [];
  return metadata.styleImages.flatMap((value) => {
    const candidate = storedImportedStyleImageCandidate(value);
    return candidate ? [candidate] : [];
  });
}

export function importedStyleImageCandidate(
  metadata: Record<string, unknown>,
  candidateKey: string,
): StoredImportedStyleImageCandidate | null {
  return (
    importedStyleImageCandidates(metadata).find(
      (candidate) => candidate.candidateKey === candidateKey,
    ) ?? null
  );
}

export function importedStyleImageCandidatesForDraft(
  metadata: Record<string, unknown>,
  draftKey: string,
): readonly StoredImportedStyleImageCandidate[] {
  return importedStyleImageCandidates(metadata).filter((candidate) =>
    candidate.eligibleDraftKeys.includes(draftKey),
  );
}

export function importedStyleImageForDraft(
  metadata: Record<string, unknown>,
  draftKey: string,
): StoredImportedStyleImage | null {
  for (const candidate of importedStyleImageCandidates(metadata)) {
    if (candidate.draftKey === draftKey) {
      return candidate as StoredImportedStyleImage;
    }
  }
  return null;
}

export function bindImportedStyleImageCandidate(
  candidate: StoredImportedStyleImageCandidate,
  draftKey: string,
): StoredImportedStyleImage | null {
  if (!candidate.eligibleDraftKeys.includes(draftKey)) return null;
  return { ...candidate, draftKey };
}

export function trustedImportExtraData(
  value: Record<string, unknown>,
  image: StoredImportedStyleImage | null,
  context: { acceptedBy: string; sourceFileId: string },
): Record<string, unknown> {
  const sanitized = { ...value };
  delete sanitized[IMPORTED_STYLE_IMAGE_EXTRA_KEY];
  if (image) {
    sanitized[IMPORTED_STYLE_IMAGE_EXTRA_KEY] = {
      ...image,
      acceptedBy: context.acceptedBy,
      sourceFileId: context.sourceFileId,
    } satisfies ImportedStyleImageDescriptor;
  }
  return sanitized;
}
