import { beforeEach, describe, expect, it } from "vitest";

import {
  applyImportStyleImageDecisions,
  clearImportStyleImageReviewState,
  importStyleImageCandidates,
  importStyleImageContentUrl,
  registerImportSourceFile,
  setImportStyleImageDecision,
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
      ],
      issues: [],
      styleImages: [
        {
          draftKey: "PO 1/BLUE",
          mediaType: "image/png",
          originalName: "style.png",
          provenance: { cell: "1:4", sheet: "PO" },
          sha256: "b".repeat(64),
          sizeBytes: 1_024,
        },
        {
          draftKey: "PO-2",
          mediaType: "image/svg+xml",
          originalName: "unsafe.svg",
          provenance: {},
          sha256: "c".repeat(64),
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

  it("accepts only safe image descriptors and creates an encoded preview URL", () => {
    const source = sourceFile();
    expect(importStyleImageCandidates(source)).toHaveLength(1);
    expect(importStyleImageContentUrl(source.id, "PO 1/BLUE")).toBe(
      "/api/v1/imports/10000000-0000-4000-8000-000000000099/style-image?draftKey=PO%201%2FBLUE",
    );
  });

  it("defaults a real candidate to accept and preserves an explicit exclusion", () => {
    const source = registerImportSourceFile(sourceFile());
    const body = {
      reason: "review",
      drafts: [
        { draftKey: "PO 1/BLUE", extraData: {} },
        { draftKey: "PO-2", extraData: {} },
      ],
    };
    expect(applyImportStyleImageDecisions(source.id, body)).toMatchObject({
      drafts: [
        { draftKey: "PO 1/BLUE", styleImageDecision: "accept" },
        { draftKey: "PO-2" },
      ],
    });

    setImportStyleImageDecision(source.id, "PO 1/BLUE", "exclude");
    expect(applyImportStyleImageDecisions(source.id, body)).toMatchObject({
      drafts: [
        { draftKey: "PO 1/BLUE", styleImageDecision: "exclude" },
        { draftKey: "PO-2" },
      ],
    });
  });

  it("removes a stale client decision when the latest metadata has no candidate", () => {
    const source = registerImportSourceFile(sourceFile());
    const result = applyImportStyleImageDecisions(source.id, {
      drafts: [{ draftKey: "PO-2", styleImageDecision: "accept" }],
    });
    expect(result).toEqual({ drafts: [{ draftKey: "PO-2" }] });
  });
});
