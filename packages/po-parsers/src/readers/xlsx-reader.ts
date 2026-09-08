import { inspectOoxmlBuffer } from "@po-flow/file-security";
import ExcelJS from "exceljs";
import { readParserFile } from "../content-cache.js";
import type { ParserFile } from "../contracts.js";
import { normalizeXlsx } from "./normalize-xlsx.js";
import {
  assertParserActive,
  parserDeadline,
  withinParserDeadline,
} from "./parser-deadline.js";

export const MAX_XLSX_CELLS = 200_000;
export const MAX_XLSX_ROWS = 20_000;
export const MAX_XLSX_SHEETS = 20;

export interface XlsxCell {
  address: string;
  column: number;
  isMerged: boolean;
  masterAddress?: string | undefined;
  rawValue: unknown;
  row: number;
  text: string;
}

export interface XlsxSheet {
  cells: readonly XlsxCell[];
  name: string;
}

export interface XlsxContent {
  sheets: readonly XlsxSheet[];
}

export interface XlsxEmbeddedImage {
  column: number;
  data: Buffer;
  mediaType: "image/jpeg" | "image/png" | "image/webp";
  originalExtension: "jpg" | "png" | "webp";
  pixelHeight?: number | undefined;
  pixelWidth?: number | undefined;
  row: number;
  sheet: string;
}

const workbooks = new WeakMap<ParserFile, Promise<ExcelJS.Workbook>>();
const contents = new WeakMap<ParserFile, Promise<XlsxContent>>();
const embeddedImages = new WeakMap<
  ParserFile,
  Promise<readonly XlsxEmbeddedImage[]>
>();

function serializableCellValue(value: ExcelJS.CellValue): unknown {
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (typeof value === "object" && value !== null) {
    return JSON.parse(JSON.stringify(value)) as unknown;
  }
  return value;
}

async function loadWorkbook(file: ParserFile): Promise<ExcelJS.Workbook> {
  const existing = workbooks.get(file);
  if (existing) return existing;
  const pending = (async () => {
    const deadline = parserDeadline();
    const buffer = await readParserFile(file);
    assertParserActive(file, deadline);
    inspectOoxmlBuffer(buffer);
    const normalized = await withinParserDeadline(
      normalizeXlsx(buffer),
      file,
      deadline,
    );
    assertParserActive(file, deadline);
    const workbook = new ExcelJS.Workbook();
    await withinParserDeadline(
      workbook.xlsx.load(Uint8Array.from(normalized).buffer),
      file,
      deadline,
    );
    if (workbook.worksheets.length > MAX_XLSX_SHEETS) {
      throw new Error(`Workbook exceeds the ${MAX_XLSX_SHEETS}-sheet limit.`);
    }
    return workbook;
  })();
  workbooks.set(file, pending);
  return pending;
}

async function extract(file: ParserFile): Promise<XlsxContent> {
  const deadline = parserDeadline();
  const workbook = await loadWorkbook(file);
  let totalCells = 0;
  const sheets: XlsxSheet[] = [];
  for (const worksheet of workbook.worksheets) {
    assertParserActive(file, deadline);
    if (worksheet.actualRowCount > MAX_XLSX_ROWS) {
      throw new Error(`Worksheet exceeds the ${MAX_XLSX_ROWS}-row limit.`);
    }
    const cells: XlsxCell[] = [];
    worksheet.eachRow({ includeEmpty: false }, (row) => {
      assertParserActive(file, deadline);
      row.eachCell({ includeEmpty: false }, (cell, column) => {
        totalCells += 1;
        if (totalCells > MAX_XLSX_CELLS) {
          throw new Error(`Workbook exceeds the ${MAX_XLSX_CELLS}-cell limit.`);
        }
        cells.push({
          address: cell.address,
          column,
          isMerged: cell.isMerged,
          masterAddress: cell.isMerged ? cell.master.address : undefined,
          rawValue: serializableCellValue(cell.value),
          row: row.number,
          text: cell.text.trim(),
        });
      });
    });
    sheets.push({ cells, name: worksheet.name });
  }
  return { sheets };
}

function imageBinary(model: unknown): Buffer | null {
  if (typeof model !== "object" || model === null) return null;
  if ("buffer" in model && model.buffer) {
    const value = model.buffer;
    if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
      return Buffer.from(value);
    }
  }
  if ("base64" in model && typeof model.base64 === "string") {
    const encoded = model.base64.includes(",")
      ? model.base64.slice(model.base64.indexOf(",") + 1)
      : model.base64;
    return Buffer.from(encoded, "base64");
  }
  return null;
}

function normalizedImageType(model: unknown): {
  mediaType: XlsxEmbeddedImage["mediaType"];
  extension: XlsxEmbeddedImage["originalExtension"];
} | null {
  if (
    typeof model !== "object" ||
    model === null ||
    !("extension" in model) ||
    typeof model.extension !== "string"
  ) {
    return null;
  }
  const extension = model.extension.toLowerCase().replace(/^jpeg$/, "jpg");
  if (extension === "jpg") {
    return { extension, mediaType: "image/jpeg" };
  }
  if (extension === "png") {
    return { extension, mediaType: "image/png" };
  }
  if (extension === "webp") {
    return { extension, mediaType: "image/webp" };
  }
  return null;
}

function numericProperty(value: unknown, key: string): number | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const property = (value as Record<string, unknown>)[key];
  return typeof property === "number" ? property : undefined;
}

async function extractEmbeddedImages(
  file: ParserFile,
): Promise<readonly XlsxEmbeddedImage[]> {
  const deadline = parserDeadline();
  const workbook = await loadWorkbook(file);
  const images: XlsxEmbeddedImage[] = [];
  for (const worksheet of workbook.worksheets) {
    assertParserActive(file, deadline);
    for (const placement of worksheet.getImages()) {
      const model = workbook.getImage(Number(placement.imageId));
      const type = normalizedImageType(model);
      const data = imageBinary(model);
      if (!type || !data || data.length === 0) continue;
      const range = placement.range as unknown;
      const topLeft =
        typeof range === "object" && range !== null && "tl" in range
          ? range.tl
          : null;
      const extent =
        typeof range === "object" && range !== null && "ext" in range
          ? range.ext
          : null;
      const nativeRow = numericProperty(topLeft, "nativeRow");
      const nativeColumn = numericProperty(topLeft, "nativeCol");
      const row = numericProperty(topLeft, "row");
      const column = numericProperty(topLeft, "col");
      images.push({
        column: Math.max(1, Math.floor(nativeColumn ?? column ?? 0) + 1),
        data,
        mediaType: type.mediaType,
        originalExtension: type.extension,
        pixelHeight: numericProperty(extent, "height"),
        pixelWidth: numericProperty(extent, "width"),
        row: Math.max(1, Math.floor(nativeRow ?? row ?? 0) + 1),
        sheet: worksheet.name,
      });
    }
  }
  return images;
}

export function readXlsx(file: ParserFile): Promise<XlsxContent> {
  const existing = contents.get(file);
  if (existing) return existing;
  const pending = extract(file);
  contents.set(file, pending);
  return pending;
}

export function readXlsxEmbeddedImages(
  file: ParserFile,
): Promise<readonly XlsxEmbeddedImage[]> {
  const existing = embeddedImages.get(file);
  if (existing) return existing;
  const pending = extractEmbeddedImages(file);
  embeddedImages.set(file, pending);
  return pending;
}
