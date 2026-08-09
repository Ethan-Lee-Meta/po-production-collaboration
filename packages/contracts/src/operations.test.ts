import { describe, expect, it } from "vitest";

import { backupStatusSchema } from "./operations.js";

describe("backup status contract", () => {
  it("accepts status-only operations data and rejects raw server paths", () => {
    const status = {
      checkedAt: "2026-08-09T12:00:00.000Z",
      environment: "production",
      issues: [],
      lastGate: null,
      latestBackup: null,
      latestRehearsal: null,
      maintenance: { active: false, state: "inactive" },
      status: "unavailable",
      version: 1,
    };
    expect(backupStatusSchema.safeParse(status).success).toBe(true);
    expect(
      backupStatusSchema.safeParse({
        ...status,
        archivePath: "/srv/po-flow/backups/private.dump",
      }).success,
    ).toBe(false);
  });
});
