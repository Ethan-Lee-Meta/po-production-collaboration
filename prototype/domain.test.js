import test from "node:test";
import assert from "node:assert/strict";

import {
  buildProgressExportRows,
  buildUpdateEventRows,
  calculateReleasedQuantity,
  filterPurchaseOrders,
  validateDocumentSelection,
  validateQuantityUpdate,
} from "./domain.js";

test("allows a partial update below the upstream release", () => {
  const result = validateQuantityUpdate({ current: 300, upstreamLimit: 700, addition: 200 });
  assert.deepEqual(result, {
    valid: true,
    code: "PARTIAL",
    message: "",
    total: 500,
    maxAddition: 200,
  });
});

test("marks a node complete when cumulative quantity reaches the limit", () => {
  const result = validateQuantityUpdate({ current: 300, upstreamLimit: 700, addition: 400 });
  assert.equal(result.valid, true);
  assert.equal(result.code, "COMPLETE");
  assert.equal(result.total, 700);
});

test("rejects a downstream quantity above the direct upstream release", () => {
  const result = validateQuantityUpdate({ current: 300, upstreamLimit: 700, addition: 401 });
  assert.equal(result.valid, false);
  assert.equal(result.code, "UPSTREAM_LIMIT");
  assert.equal(result.maxAddition, 400);
});

test("rejects empty and negative updates", () => {
  assert.equal(validateQuantityUpdate({ current: 0, upstreamLimit: 300, addition: 0 }).code, "INVALID_ADDITION");
  assert.equal(validateQuantityUpdate({ current: 0, upstreamLimit: 300, addition: -2 }).code, "INVALID_ADDITION");
});

test("uses the minimum required numeric field as released quantity", () => {
  assert.equal(calculateReleasedQuantity([700, 680, 720]), 680);
  assert.equal(calculateReleasedQuantity([]), 0);
});

const customers = [
  { id: "customer-a", code: "A", name: "Customer A" },
  { id: "customer-b", code: "B", name: "Customer B" },
];

const workflow = [{
  id: "front",
  label: "前整",
  fields: [
    { id: "front_qty", label: "前整数量", type: "number", unit: "件" },
    { id: "front_confirmed", label: "前整确认", type: "boolean" },
    { id: "special_required", label: "需要特殊工序", type: "boolean", booleanMode: "decision" },
  ],
}];

const purchaseOrders = [
  {
    id: "po-a",
    customerId: "customer-a",
    customer: "Customer A",
    batch: "K1",
    poNumber: "A-1",
    style: "ST-1",
    description: "Cardigan",
    destination: "英国",
    color: "Black",
    quantity: 100,
    orderDate: "2026-07-01",
    shipDate: "2026-08-10",
    importDate: "2026-07-02",
    latestUpdatedAt: "2026-08-01",
    currentStage: "前整",
    owner: "李强",
    state: "normal",
    stateLabel: "进行中",
    statusValues: {
      front_qty: { value: 80, completed: true, history: [{ oldValue: 50, newValue: 80, actor: "李强", at: "2026-08-01 10:00", note: "新增 30" }] },
      front_confirmed: { value: true, completed: true, history: [] },
      special_required: { value: false, completed: true, updatedAt: "2026-08-01", history: [] },
    },
  },
  {
    id: "po-b",
    customerId: "customer-b",
    customer: "Customer B",
    batch: "K2",
    poNumber: "B-1",
    style: "ST-2",
    description: "Jumper",
    destination: "美国",
    color: "Navy",
    quantity: 200,
    orderDate: "2026-07-15",
    shipDate: "2026-09-01",
    importDate: "2026-07-16",
    latestUpdatedAt: "2026-07-31",
    currentStage: "包装",
    owner: "陈晓",
    state: "risk",
    stateLabel: "临期",
    statusValues: {
      front_qty: { value: 100, completed: true, history: [] },
      front_confirmed: { value: false, completed: false, history: [] },
      special_required: { value: null, completed: false, history: [] },
    },
  },
];

test("filters by customer, selected date type, inclusive range, and PO state", () => {
  const result = filterPurchaseOrders(purchaseOrders, {
    customerId: "customer-a",
    dateType: "shipDate",
    dateFrom: "2026-08-10",
    dateTo: "2026-08-10",
    poState: "normal",
  });
  assert.deepEqual(result.map((po) => po.id), ["po-a"]);
});

test("filters by latest update and incomplete sub-status", () => {
  const result = filterPurchaseOrders(purchaseOrders, {
    dateType: "latestUpdatedAt",
    dateFrom: "2026-07-31",
    dateTo: "2026-07-31",
    statusCompletion: "incomplete",
  });
  assert.deepEqual(result.map((po) => po.id), ["po-b"]);
});

test("rejects mixed customers for customer-scoped documents", () => {
  const result = validateDocumentSelection({
    title: "商业发票",
    scope: "multi",
    customerPolicy: "single",
    allowedStates: ["normal", "risk"],
    available: false,
  }, purchaseOrders);
  assert.equal(result.valid, false);
  assert.equal(result.code, "MIXED_CUSTOMERS");
});

test("allows mixed customers for the internal progress workbook", () => {
  const result = validateDocumentSelection({
    title: "内部完整进度",
    scope: "multi",
    customerPolicy: "mixed",
    allowedStates: ["normal", "risk"],
    available: true,
  }, purchaseOrders);
  assert.equal(result.valid, true);
  assert.equal(result.code, "READY");
});

test("builds complete progress rows with customer identity and every sub-status", () => {
  const [row] = buildProgressExportRows([purchaseOrders[0]], customers, workflow);
  assert.equal(row.customerCode, "A");
  assert.equal(row.customerName, "Customer A");
  assert.equal(row["front.front_qty"], "80 件");
  assert.equal(row["front.front_confirmed"], "完成");
  assert.equal(row["front.special_required"], "不需要");
});

test("expands every status history event into update detail rows", () => {
  const rows = buildUpdateEventRows([purchaseOrders[0]], customers, workflow);
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0], {
    customerCode: "A",
    customerName: "Customer A",
    batch: "K1",
    poNumber: "A-1",
    stage: "前整",
    field: "前整数量",
    oldValue: 50,
    newValue: 80,
    actor: "李强",
    updatedAt: "2026-08-01 10:00",
    note: "新增 30",
  });
});
