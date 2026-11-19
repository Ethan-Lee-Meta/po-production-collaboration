import { describe, expect, it } from "vitest";

import {
  hasGlobalProgressScope,
  progressEditAccess,
} from "./progress-access.js";

describe("progress access policy", () => {
  it("grants global read scope only to administrator, sales, and viewer roles", () => {
    expect(hasGlobalProgressScope(["administrator"])).toBe(true);
    expect(hasGlobalProgressScope(["sales"])).toBe(true);
    expect(hasGlobalProgressScope(["viewer"])).toBe(true);
    expect(hasGlobalProgressScope(["front_finishing", "viewer"])).toBe(true);
    expect(hasGlobalProgressScope(["front_finishing"])).toBe(false);
    expect(hasGlobalProgressScope(["shipping", "production"])).toBe(false);
  });

  it("explains every edit boundary in priority order", () => {
    const base = {
      roleKeys: ["front_finishing", "sales"],
      taskRoleKey: "sales",
      canWrite: true,
      purchaseOrderState: "active" as const,
      taskState: "ready" as const,
    };
    expect(progressEditAccess(base)).toEqual({
      canEdit: true,
      blockReason: null,
    });
    expect(progressEditAccess({ ...base, canWrite: false })).toEqual({
      canEdit: false,
      blockReason: "read_only_account",
    });
    expect(
      progressEditAccess({ ...base, purchaseOrderState: "cancelled" }),
    ).toEqual({
      canEdit: false,
      blockReason: "purchase_order_inactive",
    });
    expect(
      progressEditAccess({
        ...base,
        roleKeys: ["production", "miniapp_administrator"],
      }),
    ).toEqual({
      canEdit: false,
      blockReason: "task_not_assigned",
    });
    expect(progressEditAccess({ ...base, taskState: "locked" })).toEqual({
      canEdit: false,
      blockReason: "task_not_ready",
    });
  });

  it("allows administrators to edit any active ready task", () => {
    expect(
      progressEditAccess({
        roleKeys: ["administrator"],
        taskRoleKey: "sales",
        canWrite: true,
        purchaseOrderState: "active",
        taskState: "partial",
      }),
    ).toEqual({ canEdit: true, blockReason: null });
  });
});
