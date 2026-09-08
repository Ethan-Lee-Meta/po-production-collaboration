import { Readable } from "node:stream";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import type { ParserFile } from "../contracts.js";
import { ManualReviewParser } from "../manual-review-parser.js";
import {
  inferNextExFactoryDate,
  NextPurchaseOrderParser,
} from "../parsers/next-parser.js";
import { ParserRegistry } from "../registry.js";
import { normalizeXlsxXml } from "./normalize-xlsx.js";
import { readXlsx } from "./xlsx-reader.js";

const ns = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";

function file(buffer: Buffer): ParserFile {
  return {
    id: "synthetic-next",
    originalName: "contracts.xlsx",
    mediaType:
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    sizeBytes: buffer.length,
    open: () => Readable.from(buffer),
    submittedAt: new Date("2026-09-08T04:55:00Z"),
  };
}

async function fixture(count: number, prefixed: boolean): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Supplier contract report");
  sheet.getCell("C3").value = "Contract Confirmation Report";
  for (let index = 0; index < count; index++) {
    const start = 10 + index * 15;
    sheet.getCell(`C${start}`).value = "Item Number";
    sheet.getCell(`D${start}`).value = `STYLE-${index}`;
    sheet.getCell(`C${start + 1}`).value = "Item Description";
    sheet.getCell(`D${start + 1}`).value = "KNIT & <pattern>";
    for (const [col, value] of Object.entries({
      C: "Type",
      D: "Destination",
      E: "Transport Mode",
      F: "Contract No",
      H: "Ex-Factory Date",
      I: "Total",
      J: "Size",
    })) {
      sheet.getCell(`${col}${start + 9}`).value = value;
    }
    for (const [col, value] of Object.entries({
      C: "Retail",
      D: "NEXT UK",
      E: "Sea",
      F: `TEST-${index}`,
      H: "11/12",
      I: String(100 + index),
      J: "Quantity",
    })) {
      sheet.getCell(`${col}${start + 10}`).value = value;
    }
    sheet.getCell(`K${start + 10}`).value = 100 + index;
  }
  const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
  if (!prefixed) return buffer;
  const zip = await JSZip.loadAsync(buffer);
  for (const name of [
    "xl/workbook.xml",
    "xl/styles.xml",
    "xl/sharedStrings.xml",
    "xl/worksheets/sheet1.xml",
  ]) {
    const entry = zip.file(name);
    if (!entry) continue;
    let xml = await entry.async("string");
    if (name.includes("sheet1")) {
      xml = xml.replace(
        /(<row\b[^>]*>)([\s\S]*?)<\/row>/g,
        (whole, open: string, contents: string) => {
          const cells = contents.match(/<c\b[\s\S]*?<\/c>/g) ?? [];
          const left = cells.filter((cell) => !/ r="[JK]\d+"/.test(cell));
          const right = cells.filter((cell) => / r="[JK]\d+"/.test(cell));
          if (!right.length) return whole;
          const destination = cells.find((cell) => / r="D\d+"/.test(cell));
          const duplicate =
            contents.includes('r="K') && destination
              ? destination.replace("<c ", '<c s="1" ')
              : "";
          return `${open}${left.join("")}</row>${open}${duplicate}${right.join("")}</row>`;
        },
      );
    }
    xml = xml
      .replace(`xmlns="${ns}"`, `xmlns:x="${ns}"`)
      .replace(/<(\/?)([A-Za-z_][\w.-]*)(?=[\s/>])/g, "<$1x:$2");
    zip.file(name, xml);
  }
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}

describe("NEXT XLSX compatibility", () => {
  it("places autumn bookings for January and February in the following year", () => {
    const submitted = new Date("2026-09-08T04:55:00Z");
    expect(inferNextExFactoryDate("22/01", submitted)).toBe("2027-01-22");
    expect(inferNextExFactoryDate("02/02", submitted)).toBe("2027-02-02");
    expect(inferNextExFactoryDate("11/12", submitted)).toBe("2026-12-11");
    expect(inferNextExFactoryDate("09/10", submitted)).toBe("2026-10-09");
  });
  it.each([2, 10])(
    "reads all %i contracts from prefixed XML and split rows",
    async (count) => {
      const input = file(await fixture(count, true));
      const registry = new ParserRegistry(
        [new NextPurchaseOrderParser()],
        new ManualReviewParser(),
      );
      const result = await registry.parse(input);
      expect(result.parserKey).toBe("next-po-xlsx");
      expect(result.detection.confidence).toBe(0.99);
      expect(result.drafts).toHaveLength(count);
      expect(result.drafts.map((draft) => draft.poNumber)).toEqual(
        Array.from({ length: count }, (_, i) => `TEST-${i}`),
      );
      expect(result.drafts.map((draft) => draft.orderedQuantity)).toEqual(
        Array.from({ length: count }, (_, i) => 100 + i),
      );
      expect(
        result.drafts.every((draft) => draft.exFactoryDate === "2026-12-11"),
      ).toBe(true);
      expect(result.drafts[0]?.descriptionOriginal).toBe("KNIT & <pattern>");
      expect(
        result.fields.every(
          (field) => field.provenance.sheet === "Supplier contract report",
        ),
      ).toBe(true);
      expect(result.issues).toEqual([]);
      expect(
        (await readXlsx(input)).sheets[0]?.cells.filter(
          (cell) => cell.address === "D20",
        ),
      ).toHaveLength(1);
    },
  );

  it("keeps standard Excel workbooks working", async () => {
    const parser = new NextPurchaseOrderParser();
    const input = file(await fixture(2, false));
    expect(
      (await parser.normalize(await parser.extract(input))).map(
        (draft) => draft.orderedQuantity,
      ),
    ).toEqual([100, 101]);
  });

  it("rejects conflicting repeated quantities without silently choosing a value", () => {
    expect(() =>
      normalizeXlsxXml(
        `<worksheet xmlns="${ns}"><sheetData><row r="1"><c r="I1"><v>10</v></c></row><row r="1"><c r="I1"><v>20</v></c></row></sheetData></worksheet>`,
      ),
    ).toThrow("Conflicting duplicate XLSX cell I1");
  });

  it("rejects DTDs and excessive row coordinates", () => {
    expect(() =>
      normalizeXlsxXml('<!DOCTYPE x [<!ENTITY t "value">]><x/>'),
    ).toThrow("DOCTYPE");
    expect(() =>
      normalizeXlsxXml(
        `<worksheet xmlns="${ns}"><sheetData><row r="20001"/></sheetData></worksheet>`,
      ),
    ).toThrow("row number");
  });

  it("reports detector failures separately from an unknown customer format", async () => {
    const registry = new ParserRegistry(
      [new NextPurchaseOrderParser()],
      new ManualReviewParser(),
    );
    const result = await registry.parse(file(Buffer.from("invalid XLSX")));
    expect(result.issues.map((issue) => issue.code)).toContain(
      "PARSER_DETECTION_FAILED",
    );
  });
});
