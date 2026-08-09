import { describe, expect, it } from "vitest";

import {
  formatInsightFileSize,
  purchaseOrderActionLabel,
  purchaseOrderFieldLabel,
  renderPurchaseOrderInsights,
  type PurchaseOrderInsights,
} from "./purchase-order-insights.js";

const insights: PurchaseOrderInsights = {
  currentVersion: 2,
  history: [
    {
      action: "purchase_order.version_created",
      actorId: "11111111-1111-4111-8111-111111111111",
      actorName: "管理员",
      actorUsername: "admin",
      createdAt: "2026-08-07T10:00:00.000Z",
      cumulativeQuantity: null,
      customerCode: "WALLIS",
      customerId: "66666666-6666-4666-8666-666666666666",
      customerName: "Wallis",
      eventSource: "audit",
      entityType: "purchase_order",
      entityId: "33333333-3333-4333-8333-333333333333",
      fieldKey: null,
      fieldLabel: null,
      id: "22222222-2222-4222-8222-222222222222",
      poNumber: "PO-1",
      purchaseOrderId: "33333333-3333-4333-8333-333333333333",
      quantityDelta: null,
      reason: "客户改期",
      releasedQuantity: null,
      requestId: "request-1",
      sourceClient: "web",
      stageKey: null,
      stageLabel: null,
    },
    {
      action: "status.quantity_added",
      actorId: "77777777-7777-4777-8777-777777777777",
      actorName: "车缝组",
      actorUsername: "sewing",
      createdAt: "2026-08-07T09:00:00.000Z",
      cumulativeQuantity: 120,
      customerCode: "WALLIS",
      customerId: "66666666-6666-4666-8666-666666666666",
      customerName: "Wallis",
      entityId: "88888888-8888-4888-8888-888888888888",
      entityType: "status_value",
      eventSource: "status",
      fieldKey: "sewing_quantity",
      fieldLabel: "车缝完成数量",
      id: "99999999-9999-4999-8999-999999999999",
      poNumber: "PO-1",
      purchaseOrderId: "33333333-3333-4333-8333-333333333333",
      quantityDelta: 20,
      reason: "日班更新",
      releasedQuantity: 120,
      requestId: null,
      sourceClient: "miniapp",
      stageKey: "sewing",
      stageLabel: "车缝",
    },
  ],
  purchaseOrderId: "33333333-3333-4333-8333-333333333333",
  relatedFiles: {
    generatedFiles: [
      {
        batchId: "44444444-4444-4444-8444-444444444444",
        batchState: "completed",
        createdAt: "2026-08-07T10:00:00.000Z",
        fileId: "55555555-5555-4555-8555-555555555555",
        filename: "progress.xlsx",
        mediaType:
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        purchaseOrderVersion: 2,
        sizeBytes: 2048,
        templateKey: "internal-progress-v1",
        templateTitle: "订单生产进度表",
        templateVersion: 1,
      },
    ],
    generatedFilesVisible: true,
    sourceFiles: [],
    sourceFilesVisible: false,
  },
  versions: [
    {
      changeReason: "客户改期",
      changedFields: ["exFactoryDate"],
      createdAt: "2026-08-07T10:00:00.000Z",
      createdBy: "11111111-1111-4111-8111-111111111111",
      createdByName: "管理员",
      sourceFileId: null,
      sourceFileName: null,
      version: 2,
    },
  ],
};

describe("purchase order insights presentation", () => {
  it("maps known audit actions and PO fields to readable labels", () => {
    expect(purchaseOrderActionLabel("purchase_order.version_created")).toBe(
      "保存新版本",
    );
    expect(purchaseOrderFieldLabel("exFactoryDate")).toBe("出货日期");
    expect(purchaseOrderFieldLabel("customField")).toBe("customField");
  });

  it("formats file sizes", () => {
    expect(formatInsightFileSize(512)).toBe("512 B");
    expect(formatInsightFileSize(2048)).toBe("2.0 KB");
    expect(formatInsightFileSize(2 * 1024 * 1024)).toBe("2.0 MB");
  });

  it("renders versions, history, permissions and generated-file download links", () => {
    const html = renderPurchaseOrderInsights(insights);
    expect(html).toContain("V2");
    expect(html).toContain("客户改期");
    expect(html).toContain("增加完成数量");
    expect(html).toContain("车缝 · 车缝完成数量");
    expect(html).toContain("本次 +20 · 累计 120 · 节点放行 120");
    expect(html).toContain("出货日期");
    expect(html).toContain("当前账号无原始导入文件查看权限");
    expect(html).toContain("progress.xlsx");
    expect(html).toContain(
      "/api/v1/documents/44444444-4444-4444-8444-444444444444/files/55555555-5555-4555-8555-555555555555/download",
    );
  });

  it("escapes server-provided text", () => {
    const firstVersion = insights.versions[0];
    if (!firstVersion)
      throw new Error("Expected purchase order version fixture");
    const html = renderPurchaseOrderInsights({
      ...insights,
      versions: [
        {
          ...firstVersion,
          changeReason: '<script>alert("x")</script>',
        },
      ],
    });
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });
});
