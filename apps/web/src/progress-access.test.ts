import { describe, expect, it } from "vitest";

import {
  progressEditReasonLabel,
  progressScopeForRoles,
  progressScopeNotice,
} from "./progress-access.js";

describe("web progress access scope", () => {
  it("uses global scope for administrator, sales, and viewer roles", () => {
    expect(progressScopeForRoles(["administrator"])).toBe("all");
    expect(progressScopeForRoles(["sales"])).toBe("all");
    expect(progressScopeForRoles(["viewer"])).toBe("all");
    expect(progressScopeForRoles(["front_finishing"])).toBe("mine");
  });

  it("explains administrator, read-only, and assigned-task ranges", () => {
    expect(progressScopeNotice(["administrator"], true)).toMatchObject({
      kind: "admin",
      title: "管理员范围：全部生产进度",
    });
    expect(progressScopeNotice(["viewer"], false)).toMatchObject({
      kind: "readonly",
      title: "只读范围：全部生产进度",
    });
    expect(progressScopeNotice(["shipping"], true)).toMatchObject({
      kind: "mine",
      title: "我的岗位任务",
    });
    expect(
      progressScopeNotice(["sales", "viewer"], true).description,
    ).toContain("更新本人岗位已放行");
  });

  it("provides explicit edit-block labels", () => {
    expect(progressEditReasonLabel.read_only_account).toContain("没有更新权限");
    expect(progressEditReasonLabel.task_not_assigned).toContain("岗位");
    expect(progressEditReasonLabel.task_not_ready).toContain("尚未放行");
  });
});
