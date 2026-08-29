import { describe, expect, it } from "vitest";

import {
  auditActionLabel,
  auditSourceLabel,
  buildAuditLogQuery,
  renderAuditLogRows,
} from "./audit-log-admin.js";
import type { AuditLogItem } from "./types.js";

const item: AuditLogItem = {
  action: "status.quantity_added",
  actorId: "10000000-0000-4000-8000-000000000001",
  actorName: "刘良",
  actorUsername: "liu-liang",
  createdAt: "2026-08-09T10:00:00.000Z",
  cumulativeQuantity: 80,
  customerCode: "WALLIS",
  customerId: "10000000-0000-4000-8000-000000000002",
  customerName: "Wallis",
  entityId: "10000000-0000-4000-8000-000000000003",
  entityType: "status_value",
  eventSource: "status",
  fieldKey: "production_quantity",
  fieldLabel: "生产数量",
  id: "10000000-0000-4000-8000-000000000004",
  poNumber: "PO-<unsafe>",
  purchaseOrderId: "10000000-0000-4000-8000-000000000005",
  quantityDelta: 20,
  reason: '<script>alert("x")</script>',
  releasedQuantity: 80,
  requestId: null,
  sourceClient: "miniapp",
  stageKey: "production_order",
  stageLabel: "开生产单",
};

describe("administrator audit log presentation", () => {
  it("maps known actions and sources while preserving unknown values", () => {
    expect(auditActionLabel("status.quantity_added")).toBe("增加完成数量");
    expect(auditActionLabel("miniapp_identity.roles_assigned")).toBe(
      "分配微信用户身份与角色",
    );
    expect(auditActionLabel("business_data.imported")).toBe("导入正式业务数据");
    expect(auditActionLabel("custom.action")).toBe("custom.action");
    expect(auditSourceLabel("miniapp")).toBe("小程序");
    expect(auditSourceLabel("custom-client")).toBe("custom-client");
  });

  it("builds bounded filter and cursor queries", () => {
    const query = buildAuditLogQuery(
      {
        action: "status.value_updated",
        actorId: "10000000-0000-4000-8000-000000000001",
        createdFrom: "",
        createdTo: "",
        keyword: "  PO-100  ",
        sourceClient: "miniapp",
      },
      "next-page",
    );
    const parsed = new URLSearchParams(query.slice(1));
    expect(Object.fromEntries(parsed)).toMatchObject({
      action: "status.value_updated",
      actorId: "10000000-0000-4000-8000-000000000001",
      cursor: "next-page",
      keyword: "PO-100",
      limit: "50",
      sourceClient: "miniapp",
    });
  });

  it("renders safe node summaries and PO actions", () => {
    const html = renderAuditLogRows([item]);
    expect(html).toContain("增加完成数量 · 开生产单 · 生产数量");
    expect(html).toContain("本次 +20 · 累计 80 · 节点放行 80");
    expect(html).toContain("data-audit-po");
    expect(html).toContain("小程序");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("PO-&lt;unsafe&gt;");
  });
});
