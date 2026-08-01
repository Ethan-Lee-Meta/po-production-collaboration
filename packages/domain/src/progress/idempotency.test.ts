import { describe, expect, it } from "vitest";

import { evaluateIdempotency } from "./idempotency.js";

describe("evaluateIdempotency", () => {
  it("executes a new idempotency key", () => {
    expect(evaluateIdempotency(null, "request-a")).toEqual({
      action: "EXECUTE",
    });
  });

  it("replays the first result for the same request", () => {
    const result = { cumulativeQuantity: 500 };

    expect(
      evaluateIdempotency({ requestHash: "request-a", result }, "request-a"),
    ).toEqual({ action: "REPLAY", result });
  });

  it("rejects reusing the key with a different request", () => {
    expect(
      evaluateIdempotency(
        { requestHash: "request-a", result: { cumulativeQuantity: 500 } },
        "request-b",
      ),
    ).toEqual({ action: "CONFLICT" });
  });
});
