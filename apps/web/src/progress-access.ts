export type WebProgressScope = "all" | "mine";

export interface ProgressScopeNotice {
  title: string;
  description: string;
  kind: "admin" | "global" | "mine" | "readonly";
}

const globalProgressRoles = new Set(["administrator", "sales", "viewer"]);

export function progressScopeForRoles(
  roleKeys: readonly string[],
): WebProgressScope {
  return roleKeys.some((roleKey) => globalProgressRoles.has(roleKey))
    ? "all"
    : "mine";
}

export function progressScopeNotice(
  roleKeys: readonly string[],
  canWrite: boolean,
): ProgressScopeNotice {
  if (roleKeys.includes("administrator")) {
    return {
      title: "管理员范围：全部生产进度",
      description:
        "可查看全部 PO 和全部节点；活动且已放行的节点可由管理员更新。",
      kind: "admin",
    };
  }
  if (!canWrite && roleKeys.includes("viewer")) {
    return {
      title: "只读范围：全部生产进度",
      description: "可查看全部 PO 和完整节点；不能修改 PO、节点或生成文件。",
      kind: "readonly",
    };
  }
  if (progressScopeForRoles(roleKeys) === "all") {
    return {
      title: "全部生产进度",
      description: "可查看全部 PO，并更新本人岗位已放行的节点。",
      kind: "global",
    };
  }
  return {
    title: "我的岗位任务",
    description: canWrite
      ? "列表显示本人岗位的节点，上游放行后即可更新。"
      : "当前账号仅有查看权限。",
    kind: "mine",
  };
}

export const progressEditReasonLabel: Record<string, string> = {
  purchase_order_inactive: "只读：PO 已结束或取消",
  read_only_account: "只读：当前账号没有更新权限",
  task_not_assigned: "只读：当前账号的岗位不能办理此节点",
  task_not_ready: "只读：节点尚未放行或已经完成",
};
