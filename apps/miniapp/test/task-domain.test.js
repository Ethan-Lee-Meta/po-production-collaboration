const test = require("node:test");
const assert = require("node:assert/strict");

const {
  buildQuery,
  didFieldUpdateCommit,
  fieldInputType,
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
  assert.equal(fieldInputType({ type: "datetime" }), "text");
  assert.equal(fieldInputType({ type: "boolean" }), "text");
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
