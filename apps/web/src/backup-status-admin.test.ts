import { describe, expect, it } from "vitest";

import { backupStatusMarkup } from "./backup-status-admin.js";
import type { BackupStatus } from "./types.js";

function status(state: BackupStatus["status"]): BackupStatus {
  return {
    checkedAt: "2026-08-09T13:00:00.000Z",
    environment: "production",
    issues:
      state === "ready"
        ? []
        : [
            {
              code: "rehearsal_stale",
              message: "恢复演练已过期。",
              severity: "blocked",
            },
          ],
    lastGate: null,
    latestBackup: null,
    latestRehearsal: null,
    maintenance: { active: false, state: "inactive" },
    status: state,
    version: 1,
  };
}

describe("backup status administration", () => {
  it("presents ready and blocked states without raw backup actions", () => {
    expect(backupStatusMarkup(status("ready"))).toContain("恢复门禁就绪");
    const blocked = backupStatusMarkup(status("blocked"));
    expect(blocked).toContain("生产门禁已阻止");
    expect(blocked).toContain("恢复演练已过期。");
    expect(blocked).not.toContain("/srv/");
    expect(blocked).not.toContain("download");
    expect(blocked).not.toContain("private key");
  });
});
