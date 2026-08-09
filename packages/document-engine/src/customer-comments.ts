import { inspectOoxmlBuffer } from "@po-flow/file-security";
import ExcelJS from "exceljs";

import type { ImportedCustomerComment } from "./contracts.js";

const REQUIRED_HEADERS = [
  "New Comments",
  "__Export Batch ID",
  "__Customer ID",
  "__PO ID",
  "__PO Version",
] as const;
export const MAX_COMMENT_IMPORT_SHEETS = 5;
export const MAX_COMMENT_IMPORT_ROWS = 5_000;
export const MAX_COMMENT_IMPORT_CELLS = 100_000;

function headerColumns(sheet: ExcelJS.Worksheet): Map<string, number> | null {
  const headerByName = new Map<string, number>();
  sheet.getRow(1).eachCell((cell, column) => {
    headerByName.set(cell.text.trim(), column);
  });
  return REQUIRED_HEADERS.every((header) => headerByName.has(header))
    ? headerByName
    : null;
}

function readSheetComments(
  sheet: ExcelJS.Worksheet,
  headerByName: ReadonlyMap<string, number>,
  signal?: AbortSignal,
): ImportedCustomerComment[] {
  if (sheet.actualRowCount > MAX_COMMENT_IMPORT_ROWS) {
    throw new Error(`工作表超过 ${MAX_COMMENT_IMPORT_ROWS} 行限制。`);
  }
  const comments: ImportedCustomerComment[] = [];
  let visitedCells = 0;
  for (let rowNumber = 2; rowNumber <= sheet.rowCount; rowNumber += 1) {
    signal?.throwIfAborted();
    const row = sheet.getRow(rowNumber);
    visitedCells += row.actualCellCount;
    if (visitedCells > MAX_COMMENT_IMPORT_CELLS) {
      throw new Error(`工作表超过 ${MAX_COMMENT_IMPORT_CELLS} 个单元格限制。`);
    }
    const read = (header: (typeof REQUIRED_HEADERS)[number]) =>
      row.getCell(headerByName.get(header) ?? 0).text.trim();
    const content = read("New Comments");
    if (!content) continue;
    const version = Number.parseInt(read("__PO Version"), 10);
    if (!Number.isSafeInteger(version) || version < 1) {
      throw new Error(`第 ${rowNumber} 行 PO 版本无效。`);
    }
    comments.push({
      batchId: read("__Export Batch ID"),
      content,
      customerId: read("__Customer ID"),
      purchaseOrderId: read("__PO ID"),
      purchaseOrderVersion: version,
    });
  }
  return comments;
}

export async function parseCustomerCommentsWorkbook(
  buffer: Buffer,
  signal?: AbortSignal,
): Promise<readonly ImportedCustomerComment[]> {
  signal?.throwIfAborted();
  inspectOoxmlBuffer(buffer);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Uint8Array.from(buffer).buffer);
  signal?.throwIfAborted();
  if (workbook.worksheets.length > MAX_COMMENT_IMPORT_SHEETS) {
    throw new Error(`工作簿超过 ${MAX_COMMENT_IMPORT_SHEETS} 个标签页限制。`);
  }

  const preferredSheets = ["表二", "客户进度"]
    .map((name) => workbook.getWorksheet(name))
    .filter((sheet): sheet is ExcelJS.Worksheet => Boolean(sheet));
  const candidateSheets =
    preferredSheets.length > 0 ? preferredSheets : workbook.worksheets;
  if (candidateSheets.length === 0) {
    throw new Error("工作簿中没有客户进度标签页。");
  }

  const comments = new Map<string, ImportedCustomerComment>();
  let matchingSheetCount = 0;
  for (const sheet of candidateSheets) {
    const columns = headerColumns(sheet);
    if (!columns) continue;
    matchingSheetCount += 1;
    for (const comment of readSheetComments(sheet, columns, signal)) {
      const key = [
        comment.batchId,
        comment.customerId,
        comment.purchaseOrderId,
        comment.purchaseOrderVersion,
        comment.content,
      ].join("\u0000");
      comments.set(key, comment);
    }
  }

  if (matchingSheetCount === 0) {
    throw new Error(`工作簿缺少匹配列：${REQUIRED_HEADERS.join("、")}`);
  }
  return [...comments.values()];
}
