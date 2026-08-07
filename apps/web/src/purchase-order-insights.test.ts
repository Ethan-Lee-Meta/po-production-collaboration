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
      createdAt: "2026-08-07T10:00:00.000Z",
      entityType: "purchase_order",
      id: "22222222-2222-4222-8222-222222222222",
      reason: "客户改期",
      sourceClient: "web",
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
    expect(html).toContain("出货日期");
    expect(html).toContain("当前账号无原始导入文件查看权限");
    expect(html).toContain("progress.xlsx");
    expect(html).toContain(
      "/api/v1/documents/44444444-4444-4444-8444-444444444444/files/55555555-5555-4555-8555-555555555555/download",
    );
  });

  it("escapes server-provided text", () => {
    const html = renderPurchaseOrderInsights({
      ...insights,
      versions: [
        {
          ...insights.versions[0]!,
          changeReason: '<script>alert("x")</script>',
        },
      ],
    });
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });
});
