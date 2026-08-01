import test from "node:test";
import assert from "node:assert/strict";

import { calculateReleasedQuantity, validateQuantityUpdate } from "./domain.js";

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
