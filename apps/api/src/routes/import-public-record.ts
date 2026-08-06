export function publicImportMetadata(
  metadata: Record<string, unknown>,
): Record<string, unknown> {
  if (!Array.isArray(metadata.styleImages)) return metadata;
  return {
    ...metadata,
    styleImages: metadata.styleImages.map((value) => {
      if (typeof value !== "object" || value === null) return value;
      const { storageKey: _storageKey, ...safe } = value as Record<
        string,
        unknown
      >;
      return safe;
    }),
  };
}

export function publicSourceFile<
  T extends {
    metadata: Record<string, unknown>;
    storageKey: string;
    storedName: string;
    uploadedBy: string | null;
  },
>(record: T): Omit<T, "storageKey" | "storedName" | "uploadedBy"> {
  const {
    storageKey: _storageKey,
    storedName: _storedName,
    uploadedBy: _uploadedBy,
    ...safe
  } = record;
  return {
    ...safe,
    metadata: publicImportMetadata(record.metadata),
  } as Omit<T, "storageKey" | "storedName" | "uploadedBy">;
}
