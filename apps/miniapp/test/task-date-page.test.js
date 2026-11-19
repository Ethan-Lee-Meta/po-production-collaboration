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

function changePicker(page, index, mode, value) {
  const picker = template.match(
    mode === "date"
      ? /<task-date\b[^>]*\/>/
      : /<picker\b[^>]*mode="time"[^>]*>/,
  );
  assert.ok(picker, `Missing native ${mode} picker`);
  if (mode === "time") assert.ok(picker[0].includes("pickerDefaults.time"));
  assert.ok(picker[0].includes('data-index="{{index}}"'));
  assert.ok(
    picker[0].includes('disabled="{{!task.canEdit || item.updating}}"'),
  );
  const [, handler] = picker[0].match(/bind:?change="(\w+)"/);
  const [, part] = picker[0].match(/data-part="(\w+)"/);
  page[handler]({
    currentTarget: { dataset: { index, part } },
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

test("an empty date remains unsubmitted until selection, then saves and reloads", async (t) => {
  const { page, patch } = await taskPage(t);
  page.selectField({ currentTarget: { dataset: { index: 0 } } });
  assert.equal(page.data.selectedFieldIndex, 0);
  assert.match(page.data.pickerDefaults.date, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(page.data.fields[0].draft, "");
  await page.saveField(0);
  assert.equal(patch.mock.callCount(), 0);
  changePicker(page, 0, "date", "2026-11-19");
  await page.saveField(0);
  assert.deepEqual(patch.mock.calls[0].arguments, [
    "/workflow-tasks/task-1/fields/booking_date",
    { kind: "value", value: "2026-11-19", expectedVersion: 2 },
  ]);
  assert.equal(page.data.fields[0].displayValue, "2026-11-19");
});

for (const first of ["time", "date"]) {
  test(`date-time selected ${first} first sends only a complete value`, async (t) => {
    const { page, patch } = await taskPage(t);
    const values = { date: "2026-11-19", time: "07:05" };
    const second = first === "date" ? "time" : "date";
    changePicker(page, 1, first, values[first]);
    await page.saveField(1);
    assert.equal(patch.mock.callCount(), 0);
    changePicker(page, 1, second, values[second]);
    await page.saveField(1);
    assert.equal(patch.mock.calls[0].arguments[1].value, "2026-11-19T07:05");
    assert.equal(page.data.fields[1].draftTime, "07:05");
    assert.equal(page.data.fields[0].draft, "");
  });
}

test("changing a saved date keeps the recorded time, precision and offset", async (t) => {
  const { page, patch } = await taskPage(t, {
    arrival: "2026-11-18T23:04:21+08:00",
  });
  changePicker(page, 1, "date", "2026-11-19");
  await page.saveField(1);
  assert.equal(
    patch.mock.calls[0].arguments[1].value,
    "2026-11-19T23:04:21+08:00",
  );
});

test("legacy date columns retain free text and also accept a calendar selection", async (t) => {
  const { page } = await taskPage(t);
  assert.equal(page.data.fields[2].draft, "待确认");
  assert.equal(page.data.fields[2].draftDate, "");
  changePicker(page, 2, "date", "2026-11-20");
  assert.equal(page.data.fields[2].draft, "2026-11-20 待确认");
  page.bindDraft({
    currentTarget: { dataset: { index: 2 } },
    detail: { value: "客户待定" },
  });
  await page.saveField(2);
  assert.equal(page.data.fields[2].displayValue, "客户待定");
  assert.equal(page.data.fields[2].draftDate, "");
});

test("a read-only task explains the restriction and ignores picker updates", async (t) => {
  const { page, patch } = await taskPage(t, { canEdit: false });
  assert.match(page.data.task.readOnlyReason, /岗位/);
  changePicker(page, 0, "date", "2026-11-20");
  await page.saveField(0);
  assert.equal(page.data.fields[0].draft, "");
  assert.equal(patch.mock.callCount(), 0);
});
