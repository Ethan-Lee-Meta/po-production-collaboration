import { beforeEach, describe, expect, it } from "vitest";

import {
  applyImportStyleImageDecisions,
  clearImportStyleImageReviewState,
  excludeImportStyleImage,
  importStyleImageCandidates,
  importStyleImageCandidatesForDraft,
  importStyleImageContentUrl,
  importStyleImageSelection,
  registerImportSourceFile,
  selectImportStyleImageCandidate,
} from "./import-style-image-review-domain.js";
import type { SourceFileRecord } from "./types.js";

function sourceFile(): SourceFileRecord {
  return {
    id: "10000000-0000-4000-8000-000000000099",
    customerId: null,
    customerCode: "WALLIS",
    customerName: "Wallis",
    purchaseOrderId: null,
    sha256: "a".repeat(64),
    originalName: "source.xlsx",
    mediaType:
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    sizeBytes: 2_048,
    state: "review",
    parserKey: "test-parser",
    parserVersion: "1.0.0",
    metadata: {
      drafts: [
        { draftKey: "PO 1/BLUE", extraData: {} },
        { draftKey: "PO-2", extraData: {} },
        { draftKey: "PO-3", extraData: {} },
      ],
      issues: [],
      styleImages: [
        {
          candidateKey: "xlsx:auto/blue",
          draftKey: "PO 1/BLUE",
          eligibleDraftKeys: ["PO 1/BLUE"],
          mediaType: "image/png",
          originalName: "style.png",
          provenance: { cell: "1:4", sheet: "PO" },
          sha256: "b".repeat(64),
          sizeBytes: 1_024,
        },
        {
          candidateKey: "pdf:candidate-1",
          eligibleDraftKeys: ["PO-2", "PO-3"],
          mediaType: "image/png",
          originalName: "candidate-1.png",
          provenance: { page: 2 },
          sha256: "c".repeat(64),
          sizeBytes: 2_048,
        },
        {
          candidateKey: "pdf:candidate-2",
          eligibleDraftKeys: ["PO-2", "PO-3"],
          mediaType: "image/png",
          originalName: "candidate-2.png",
          provenance: { page: 2 },
          sha256: "d".repeat(64),
          sizeBytes: 2_048,
        },
        {
          candidateKey: "unsafe",
          eligibleDraftKeys: ["PO-2"],
          mediaType: "image/svg+xml",
          originalName: "unsafe.svg",
          provenance: {},
          sha256: "e".repeat(64),
          sizeBytes: 512,
        },
      ],
    },
    createdAt: "2026-08-06T12:00:00.000Z",
    updatedAt: "2026-08-06T12:01:00.000Z",
  };
}

describe("import style image review domain", () => {
  beforeEach(() => clearImportStyleImageReviewState());

  it("accepts safe candidates, scopes them by draft, and encodes preview URLs", () => {
    const source = sourceFile();
    expect(importStyleImageCandidates(source)).toHaveLength(3);
    expect(importStyleImageCandidatesForDraft(source, "PO-2")).toHaveLength(2);
    expect(importStyleImageContentUrl(source.id, "pdf:candidate/1")).toBe(
      "/api/v1/imports/10000000-0000-4000-8000-000000000099/style-image?candidateKey=pdf%3Acandidate%2F1",
    );
  });

  it("rejects an oversized explicit candidate key instead of treating it as legacy", () => {
    const source = sourceFile();
    const styleImages = Array.isArray(source.metadata.styleImages)
      ? [
          ...source.metadata.styleImages,
          {
            candidateKey: "x".repeat(181),
            draftKey: "PO-2",
            eligibleDraftKeys: ["PO-2"],
            mediaType: "image/png",
            originalName: "oversized.png",
            provenance: { page: 2 },
            sha256: "f".repeat(64),
            sizeBytes: 1_024,
          },
        ]
      : [];
    const malformed = {
      ...source,
      metadata: { ...source.metadata, styleImages },
    };

    expect(importStyleImageCandidates(malformed)).toHaveLength(3);
  });

  it("defaults an automatic binding to accept but leaves ambiguous candidates unresolved", () => {
    const source = registerImportSourceFile(sourceFile());
    const body = {
      reason: "review",
      drafts: [
        { draftKey: "PO 1/BLUE", extraData: {} },
        { draftKey: "PO-2", extraData: {} },
      ],
    };
    expect(applyImportStyleImageDecisions(source.id, body)).toEqual({
      reason: "review",
      drafts: [
        {
          draftKey: "PO 1/BLUE",
          extraData: {},
          styleImageCandidateKey: "xlsx:auto/blue",
          styleImageDecision: "accept",
        },
        { draftKey: "PO-2", extraData: {} },
      ],
    });
  });

  it("records candidate selection, explicit exclusion, and releases duplicate choices", () => {
    const source = registerImportSourceFile(sourceFile());
    selectImportStyleImageCandidate(source.id, "PO-2", "pdf:candidate-1");
    expect(importStyleImageSelection(source, "PO-2")).toEqual({
      candidateKey: "pdf:candidate-1",
      decision: "accept",
    });

    selectImportStyleImageCandidate(source.id, "PO-3", "pdf:candidate-1");
    expect(importStyleImageSelection(source, "PO-2")).toEqual({});
    expect(importStyleImageSelection(source, "PO-3")).toEqual({
      candidateKey: "pdf:candidate-1",
      decision: "accept",
    });

    excludeImportStyleImage(source.id, "PO-2");
    expect(
      applyImportStyleImageDecisions(source.id, {
        drafts: [{ draftKey: "PO-2" }, { draftKey: "PO-3" }],
      }),
    ).toEqual({
      drafts: [
        { draftKey: "PO-2", styleImageDecision: "exclude" },
        {
          draftKey: "PO-3",
          styleImageCandidateKey: "pdf:candidate-1",
          styleImageDecision: "accept",
        },
      ],
    });
  });

  it("clears an explicit selection when refreshed metadata removes its candidate", () => {
    const source = registerImportSourceFile(sourceFile());
    selectImportStyleImageCandidate(source.id, "PO-2", "pdf:candidate-1");

    const refreshedSource = sourceFile();
    const styleImages = Array.isArray(refreshedSource.metadata.styleImages)
      ? refreshedSource.metadata.styleImages.filter((value) => {
          const item =
            typeof value === "object" && value !== null
              ? (value as Record<string, unknown>)
              : null;
          return item?.candidateKey !== "pdf:candidate-1";
        })
      : [];
    const refreshed = registerImportSourceFile({
      ...refreshedSource,
      metadata: { ...refreshedSource.metadata, styleImages },
      updatedAt: "2026-08-06T12:02:00.000Z",
    });

    expect(importStyleImageSelection(refreshed, "PO-2")).toEqual({});
    expect(
      applyImportStyleImageDecisions(refreshed.id, {
        drafts: [{ draftKey: "PO-2" }],
      }),
    ).toEqual({ drafts: [{ draftKey: "PO-2" }] });
  });

  it("removes stale client image fields when the latest metadata has no candidate", () => {
    const source = registerImportSourceFile(sourceFile());
    const result = applyImportStyleImageDecisions(source.id, {
      drafts: [
        {
          draftKey: "UNKNOWN",
          styleImageCandidateKey: "stale",
          styleImageDecision: "accept",
        },
      ],
    });
    expect(result).toEqual({ drafts: [{ draftKey: "UNKNOWN" }] });
  });
});
