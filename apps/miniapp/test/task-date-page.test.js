const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const api = require("../services/api");

let definition;
const originalPage = global.Page;
global.Page = (options) => {
  definition = options;
};
require("../pages/task/index");
global.Page = originalPage;

const template = fs.readFileSync(
  path.resolve(__dirname, "../pages/task/index.wxml"),
  "utf8",
);

function changePicker(page, index, value) {
  const picker = template.match(/<task-date\b[^>]*\/>/);
  assert.ok(picker);
  assert.match(picker[0], /wx:elif="{{item.inputType === 'date'}}"/);
  assert.ok(picker[0].includes('data-index="{{index}}"'));
  assert.ok(
    picker[0].includes('disabled="{{!task.canEdit || item.updating}}"'),
  );
  const [, handler] = picker[0].match(/bind:?change="(\w+)"/);
  page[handler]({
    currentTarget: { dataset: { index } },
    detail: { value },
  });
}

async function taskPage(t, { canEdit = true, arrival = null } = {}) {
  const task = {
    canEdit,
    editBlockReason: canEdit ? null : "task_not_assigned",
    fields: [
      {
        key: "booking_date",
        type: "date",
        status: { version: 2, value: null },
      },
      {
        key: "accessories_arrived_at",
        type: "datetime",
        status: { version: 3, value: arrival },
      },
      {
        key: "production_order_opened_at",
        type: "text",
        status: { version: 1, value: "待确认" },
      },
      {
        key: "factory_number",
        type: "text",
        status: { version: 1, value: null },
      },
    ],
    orderedQuantity: 10,
    releasedQuantity: 0,
  };
  const previousWx = global.wx;
  global.wx = { showToast() {} };
  t.after(() => {
    global.wx = previousWx;
  });
  t.mock.method(api, "get", async () => structuredClone(task));
  const patch = t.mock.method(api, "patch", async (url, payload) => {
    const field = task.fields.find((item) => item.key === url.split("/").pop());
    field.status = {
      value: payload.value,
      version: payload.expectedVersion + 1,
    };
    return { field: field.status, taskState: "partial", releasedQuantity: 0 };
  });
  const page = {
    ...definition,
    data: { ...structuredClone(definition.data), taskId: "task-1" },
    setData(changes) {
      for (const [key, value] of Object.entries(changes)) {
        const field = /^fields\[(\d+)\]\.(\w+)$/.exec(key);
        if (field) this.data.fields[field[1]][field[2]] = value;
        else this.data[key] = value;
      }
    },
  };
  await page.loadTask();
  return { page, patch };
}

test("the calendar and the standard input are mutually exclusive in the task editor", () => {
  assert.match(
    template,
    /<task-date\b[^>]*\/>\s*<view wx:else[^>]*>\s*<input\b/,
  );
  assert.doesNotMatch(template, /mode="time"/);
});

test("an empty date remains unsubmitted until selection, then saves and reloads", async (t) => {
  const { page, patch } = await taskPage(t);
  page.selectField({ currentTarget: { dataset: { index: 0 } } });
  assert.equal(page.data.selectedFieldIndex, 0);
  assert.equal(page.data.fields[0].draft, "");
  await page.saveField(0);
  assert.equal(patch.mock.callCount(), 0);
  changePicker(page, 0, "2026-11-19");
  await page.saveField(0);
  assert.deepEqual(patch.mock.calls[0].arguments, [
    "/workflow-tasks/task-1/fields/booking_date",
    { kind: "value", value: "2026-11-19", expectedVersion: 2 },
  ]);
  assert.equal(page.data.fields[0].displayValue, "2026-11-19");
});

test("one day selection is sufficient for a new arrival without inventing a time", async (t) => {
  const { page, patch } = await taskPage(t);
  changePicker(page, 1, "2026-11-19");
  await page.saveField(1);
  assert.equal(patch.mock.calls[0].arguments[1].value, "2026-11-19");
  assert.equal(page.data.fields[1].displayValue, "2026-11-19");
  assert.equal(page.data.fields[0].draft, "");
});

test("changing a saved date keeps the recorded time, precision and offset", async (t) => {
  const { page, patch } = await taskPage(t, {
    arrival: "2026-11-18T23:04:21+08:00",
  });
  changePicker(page, 1, "2026-11-19");
  await page.saveField(1);
  assert.equal(
    patch.mock.calls[0].arguments[1].value,
    "2026-11-19T23:04:21+08:00",
  );
});

test("a legacy text date shows its saved value until a calendar day replaces it", async (t) => {
  const { page, patch } = await taskPage(t);
  assert.equal(page.data.fields[2].displayValue, "待确认");
  assert.equal(page.data.fields[2].draftDate, "");
  changePicker(page, 2, "2026-02-30");
  page.bindDraft({
    currentTarget: { dataset: { index: 2 } },
    detail: { value: "客户待定" },
  });
  await page.saveField(2);
  assert.equal(patch.mock.callCount(), 0);
  changePicker(page, 2, "2026-11-20");
  page.bindNote({ detail: { value: "客户已确认" } });
  await page.saveField(2);
  assert.deepEqual(patch.mock.calls[0].arguments[1], {
    kind: "value",
    value: "2026-11-20",
    expectedVersion: 1,
    note: "客户已确认",
  });
  assert.equal(page.data.fields[2].displayValue, "2026-11-20");
  assert.equal(page.data.fields[2].draftDate, "2026-11-20");
});

test("cancelling the update discards the chosen day", async (t) => {
  const { page, patch } = await taskPage(t);
  const card = { currentTarget: { dataset: { index: 2 } } };
  page.selectField(card);
  changePicker(page, 2, "2026-11-21");
  page.closeEditor();
  page.selectField(card);
  assert.equal(page.data.fields[2].draftDate, "");
  assert.equal(page.data.fields[2].displayValue, "待确认");
  await page.saveField(2);
  assert.equal(patch.mock.callCount(), 0);
});

test("ordinary text fields still save typed updates", async (t) => {
  const { page, patch } = await taskPage(t);
  page.bindDraft({
    currentTarget: { dataset: { index: 3 } },
    detail: { value: "工厂 036" },
  });
  await page.saveField(3);
  assert.equal(patch.mock.calls[0].arguments[1].value, "工厂 036");
});

test("a read-only task explains the restriction and ignores picker updates", async (t) => {
  const { page, patch } = await taskPage(t, { canEdit: false });
  assert.match(page.data.task.readOnlyReason, /岗位/);
  changePicker(page, 0, "2026-11-20");
  await page.saveField(0);
  assert.equal(page.data.fields[0].draft, "");
  assert.equal(patch.mock.callCount(), 0);
});
