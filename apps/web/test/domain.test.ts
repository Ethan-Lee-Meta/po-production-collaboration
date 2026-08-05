import { describe, expect, it } from "vitest";

import {
  buildQuery,
  canAccessRoute,
  daysUntil,
  escapeHtml,
  routeFromHash,
  routesForPermissions,
  taskPercent,
} from "../src/domain.js";

describe("web domain", () => {
  it("accepts only registered routes", () => {
    expect(routeFromHash("#/progress")).toBe("progress");
    expect(routeFromHash("#/admin")).toBe("admin");
    expect(routeFromHash("#unknown")).toBe("overview");
  });

  it("exposes only routes allowed by server-aligned permissions", () => {
    const permissions = ["po.read", "progress.read"];

    expect(routesForPermissions(permissions).map(({ key }) => key)).toEqual([
      "overview",
      "purchase-orders",
      "progress",
    ]);
    expect(canAccessRoute("imports", permissions)).toBe(false);
    expect(canAccessRoute("documents", permissions)).toBe(false);
    expect(canAccessRoute("admin", permissions)).toBe(false);
    expect(
      routesForPermissions([...permissions, "system.admin"]).map(
        ({ key }) => key,
      ),
    ).toContain("admin");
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
