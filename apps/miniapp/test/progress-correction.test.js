const assert = require("node:assert/strict");
const test = require("node:test");
const api = require("../services/api");
let options;
global.Component = (definition) => {
  options = definition;
};
require("../components/progress-correction/index");
delete global.Component;
function editor(
  field,
  task = {
    id: "task-fixture",
    orderedQuantity: 182,
    purchaseOrderState: "active",
  },
) {
  return {
    ...options.methods,
    properties: { field, task },
    data: { ...options.data },
    setData(update) {
      Object.assign(this.data, update);
    },
    triggerEvent(name, detail) {
      this.saved = { name, detail };
    },
  };
}
test("date correction confirms a day and reuses its request key after a lost response and reopening", async (t) => {
  const memory = new Map();
  global.wx = {
    showModal: (o) => o.success?.({ confirm: true }),
    showToast() {},
    getStorageSync: (k) => memory.get(k),
    setStorageSync: (k, v) => memory.set(k, v),
    removeStorageSync: (k) => memory.delete(k),
  };
  t.after(() => {
    delete global.wx;
  });
  const field = {
    key: "production_order_opened_at",
    inputType: "date",
    type: "datetime",
    draftDate: "2026-09-08",
    status: { version: 3, value: "2026-09-08 10:30" },
  };
  const calls = [];
  t.mock.method(api, "post", async (path, body) => {
    calls.push({ path, body });
    if (calls.length === 1) throw Error("网络连接中断");
    return { status: "applied" };
  });
  for (let i = 0; i < 2; i++) {
    const instance = editor(field);
    instance.openEditor();
    instance.inputValue({ detail: { value: "2026-09-09" } });
    instance.chooseReason({
      currentTarget: { dataset: { reason: "日期误选" } },
    });
    await instance.submit();
    if (i === 0) assert.match(instance.data.error, /中断/);
    else assert.equal(instance.saved.detail.fieldKey, field.key);
  }
  assert.deepEqual(calls[0], calls[1]);
  assert.deepEqual(calls[1].body.change, {
    kind: "value",
    value: "2026-09-09",
  });
  assert.equal(memory.size, 0);
});
test("zeroing one quantity entry previews only its effective contribution and sends the source event", async (t) => {
  global.wx = {
    showModal: (o) => o.success?.({ confirm: true }),
    showToast() {},
  };
  t.after(() => {
    delete global.wx;
  });
  const field = {
    key: "washing_quantity",
    type: "number",
    status: { value: 120, numericValue: 120, version: 4 },
    reportEntries: [
      { id: "source-1", effectiveAmount: 100, originalAmount: 105 },
    ],
  };
  const instance = editor(field);
  const calls = [];
  t.mock.method(api, "post", async (_path, body) => {
    calls.push(body);
    return { status: "applied" };
  });
  instance.openEditor();
  instance.pickEntry({ currentTarget: { dataset: { index: 0 } } });
  instance.zeroEntry();
  assert.equal(instance.data.projected, 20);
  await Promise.all([instance.submit(), instance.submit()]);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].change, {
    kind: "quantity",
    eventId: "source-1",
    amount: 0,
  });
});
