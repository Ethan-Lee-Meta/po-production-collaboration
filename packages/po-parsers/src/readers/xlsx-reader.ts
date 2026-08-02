import ExcelJS from "exceljs";
import { readParserFile } from "../content-cache.js";
import type { ParserFile } from "../contracts.js";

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

const workbooks = new WeakMap<ParserFile, Promise<XlsxContent>>();

function serializableCellValue(value: ExcelJS.CellValue): unknown {
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (typeof value === "object" && value !== null) {
    return JSON.parse(JSON.stringify(value)) as unknown;
  }
  return value;
}

async function extract(file: ParserFile): Promise<XlsxContent> {
  const buffer = await readParserFile(file);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Uint8Array.from(buffer).buffer);
  if (workbook.worksheets.length > MAX_XLSX_SHEETS) {
    throw new Error(`Workbook exceeds the ${MAX_XLSX_SHEETS}-sheet limit.`);
  }
  let totalCells = 0;
  const sheets: XlsxSheet[] = [];
  for (const worksheet of workbook.worksheets) {
    if (worksheet.actualRowCount > MAX_XLSX_ROWS) {
      throw new Error(`Worksheet exceeds the ${MAX_XLSX_ROWS}-row limit.`);
    }
    const cells: XlsxCell[] = [];
    worksheet.eachRow({ includeEmpty: false }, (row) => {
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

export function readXlsx(file: ParserFile): Promise<XlsxContent> {
  const existing = workbooks.get(file);
  if (existing) {
    return existing;
  }
  const pending = extract(file);
  workbooks.set(file, pending);
  return pending;
}
