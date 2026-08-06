import { describe, expect, it } from "vitest";

import {
  publicImportMetadata,
  publicSourceFile,
} from "./import-public-record.js";

describe("public import records", () => {
  it("removes source and image storage internals without mutating metadata", () => {
    const metadata = {
      drafts: [{ draftKey: "PO-1" }],
      styleImages: [
        {
          draftKey: "PO-1",
          originalName: "style.png",
          sha256: "a".repeat(64),
          storageKey: "style-images/internal/style.png",
        },
      ],
    };
    const record = {
      id: "source-1",
      metadata,
      originalName: "source.xlsx",
      storageKey: "source-files/internal/source.xlsx",
      storedName: "source.xlsx",
      uploadedBy: "user-1",
    };

    const safe = publicSourceFile(record);

    expect(safe).not.toHaveProperty("storageKey");
    expect(safe).not.toHaveProperty("storedName");
    expect(safe).not.toHaveProperty("uploadedBy");
    expect(safe.metadata.styleImages).toEqual([
      expect.objectContaining({
        draftKey: "PO-1",
        originalName: "style.png",
      }),
    ]);
    expect(safe.metadata.styleImages).not.toEqual([
      expect.objectContaining({ storageKey: expect.anything() }),
    ]);
    expect(metadata.styleImages[0]).toHaveProperty(
      "storageKey",
      "style-images/internal/style.png",
    );
  });

  it("preserves metadata that contains no image candidates", () => {
    const metadata = { drafts: [], issues: [] };
    expect(publicImportMetadata(metadata)).toBe(metadata);
  });
});
