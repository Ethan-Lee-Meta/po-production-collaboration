const test = require("node:test");
const assert = require("node:assert/strict");

const {
  buildQuery,
  dateDraftParts,
  didFieldUpdateCommit,
  fieldInputType,
  localPickerValues,
  poStateLabels,
  progressPercent,
  statusValue,
  updatePayload,
} = require("../services/task-domain");

test("caps displayed task progress at one hundred percent", () => {
  assert.equal(
    progressPercent({ releasedQuantity: 1_050, orderedQuantity: 1_000 }),
    100,
  );
});

test("reconciles a committed update after the success response is lost", () => {
  assert.equal(
    didFieldUpdateCommit(
      { type: "text", status: { version: 2, value: "old" } },
      "new value",
      { type: "text", status: { version: 3, value: "new value" } },
    ),
    true,
  );
  assert.equal(
    didFieldUpdateCommit(
      { type: "number", status: { version: 4, numericValue: 100 } },
      "25",
      { type: "number", status: { version: 5, numericValue: 125 } },
    ),
    true,
  );
  assert.equal(
    didFieldUpdateCommit(
      { type: "text", status: { version: 2, value: "old" } },
      "ours",
      { type: "text", status: { version: 3, value: "another update" } },
    ),
    false,
  );
});

test("builds additive quantity updates with optimistic concurrency", () => {
  assert.deepEqual(
    updatePayload({ type: "number", status: { version: 3 } }, "120", true),
    {
      kind: "quantity",
      addition: 120,
      expectedVersion: 3,
      overproductionConfirmed: true,
    },
  );
});

test("maps dynamic V3 field types to native controls", () => {
  assert.equal(fieldInputType({ type: "date" }), "date");
  assert.equal(fieldInputType({ type: "datetime" }), "datetime");
  for (const key of [
    "ex_factory_date",
    "production_order_opened_at",
    "yarn_arrived_at",
  ]) {
    assert.equal(fieldInputType({ type: "text", key }), "date");
  }
  assert.equal(fieldInputType({ type: "text", key: "factory_number" }), "text");
  assert.equal(fieldInputType({ type: "number" }), "number");
  assert.equal(fieldInputType({ type: "boolean" }), "text");
});

test("separates valid calendar values from empty or free-form drafts", () => {
  for (const value of [null, "另行通知", "2026-02-30", "2026-11-18 25:41"]) {
    assert.equal(dateDraftParts(value).draftDate, "");
  }
  assert.equal(dateDraftParts("2024/2/29").draftDate, "2024-02-29");
  assert.deepEqual(dateDraftParts("2026-11-18T00:05:30.123+08:00"), {
    draftDate: "2026-11-18",
    draftTime: "00:05",
    timeSuffix: ":30.123+08:00",
  });
  assert.deepEqual(localPickerValues(new Date(2026, 0, 2, 0, 3)), {
    date: "2026-01-02",
    time: "00:03",
  });
});

test("builds encoded non-empty task queries", () => {
  assert.equal(
    buildQuery({ customerId: "c1", keyword: "PO 1", state: "" }),
    "?customerId=c1&keyword=PO%201",
  );
});

test("formats complete-progress values and inactive branches", () => {
  assert.equal(poStateLabels.active, "生产中");
  assert.equal(
    statusValue({
      type: "number",
      unit: "件",
      status: { numericValue: 120 },
    }),
    "120件",
  );
  assert.equal(statusValue({ applicable: false }), "本批号不适用");
});
