import {
  escapeSpreadsheetFormula,
  sanitizeArchiveFilename,
} from "@po-flow/domain";
import { ZipArchive } from "archiver";
import ExcelJS from "exceljs";
import path from "node:path";
import type { Readable } from "node:stream";

import type {
  DocumentSourceFileSnapshot,
  GenerateSourceArchiveInput,
  GeneratedSourceArchive,
} from "./contracts.js";

const ZIP_MEDIA_TYPE = "application/zip" as const;

function safeCell(value: string): string {
  return escapeSpreadsheetFormula(value);
}

function customerFolder(source: DocumentSourceFileSnapshot): string {
  return `${sanitizeArchiveFilename(source.customerCode)}_${sanitizeArchiveFilename(source.customerName)}`;
}

function sourceExtension(source: DocumentSourceFileSnapshot): string {
  const extension = path.extname(source.originalName).toLowerCase();
  return extension === ".pdf" || extension === ".xlsx" ? extension : "";
}

export function sourceArchivePath(source: DocumentSourceFileSnapshot): string {
  const folder = customerFolder(source);
  if (source.mappings.length === 1) {
    const mapping = source.mappings[0];
    if (!mapping) throw new Error("Source mapping disappeared");
    const poNumber = sanitizeArchiveFilename(mapping.poNumber);
    return `${folder}/PO_${poNumber}_V${mapping.version}${sourceExtension(source)}`;
  }
  const originalName = sanitizeArchiveFilename(source.originalName);
  return `${folder}/SOURCE_${source.sha256.slice(0, 8)}_${originalName}`;
}

export async function generateSourceArchiveManifest(
  input: GenerateSourceArchiveInput,
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "PO Flow";
  workbook.created = new Date(input.dataCutoffAt);
  workbook.modified = new Date(input.dataCutoffAt);
  const sheet = workbook.addWorksheet("归档清单", {
    pageSetup: { fitToPage: true, fitToWidth: 1, orientation: "landscape" },
    views: [{ state: "frozen", ySplit: 1 }],
  });
  sheet.columns = [
    { header: "客户编码", key: "customerCode", width: 16 },
    { header: "客户名称", key: "customerName", width: 24 },
    { header: "批号", key: "batchNumber", width: 14 },
    { header: "PO号", key: "poNumber", width: 22 },
    { header: "PO版本", key: "version", width: 10 },
    { header: "当前版本", key: "currentVersion", width: 10 },
    { header: "PO状态", key: "state", width: 14 },
    { header: "原始文件名", key: "originalName", width: 34 },
    { header: "归档路径", key: "archivePath", width: 48 },
    { header: "SHA-256", key: "sha256", width: 68 },
    { header: "文件大小(Byte)", key: "sizeBytes", width: 18 },
    { header: "导入时间", key: "createdAt", width: 22 },
  ];
  const header = sheet.getRow(1);
  header.height = 24;
  header.font = { bold: true, color: { argb: "FFFFFFFF" } };
  header.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FF12372A" },
  };
  header.alignment = { horizontal: "center", vertical: "middle" };
  sheet.autoFilter = { from: "A1", to: "L1" };

  const orderedSources = [...input.sourceFiles].sort((left, right) =>
    sourceArchivePath(left).localeCompare(sourceArchivePath(right), "zh-CN", {
      numeric: true,
    }),
  );
  for (const source of orderedSources) {
    const archivePath = sourceArchivePath(source);
    for (const mapping of source.mappings) {
      sheet.addRow({
        archivePath: safeCell(archivePath),
        batchNumber: safeCell(mapping.batchNumber),
        createdAt: new Date(source.createdAt),
        currentVersion: mapping.currentVersion,
        customerCode: safeCell(source.customerCode),
        customerName: safeCell(source.customerName),
        originalName: safeCell(source.originalName),
        poNumber: safeCell(mapping.poNumber),
        sha256: source.sha256,
        sizeBytes: source.sizeBytes,
        state: mapping.purchaseOrderState,
        version: mapping.version,
      });
    }
  }
  sheet.getColumn("createdAt").numFmt = "yyyy-mm-dd hh:mm";
  sheet.getColumn("sizeBytes").numFmt = "#,##0";
  sheet.getColumn("sha256").font = { name: "Courier New", size: 9 };
  sheet.eachRow((row, rowNumber) => {
    if (rowNumber > 1) {
      row.alignment = { vertical: "top", wrapText: true };
    }
  });
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

export async function generateSourceArchive(
  input: GenerateSourceArchiveInput,
  openSource: (storageKey: string) => Readable,
): Promise<GeneratedSourceArchive> {
  if (input.sourceFiles.length === 0) {
    throw new Error("Source archive has no files");
  }
  const archive = new ZipArchive({ zlib: { level: 6 } });
  archive.append(await generateSourceArchiveManifest(input), {
    name: "manifest.xlsx",
  });
  for (const source of input.sourceFiles) {
    archive.append(openSource(source.storageKey), {
      date: new Date(source.createdAt),
      name: sourceArchivePath(source),
    });
  }
  const completion = archive.finalize().then(() => undefined);
  return {
    completion,
    filename: `Original-PO-Archive-${input.dataCutoffAt.slice(0, 10)}-${input.batchId.slice(0, 8)}.zip`,
    mediaType: ZIP_MEDIA_TYPE,
    stream: archive,
  };
}
