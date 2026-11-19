const assert = require("node:assert/strict");
const test = require("node:test");
const {
  hasDateShortcut,
  replaceDraftDate,
} = require("../services/task-domain");

let definition;
global.Component = (options) => {
  definition = options;
};
require("../components/task-date/index");
delete global.Component;

function calendar(value = "", disabled = false) {
  const changes = [];
  return {
    ...definition.methods,
    properties: { value, disabled },
    data: { ...definition.data },
    changes,
    setData(update) {
      Object.assign(this.data, update);
    },
    triggerEvent(name, detail) {
      changes.push({ name, ...detail });
    },
  };
}

const event = (dataset) => ({ currentTarget: { dataset } });

test("an empty date opens on the local month and cancel keeps it unfilled", () => {
  const picker = calendar();
  picker.toggle();
  const today = new Date();
  assert.equal(picker.data.expanded, true);
  assert.equal(picker.data.year, today.getFullYear());
  assert.equal(picker.data.month, today.getMonth() + 1);
  assert.equal(picker.data.days.find((d) => d.today).day, today.getDate());
  assert.ok(!picker.data.days.some((d) => d.selected));
  picker.close();
  assert.equal(picker.data.expanded, false);
  assert.deepEqual(picker.changes, []);
});

test("reopens on a stored date and navigates across leap months and years", () => {
  const picker = calendar("2024/2/29 12:15");
  picker.toggle();
  assert.equal(picker.data.days.find((d) => d.selected).key, "2024-02-29");
  assert.equal(
    picker.data.days.findIndex((d) => d.day === 1),
    3,
  );
  picker.move(event({ months: 12 }));
  assert.equal(picker.data.days.at(-1).key, "2025-02-28");
  picker.move(event({ months: -1 }));
  picker.move(event({ months: -1 }));
  assert.equal(picker.data.days.at(-1).key, "2024-12-31");
  picker.choose(event({ date: "2024-12-16" }));
  assert.deepEqual(picker.changes, [{ name: "change", value: "2024-12-16" }]);
  assert.equal(picker.data.expanded, false);
});

test("choosing today explicitly works even when the picker opened on today", () => {
  const picker = calendar("2025-02-31");
  picker.toggle();
  const today = picker.data.days.find((d) => d.today).key;
  picker.choose(event({}));
  assert.deepEqual(picker.changes, [{ name: "change", value: today }]);
});

test("a read-only field cannot open the calendar or emit a change", () => {
  const picker = calendar("2026-11-10", true);
  picker.toggle();
  picker.choose(event({ date: "2026-11-12" }));
  assert.equal(picker.data.expanded, false);
  assert.deepEqual(picker.changes, []);
});

test("date shortcuts retain existing time, timezone and free-form notes", () => {
  const day = "2026-11-19";
  assert.ok(
    hasDateShortcut({ type: "datetime", key: "accessories_arrived_at" }),
  );
  assert.ok(
    hasDateShortcut({ type: "text", key: "production_order_opened_at" }),
  );
  assert.ok(!hasDateShortcut({ type: "text", key: "freight_method" }));
  assert.ok(!hasDateShortcut({ type: "number", key: "amount" }));
  assert.equal(
    replaceDraftDate("2026/7/2 15:03 已确认", day),
    `${day} 15:03 已确认`,
  );
  assert.equal(
    replaceDraftDate("2025-12-31T22:17:00+08:00", day),
    `${day}T22:17:00+08:00`,
  );
  assert.equal(replaceDraftDate("上午开单", day), `${day} 上午开单`);
  assert.equal(replaceDraftDate("", day), day);
});
