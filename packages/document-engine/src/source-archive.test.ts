import ExcelJS from "exceljs";
import { Readable } from "node:stream";
import { describe, expect, it, vi } from "vitest";

import type {
  DocumentSourceFileSnapshot,
  GenerateSourceArchiveInput,
} from "./contracts.js";
import {
  generateSourceArchive,
  generateSourceArchiveManifest,
  sourceArchivePath,
} from "./source-archive.js";

const singleSource: DocumentSourceFileSnapshot = {
  createdAt: "2026-08-02T01:02:03.000Z",
  customerCode: "WALLIS",
  customerId: "10000000-0000-4000-8000-000000000001",
  customerName: "Wallis",
  id: "70000000-0000-4000-8000-000000000001",
  mappings: [
    {
      batchNumber: "K101",
      currentVersion: 2,
      poNumber: "0003446123",
      purchaseOrderId: "20000000-0000-4000-8000-000000000001",
      purchaseOrderState: "active",
      version: 1,
    },
  ],
  mediaType: "application/pdf",
  originalName: "DON014.pdf",
  sha256: "a".repeat(64),
  sizeBytes: 18,
  storageKey: "source-files/aa/source.pdf",
};

const multiSource: DocumentSourceFileSnapshot = {
  ...singleSource,
  customerCode: "NEXT",
  customerId: "10000000-0000-4000-8000-000000000002",
  customerName: "NEXT UK",
  id: "70000000-0000-4000-8000-000000000002",
  mappings: [
    {
      batchNumber: "K102",
      currentVersion: 1,
      poNumber: "V89146",
      purchaseOrderId: "20000000-0000-4000-8000-000000000002",
      purchaseOrderState: "active",
      version: 1,
    },
    {
      batchNumber: "K103",
      currentVersion: 1,
      poNumber: "V98460",
      purchaseOrderId: "20000000-0000-4000-8000-000000000003",
      purchaseOrderState: "cancelled",
      version: 1,
    },
  ],
  originalName: "NEXT contracts.xlsx",
  sha256: "b".repeat(64),
  sizeBytes: 32,
  storageKey: "source-files/bb/source.xlsx",
};

const input: GenerateSourceArchiveInput = {
  batchId: "60000000-0000-4000-8000-000000000001",
  dataCutoffAt: "2026-08-02T04:00:00.000Z",
  sourceFiles: [singleSource, multiSource],
};

async function collect(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}

describe("source archive", () => {
  it("uses one stable path for a source file shared by multiple POs", () => {
    expect(sourceArchivePath(singleSource)).toBe(
      "WALLIS_Wallis/PO_0003446123_V1.pdf",
    );
    expect(sourceArchivePath(multiSource)).toBe(
      "NEXT_NEXT UK/SOURCE_bbbbbbbb_NEXT contracts.xlsx",
    );
  });

  it("creates a traceable manifest with one row per PO version mapping", async () => {
    const buffer = await generateSourceArchiveManifest(input);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(Uint8Array.from(buffer).buffer);
    const sheet = workbook.getWorksheet("归档清单");

    expect(sheet?.rowCount).toBe(4);
    expect(sheet?.getCell("D2").value).toBe("V89146");
    expect(sheet?.getCell("I2").value).toBe(
      "NEXT_NEXT UK/SOURCE_bbbbbbbb_NEXT contracts.xlsx",
    );
    expect(sheet?.getCell("G3").value).toBe("cancelled");
  });

  it("streams each physical source into the ZIP exactly once", async () => {
    const openSource = vi.fn((storageKey: string) =>
      Readable.from(Buffer.from(`content:${storageKey}`)),
    );
    const output = await generateSourceArchive(input, openSource);
    const [buffer] = await Promise.all([
      collect(output.stream),
      output.completion,
    ]);
    const directory = buffer.toString("utf8");

    expect(buffer.subarray(0, 2).toString()).toBe("PK");
    expect(directory).toContain("manifest.xlsx");
    expect(directory).toContain("WALLIS_Wallis/PO_0003446123_V1.pdf");
    expect(directory).toContain(
      "NEXT_NEXT UK/SOURCE_bbbbbbbb_NEXT contracts.xlsx",
    );
    expect(openSource).toHaveBeenCalledTimes(2);
  });
});
