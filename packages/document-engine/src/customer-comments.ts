import ExcelJS from "exceljs";

import type { ImportedCustomerComment } from "./contracts.js";

const REQUIRED_HEADERS = [
  "New Comments",
  "__Export Batch ID",
  "__Customer ID",
  "__PO ID",
  "__PO Version",
] as const;

export async function parseCustomerCommentsWorkbook(
  buffer: Buffer,
): Promise<readonly ImportedCustomerComment[]> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Uint8Array.from(buffer).buffer);
  const sheet = workbook.getWorksheet("客户进度") ?? workbook.worksheets[0];
  if (!sheet) throw new Error("工作簿中没有客户进度标签页。");
  const headerByName = new Map<string, number>();
  sheet.getRow(1).eachCell((cell, column) => {
    headerByName.set(cell.text.trim(), column);
  });
  for (const header of REQUIRED_HEADERS) {
    if (!headerByName.has(header)) {
      throw new Error(`工作簿缺少匹配列：${header}`);
    }
  }
  const comments: ImportedCustomerComment[] = [];
  for (let rowNumber = 2; rowNumber <= sheet.rowCount; rowNumber += 1) {
    const row = sheet.getRow(rowNumber);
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
