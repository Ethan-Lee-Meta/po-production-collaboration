import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";

import type { DocumentPurchaseOrderSnapshot } from "./contracts.js";
import { parseCustomerCommentsWorkbook } from "./customer-comments.js";
import { generateProgressWorkbook } from "./progress-workbooks.js";

const onePixelPng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);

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
    {
      fieldKey: "production_order_opened_at",
      manuallyCompleted: false,
      numericValue: 0,
      stageKey: "production_order",
      state: "ready",
      updatedAt: null,
      updatedByName: null,
      value: 0,
    },
    {
      fieldKey: "front_odd_knitting_factory",
      manuallyCompleted: false,
      numericValue: null,
      stageKey: "front_finishing",
      state: "complete",
      updatedAt: "2026-08-01T08:00:00Z",
      updatedByName: "彭加伟",
      value: "东莞织片一厂",
    },
    {
      fieldKey: "front_even_knitting_factory",
      manuallyCompleted: false,
      numericValue: null,
      stageKey: "front_finishing",
      state: "complete",
      updatedAt: "2026-08-01T08:00:00Z",
      updatedByName: "柯小君",
      value: "东莞织片一厂",
    },
    {
      fieldKey: "front_odd_linking_factory",
      manuallyCompleted: false,
      numericValue: null,
      stageKey: "front_finishing",
      state: "complete",
      updatedAt: "2026-08-01T08:00:00Z",
      updatedByName: "彭加伟",
      value: "东莞缝挑二厂",
    },
    {
      fieldKey: "washing_factory",
      manuallyCompleted: false,
      numericValue: null,
      stageKey: "back_preparation",
      state: "complete",
      updatedAt: "2026-08-01T09:00:00Z",
      updatedByName: "洪总",
      value: "惠州洗水厂",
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
      roleKey: "administrator",
      sequence: 1,
      stageKey: "po_setup",
      stageLabel: "PO 建档",
      state: "complete",
      updatedAt: "2026-08-01T00:00:00Z",
    },
    {
      completedAt: null,
      releasedQuantity: 0,
      roleKey: "sales",
      sequence: 2,
      stageKey: "production_order",
      stageLabel: "开生产单",
      state: "ready",
      updatedAt: "2026-08-01T00:00:00Z",
    },
  ],
  updatedAt: "2026-08-01T00:00:00Z",
};

const purchaseOrderWithImage: DocumentPurchaseOrderSnapshot = {
  ...purchaseOrder,
  styleImage: {
    data: onePixelPng,
    mediaType: "image/png",
    originalName: "manual-style.png",
  },
};

const factorylessPurchaseOrder: DocumentPurchaseOrderSnapshot = {
  ...purchaseOrder,
  batchNumber: "K2",
  currentVersion: 1,
  customerStyle: "BYY15527",
  fields: purchaseOrder.fields.filter(
    ({ fieldKey }) => !fieldKey.endsWith("_factory"),
  ),
  id: "20000000-0000-4000-8000-000000000002",
  poNumber: "PO-101",
};

describe("progress workbooks", () => {
  it("matches the three-row V3 layout and embeds the current style image", async () => {
    const generated = await generateProgressWorkbook({
      batchId: "30000000-0000-4000-8000-000000000001",
      dataCutoffAt: "2026-08-02T00:00:00Z",
      purchaseOrders: [purchaseOrderWithImage],
      templateKey: "internal-progress-v1",
    });
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(Uint8Array.from(generated.buffer).buffer);

    expect(workbook.worksheets.map(({ name }) => name)).toEqual(["表一"]);
    const sheet = workbook.getWorksheet("表一");
    if (!sheet) throw new Error("Expected internal progress sheet");
    expect(sheet.columnCount).toBe(58);
    expect(sheet.rowCount).toBe(4);
    expect(sheet.getCell("AD1").text).toBe("特殊工序");
    expect(sheet.getCell("A2").text).toBe("营业-Jeven");
    expect(sheet.getCell("A3").text).toBe("图片");
    expect(sheet.getCell("A4").text).toBe("");
    expect(sheet.getRow(4).height).toBe(60);
    expect(sheet.getImages()).toHaveLength(1);
    expect(sheet.getCell("B4").text).toBe("K1");
    expect(sheet.getCell("J4").text).toBe("");
    expect(sheet.getCell("BB3").text).toBe("织片工厂名");
    expect(sheet.getCell("BB4").text).toBe("东莞织片一厂");
    expect(sheet.getCell("BF3").text).toBe("洗水工厂名");
    expect(sheet.views[0]).toMatchObject({
      activeCell: "G4",
      state: "frozen",
      topLeftCell: "G4",
      xSplit: 6,
      ySplit: 3,
    });
    expect(sheet.getColumn(1).width).toBe(10.625);
    expect(sheet.getCell("A2").fill).toMatchObject({
      fgColor: { argb: "FF30C0B4" },
      pattern: "solid",
      type: "pattern",
    });
    expect(sheet.getCell("A3").border.left?.style).toBe("thin");
    expect(sheet.getCell("B4").border.left?.style).toBe("thin");
  });

  it("matches the customer V3 layout, embeds only available images, and round-trips hidden comment IDs", async () => {
    const batchId = "30000000-0000-4000-8000-000000000001";
    const generated = await generateProgressWorkbook({
      batchId,
      dataCutoffAt: "2026-08-02T00:00:00Z",
      purchaseOrders: [purchaseOrderWithImage, factorylessPurchaseOrder],
      templateKey: "customer-progress-v1",
    });
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(Uint8Array.from(generated.buffer).buffer);
    const sheet = workbook.getWorksheet("表二");
    if (!sheet) throw new Error("Expected customer progress sheet");
    expect(sheet.views[0]).toMatchObject({
      activeCell: "E2",
      state: "frozen",
      topLeftCell: "E2",
      xSplit: 4,
      ySplit: 1,
    });
    expect(sheet.getCell("I1").fill).toMatchObject({
      fgColor: { argb: "FF92D050" },
      pattern: "solid",
      type: "pattern",
    });
    expect(sheet.getColumn(1).width).toBe(12.125);
    expect(sheet.getCell("A2").text).toBe("");
    expect(sheet.getCell("A3").text).toBe("");
    expect(sheet.getImages()).toHaveLength(1);
    expect(sheet.getCell("J1").text).toBe("Factory Summary");
    expect(sheet.getCell("J2").text).toBe(
      "Knitting: 东莞织片一厂\nLinking: 东莞缝挑二厂\nWashing: 惠州洗水厂",
    );
    expect(sheet.getCell("J3").text).toBe("");
    expect(sheet.getColumn(17).hidden).toBe(true);
    expect(sheet.getCell("L2").text).toBe("administrator");
    expect(sheet.getCell("M2").text).toBe("PO 建档");
    expect(sheet.getCell("B2").border.left?.style).toBe("thin");

    const compatibility = workbook.getWorksheet("客户进度");
    if (!compatibility) throw new Error("Expected compatibility sheet");
    expect(compatibility.getImages()).toHaveLength(0);
    expect(compatibility.getCell("A2").text).toBe("");

    sheet.getCell("P2").value = "请更新交期";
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

  it("keeps no-image internal rows compact and blank", async () => {
    const generated = await generateProgressWorkbook({
      batchId: "30000000-0000-4000-8000-000000000001",
      dataCutoffAt: "2026-08-02T00:00:00Z",
      purchaseOrders: [purchaseOrder],
      templateKey: "internal-progress-v1",
    });
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(Uint8Array.from(generated.buffer).buffer);
    const sheet = workbook.getWorksheet("表一");
    if (!sheet) throw new Error("Expected internal progress sheet");
    expect(sheet.getCell("A4").text).toBe("");
    expect(sheet.getRow(4).height).toBe(27);
    expect(sheet.getImages()).toHaveLength(0);
  });
});
