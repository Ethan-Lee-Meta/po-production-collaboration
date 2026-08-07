import { describe, expect, it } from "vitest";

import {
  bindImportedStyleImageCandidate,
  importedStyleImageCandidate,
  importedStyleImageCandidatesForDraft,
  importedStyleImageForDraft,
  storedImportedStyleImageCandidate,
} from "./imported-style-image.js";

const shared = {
  mediaType: "image/png",
  originalName: "style.png",
  provenance: { page: 2 },
  sha256: "a".repeat(64),
  sizeBytes: 1_024,
  storageKey: "style-images/aa/style.png",
};

describe("imported style image candidate metadata", () => {
  it("upgrades a legacy assigned image into a stable candidate", () => {
    const legacy = storedImportedStyleImageCandidate({
      ...shared,
      draftKey: "PO-LEGACY-1",
    });

    expect(legacy).toMatchObject({
      candidateKey: `legacy:PO-LEGACY-1:${"a".repeat(20)}`,
      draftKey: "PO-LEGACY-1",
      eligibleDraftKeys: ["PO-LEGACY-1"],
    });
    expect(
      importedStyleImageForDraft(
        { styleImages: [{ ...shared, draftKey: "PO-LEGACY-1" }] },
        "PO-LEGACY-1",
      ),
    ).toMatchObject({ candidateKey: expect.stringMatching(/^legacy:/) });
  });

  it("keeps an unbound candidate scoped to its eligible drafts", () => {
    const metadata = {
      styleImages: [
        {
          ...shared,
          candidateKey: "pdf:p2-image-1:abc123",
          eligibleDraftKeys: ["PO-1", "PO-2"],
        },
      ],
    };
    const candidate = importedStyleImageCandidate(
      metadata,
      "pdf:p2-image-1:abc123",
    );

    expect(importedStyleImageCandidatesForDraft(metadata, "PO-1")).toHaveLength(
      1,
    );
    expect(importedStyleImageCandidatesForDraft(metadata, "PO-3")).toEqual([]);
    expect(
      candidate && bindImportedStyleImageCandidate(candidate, "PO-2"),
    ).toMatchObject({ draftKey: "PO-2" });
    expect(
      candidate && bindImportedStyleImageCandidate(candidate, "PO-3"),
    ).toBeNull();
  });

  it("rejects malformed candidate metadata", () => {
    expect(
      storedImportedStyleImageCandidate({
        ...shared,
        candidateKey: "pdf:invalid",
        eligibleDraftKeys: [],
      }),
    ).toBeNull();
    expect(
      storedImportedStyleImageCandidate({
        ...shared,
        candidateKey: "pdf:invalid",
        eligibleDraftKeys: ["PO-1"],
        mediaType: "image/svg+xml",
      }),
    ).toBeNull();
    expect(
      storedImportedStyleImageCandidate({
        ...shared,
        candidateKey: "x".repeat(181),
        draftKey: "PO-1",
        eligibleDraftKeys: ["PO-1"],
      }),
    ).toBeNull();
  });
});
