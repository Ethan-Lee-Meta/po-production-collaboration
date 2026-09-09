import { describe, expect, it } from "vitest";

import { importReviewDraftSchema } from "./imports.js";

describe("importReviewDraftSchema", () => {
  const sourceOnlyDraft = {
    draftKey: "PO-1001",
    customerCode: "next_uk",
    poNumber: "PO-1001",
    customerStyle: "STYLE-8",
    descriptionOriginal: "Original knit cardigan",
    colorOriginal: "Navy",
    destinationCountry: "gb",
    orderedQuantity: 240,
    orderDate: "2026-07-20",
    exFactoryDate: "2026-09-10",
    extraData: {},
  };

  it("accepts source-only PO data without Chinese description or color", () => {
    const parsed = importReviewDraftSchema.parse(sourceOnlyDraft);

    expect(parsed).toMatchObject({
      customerCode: "NEXT_UK",
      destinationCountry: "GB",
      descriptionOriginal: "Original knit cardigan",
      colorOriginal: "Navy",
    });
    expect(parsed.descriptionZh).toBeUndefined();
    expect(parsed.colorZh).toBeUndefined();
  });

  it("normalizes explicit batch numbers and rejects invalid or overflowing numbers", () => {
    expect(
      importReviewDraftSchema.parse({
        ...sourceOnlyDraft,
        batchNumber: " k27 ",
      }).batchNumber,
    ).toBe("K27");
    for (const batchNumber of [
      "",
      "27",
      "K0",
      "K01",
      "K-1",
      "K1.5",
      "K9999999999999999999",
    ]) {
      expect(
        importReviewDraftSchema.safeParse({ ...sourceOnlyDraft, batchNumber })
          .success,
      ).toBe(false);
    }
  });

  it("accepts explicit image decisions and a bounded candidate key", () => {
    expect(
      importReviewDraftSchema.parse({
        ...sourceOnlyDraft,
        styleImageCandidateKey: "pdf:p1-image-4:abc123",
        styleImageDecision: "accept",
      }),
    ).toMatchObject({
      styleImageCandidateKey: "pdf:p1-image-4:abc123",
      styleImageDecision: "accept",
    });
    expect(
      importReviewDraftSchema.parse({
        ...sourceOnlyDraft,
        styleImageDecision: "exclude",
      }),
    ).toMatchObject({ styleImageDecision: "exclude" });
  });

  it("rejects unsupported decisions and oversized candidate keys", () => {
    expect(() =>
      importReviewDraftSchema.parse({
        ...sourceOnlyDraft,
        styleImageDecision: "later",
      }),
    ).toThrow();
    expect(() =>
      importReviewDraftSchema.parse({
        ...sourceOnlyDraft,
        styleImageCandidateKey: "x".repeat(181),
        styleImageDecision: "accept",
      }),
    ).toThrow();
  });
});
