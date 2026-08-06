import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";

import type { DocumentPurchaseOrderSnapshot } from "./contracts.js";
import { generateProgressWorkbook } from "./progress-workbooks.js";

const onePixelWebp = Buffer.from(
  "UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA",
  "base64",
);

const purchaseOrder: DocumentPurchaseOrderSnapshot = {
  batchNumber: "K-WEBP",
  colorOriginal: null,
  colorZh: "",
  comments: [],
  currentVersion: 1,
  customerCode: "WALLIS",
  customerId: "10000000-0000-4000-8000-000000000001",
  customerName: "Wallis",
  customerStyle: "STYLE-WEBP",
  descriptionOriginal: null,
  descriptionZh: "",
  destinationCountry: "GB",
  exFactoryDate: null,
  extraData: {},
  fields: [],
  freightMethodOriginal: null,
  freightMethodZh: null,
  id: "20000000-0000-4000-8000-000000000099",
  orderDate: null,
  orderedQuantity: 1,
  poNumber: "PO-WEBP",
  state: "active",
  styleImage: {
    data: onePixelWebp,
    mediaType: "image/webp",
    originalName: "manual.webp",
  },
  tasks: [],
  updatedAt: "2026-08-01T00:00:00Z",
};

describe("progress workbook WebP images", () => {
  it("packages a WebP thumbnail as the current image", async () => {
    const generated = await generateProgressWorkbook({
      batchId: "30000000-0000-4000-8000-000000000099",
      dataCutoffAt: "2026-08-02T00:00:00Z",
      purchaseOrders: [purchaseOrder],
      templateKey: "internal-progress-v1",
    });
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(Uint8Array.from(generated.buffer).buffer);
    const sheet = workbook.getWorksheet("表一");
    if (!sheet) throw new Error("Expected internal progress sheet");
    expect(sheet.getImages()).toHaveLength(1);
    expect(sheet.getCell("A4").text).toBe("");
    expect(sheet.getRow(4).height).toBe(60);
  });
});
