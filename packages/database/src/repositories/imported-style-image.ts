export const IMPORTED_STYLE_IMAGE_EXTRA_KEY = "styleImageImport";

export interface StoredImportedStyleImage {
  draftKey: string;
  mediaType: "image/jpeg" | "image/png" | "image/webp";
  originalName: string;
  provenance: Record<string, unknown>;
  sha256: string;
  sizeBytes: number;
  storageKey: string;
}

export interface ImportedStyleImageDescriptor
  extends StoredImportedStyleImage {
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
): StoredImportedStyleImage["mediaType"] | null {
  return value === "image/jpeg" ||
    value === "image/png" ||
    value === "image/webp"
    ? value
    : null;
}

export function storedImportedStyleImage(
  value: unknown,
): StoredImportedStyleImage | null {
  const candidate = record(value);
  if (!candidate) return null;
  const type = mediaType(candidate.mediaType);
  if (
    typeof candidate.draftKey !== "string" ||
    candidate.draftKey.length === 0 ||
    !type ||
    typeof candidate.originalName !== "string" ||
    candidate.originalName.length === 0 ||
    typeof candidate.sha256 !== "string" ||
    !/^[a-f0-9]{64}$/i.test(candidate.sha256) ||
    typeof candidate.sizeBytes !== "number" ||
    !Number.isSafeInteger(candidate.sizeBytes) ||
    candidate.sizeBytes <= 0 ||
    typeof candidate.storageKey !== "string" ||
    candidate.storageKey.length === 0
  ) {
    return null;
  }
  return {
    draftKey: candidate.draftKey,
    mediaType: type,
    originalName: candidate.originalName,
    provenance: record(candidate.provenance) ?? {},
    sha256: candidate.sha256,
    sizeBytes: candidate.sizeBytes,
    storageKey: candidate.storageKey,
  };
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

export function importedStyleImageForDraft(
  metadata: Record<string, unknown>,
  draftKey: string,
): StoredImportedStyleImage | null {
  if (!Array.isArray(metadata.styleImages)) return null;
  for (const value of metadata.styleImages) {
    const image = storedImportedStyleImage(value);
    if (image?.draftKey === draftKey) return image;
  }
  return null;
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
