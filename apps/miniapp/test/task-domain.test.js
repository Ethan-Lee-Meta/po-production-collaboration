const test = require("node:test");
const assert = require("node:assert/strict");

const {
  fieldInputType,
  progressPercent,
  updatePayload,
} = require("../services/task-domain");

test("caps displayed task progress at one hundred percent", () => {
  assert.equal(
    progressPercent({ releasedQuantity: 1_050, orderedQuantity: 1_000 }),
    100,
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
  assert.equal(fieldInputType({ type: "datetime" }), "datetime");
  assert.equal(fieldInputType({ type: "boolean" }), "text");
});
