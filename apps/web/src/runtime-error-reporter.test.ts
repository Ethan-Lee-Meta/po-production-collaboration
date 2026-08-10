import { describe, expect, it } from "vitest";

import { sanitizeRuntimeError } from "./runtime-error-reporter.js";

describe("runtime error reporter", () => {
  it("redacts credential-like values and enforces a length bound", () => {
    const sanitized = sanitizeRuntimeError(
      `password=secret-value token: bearer-value ${"x".repeat(100)}`,
      80,
    );
    expect(sanitized).not.toContain("secret-value");
    expect(sanitized).not.toContain("bearer-value");
    expect(sanitized.length).toBeLessThanOrEqual(80);
  });
});
