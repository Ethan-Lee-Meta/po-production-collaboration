import { Readable } from "node:stream";

import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { readParserFile } from "../content-cache.js";
import type { ParserFile } from "../contracts.js";
import { readXlsx } from "./xlsx-reader.js";

function parserFile(buffer: Buffer, open: () => void): ParserFile {
  return {
    id: "test-file",
    mediaType:
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    open: () => {
      open();
      return Readable.from(buffer);
    },
    originalName: "sample.xlsx",
    sizeBytes: buffer.length,
  };
}

describe("parser content readers", () => {
  it("reads and caches the source stream once", async () => {
    let opens = 0;
    const file = parserFile(Buffer.from("source"), () => {
      opens += 1;
    });

    const [first, second] = await Promise.all([
      readParserFile(file),
      readParserFile(file),
    ]);

    expect(first.toString()).toBe("source");
    expect(second).toBe(first);
    expect(opens).toBe(1);
  });

  it("preserves worksheet and merged-cell provenance", async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("PO");
    sheet.mergeCells("A1:C1");
    sheet.getCell("A1").value = "Merged description";
    sheet.getCell("A2").value = "Item Number";
    sheet.getCell("B2").value = "V89146";
    const binary = await workbook.xlsx.writeBuffer();
    const file = parserFile(Buffer.from(binary), () => undefined);

    const content = await readXlsx(file);

    expect(content.sheets).toHaveLength(1);
    expect(content.sheets[0]?.name).toBe("PO");
    expect(content.sheets[0]?.cells).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ address: "A1", text: "Merged description" }),
        expect.objectContaining({ address: "B2", text: "V89146" }),
      ]),
    );
  });
});
