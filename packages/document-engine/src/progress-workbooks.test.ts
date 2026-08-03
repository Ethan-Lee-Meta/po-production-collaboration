import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";

import type { DocumentPurchaseOrderSnapshot } from "./contracts.js";
import { parseCustomerCommentsWorkbook } from "./customer-comments.js";
import { generateProgressWorkbook } from "./progress-workbooks.js";

const purchaseOrder: DocumentPurchaseOrderSnapshot = {
  batchNumber: "K1",
  colorOriginal: "navy",
  colorZh: "藏青色",
  comments: [
    { content: "客户已确认", createdAt: "2026-08-01T00:00:00Z", round: 1 },
  ],
  currentVersion: 2,
  customerCode: "WALLIS",
  customerId: "10000000-0000-4000-8000-000000000001",
  customerName: "Wallis",
  customerStyle: "BYY15526",
  descriptionOriginal: "Longline cardigan",
  descriptionZh: "长款开衫",
  destinationCountry: "GB",
  exFactoryDate: "2026-09-01",
  extraData: {},
  fields: [
    {
      fieldKey: "po_number",
      manuallyCompleted: false,
      numericValue: null,
      stageKey: "po_setup",
      state: "complete",
      updatedAt: "2026-08-01T00:00:00Z",
      updatedByName: "管理员",
      value: "PO-100",
    },
  ],
  freightMethodOriginal: "Sea",
  freightMethodZh: "海运",
  id: "20000000-0000-4000-8000-000000000001",
  orderDate: "2026-07-01",
  orderedQuantity: 251,
  poNumber: "PO-100",
  state: "active",
  tasks: [
    {
      completedAt: "2026-08-01T00:00:00Z",
      releasedQuantity: 251,
      roleKey: "sales",
      sequence: 1,
      stageKey: "po_setup",
      stageLabel: "营业建档",
      state: "complete",
      updatedAt: "2026-08-01T00:00:00Z",
    },
  ],
  updatedAt: "2026-08-01T00:00:00Z",
};

describe("progress workbooks", () => {
  it("writes all V3 fields and a detail sheet for internal progress", async () => {
    const generated = await generateProgressWorkbook({
      batchId: "30000000-0000-4000-8000-000000000001",
      dataCutoffAt: "2026-08-02T00:00:00Z",
      purchaseOrders: [purchaseOrder],
      templateKey: "internal-progress-v1",
    });
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(Uint8Array.from(generated.buffer).buffer);

    expect(workbook.worksheets.map(({ name }) => name)).toEqual([
      "完整进度",
      "状态明细",
    ]);
    const summary = workbook.getWorksheet("完整进度");
    if (!summary) throw new Error("Expected internal summary sheet");
    expect(summary.columnCount).toBe(71);
    expect(workbook.getWorksheet("状态明细")?.rowCount).toBe(54);
    expect(summary.views[0]).toMatchObject({
      activeCell: "F2",
      state: "frozen",
      topLeftCell: "F2",
      xSplit: 5,
      ySplit: 1,
    });
    expect(summary.getCell("A2").alignment.horizontal).toBe("center");
    expect(summary.getCell("F2").alignment.horizontal).toBe("left");
    expect(summary.getCell("A2").border.left?.style).toBe("thin");
  });

  it("round-trips customer comments using hidden immutable IDs", async () => {
    const batchId = "30000000-0000-4000-8000-000000000001";
    const generated = await generateProgressWorkbook({
      batchId,
      dataCutoffAt: "2026-08-02T00:00:00Z",
      purchaseOrders: [purchaseOrder],
      templateKey: "customer-progress-v1",
    });
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(Uint8Array.from(generated.buffer).buffer);
    const sheet = workbook.getWorksheet("客户进度");
    if (!sheet) throw new Error("Expected customer progress sheet");
    expect(sheet.views[0]).toMatchObject({
      activeCell: "F2",
      state: "frozen",
      topLeftCell: "F2",
      xSplit: 5,
      ySplit: 1,
    });
    expect(sheet.getRow(2).height ?? 0).toBeGreaterThanOrEqual(50);
    expect(sheet.getRow(2).height ?? 1000).toBeLessThanOrEqual(72);
    expect(sheet.getColumn(16).hidden).toBe(true);
    expect(sheet.getCell("B2").alignment.horizontal).toBe("center");
    expect(sheet.getCell("I2").alignment.horizontal).toBe("left");
    expect(sheet.getCell("P2").alignment.wrapText).not.toBe(true);
    expect(sheet.getCell("B2").border.left?.style).toBe("thin");
    expect(sheet.getColumn(2).width ?? 0).toBeGreaterThanOrEqual(9);
    sheet.getCell("O2").value = "请更新交期";
    const updated = Buffer.from(await workbook.xlsx.writeBuffer());

    await expect(parseCustomerCommentsWorkbook(updated)).resolves.toEqual([
      {
        batchId,
        content: "请更新交期",
        customerId: purchaseOrder.customerId,
        purchaseOrderId: purchaseOrder.id,
        purchaseOrderVersion: 2,
      },
    ]);
  });
});
