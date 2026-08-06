import { Readable } from "node:stream";

import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import type {
  ExtractedField,
  NormalizedPurchaseOrderDraft,
  ParserFile,
} from "./contracts.js";
import { extractStyleImages } from "./style-image-extractor.js";

const onePixelPng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);

function paddedPngBase64(marker: number): string {
  return `data:image/png;base64,${Buffer.concat([
    onePixelPng,
    Buffer.alloc(700, marker),
  ]).toString("base64")}`;
}

function parserFile(buffer: Buffer): ParserFile {
  return {
    id: "style-image-xlsx",
    mediaType:
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    open: () => Readable.from(buffer),
    originalName: "NEXT contract.xlsx",
    sizeBytes: buffer.length,
  };
}

function field(groupKey: string, cell: string): ExtractedField {
  return {
    confidence: 1,
    groupKey,
    key: "customerStyle",
    normalizedValue: groupKey,
    originalValue: groupKey,
    provenance: { cell, sheet: "Contract Confirmation" },
  };
}

function draft(draftKey: string): NormalizedPurchaseOrderDraft {
  return { draftKey, extraData: {} };
}

describe("style image extraction", () => {
  it("associates xlsx images with the nearest draft block", async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Contract Confirmation");
    sheet.getCell("B6").value = "STYLE-A";
    sheet.getCell("B26").value = "STYLE-B";
    const firstImage = workbook.addImage({
      base64: paddedPngBase64(1),
      extension: "png",
    });
    const secondImage = workbook.addImage({
      base64: paddedPngBase64(2),
      extension: "png",
    });
    sheet.addImage(firstImage, {
      tl: { col: 0, row: 4 },
      ext: { height: 160, width: 120 },
    });
    sheet.addImage(secondImage, {
      tl: { col: 0, row: 24 },
      ext: { height: 160, width: 120 },
    });
    const binary = Buffer.from(await workbook.xlsx.writeBuffer());

    const result = await extractStyleImages(
      parserFile(binary),
      [field("STYLE-A", "B6"), field("STYLE-B", "B26")],
      [draft("STYLE-A"), draft("STYLE-B")],
    );

    expect(result.issues).toEqual([]);
    expect(result.styleImages).toHaveLength(2);
    expect(result.styleImages.map(({ draftKey }) => draftKey).sort()).toEqual([
      "STYLE-A",
      "STYLE-B",
    ]);
    expect(result.styleImages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          candidateKey: expect.stringMatching(/^xlsx:/),
          draftKey: "STYLE-A",
          eligibleDraftKeys: ["STYLE-A"],
          mediaType: "image/png",
          pixelHeight: 160,
          pixelWidth: 120,
          provenance: expect.objectContaining({
            sheet: "Contract Confirmation",
          }),
        }),
      ]),
    );
    expect(new Set(result.styleImages.map(({ candidateKey }) => candidateKey)))
      .toHaveProperty("size", 2);
  });

  it("does not assign one xlsx image to multiple drafts", async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Contract Confirmation");
    const imageId = workbook.addImage({
      base64: paddedPngBase64(3),
      extension: "png",
    });
    sheet.addImage(imageId, {
      tl: { col: 0, row: 4 },
      ext: { height: 160, width: 120 },
    });
    const binary = Buffer.from(await workbook.xlsx.writeBuffer());

    const result = await extractStyleImages(
      parserFile(binary),
      [field("STYLE-A", "B6"), field("STYLE-B", "B8")],
      [draft("STYLE-A"), draft("STYLE-B")],
    );

    expect(result.styleImages).toHaveLength(1);
    expect(result.styleImages[0]).toMatchObject({
      draftKey: "STYLE-A",
      eligibleDraftKeys: ["STYLE-A"],
    });
  });
});
