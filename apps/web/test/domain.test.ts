import { describe, expect, it } from "vitest";

import {
  buildQuery,
  daysUntil,
  escapeHtml,
  routeFromHash,
  taskPercent,
} from "../src/domain.js";

describe("web domain", () => {
  it("accepts only registered routes", () => {
    expect(routeFromHash("#/progress")).toBe("progress");
    expect(routeFromHash("#unknown")).toBe("overview");
  });

  it("omits empty filters from API queries", () => {
    expect(buildQuery({ customerId: "c1", state: "", limit: 100 })).toBe(
      "?customerId=c1&limit=100",
    );
  });

  it("escapes imported customer content", () => {
    expect(escapeHtml('<img src=x onerror="bad">')).toBe(
      "&lt;img src=x onerror=&quot;bad&quot;&gt;",
    );
  });

  it("caps visible progress but preserves overproduction elsewhere", () => {
    expect(taskPercent({ orderedQuantity: 100, releasedQuantity: 130 })).toBe(
      100,
    );
    expect(taskPercent({ orderedQuantity: 100, releasedQuantity: 45 })).toBe(
      45,
    );
  });

  it("calculates date urgency from local calendar days", () => {
    expect(daysUntil("2026-08-05", new Date(2026, 7, 2, 23))).toBe(3);
  });
});
