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
): ProgressScopeNotice {
  if (roleKeys.includes("administrator")) {
    return {
      title: "管理员范围：全部生产进度",
      description:
        "可查看全部 PO 和全部节点；活动且已放行的节点可由管理员更新。",
      kind: "admin",
    };
  }
  if (roleKeys.includes("viewer")) {
    return {
      title: "只读范围：全部生产进度",
      description: "可查看全部 PO 和完整节点；不能修改 PO、节点或生成文件。",
      kind: "readonly",
    };
  }
  if (roleKeys.includes("sales")) {
    return {
      title: "营业范围：全部生产进度",
      description:
        "可查看全部 PO 和完整节点；生产节点仅能更新分配给自己的活动节点。",
      kind: "global",
    };
  }
  return {
    title: "岗位范围：本人任务",
    description:
      "列表仅显示分配给本人的任务；打开 PO 后可只读查看全部节点，只能更新本人已放行节点。",
    kind: "mine",
  };
}

export const progressEditReasonLabel: Record<string, string> = {
  purchase_order_inactive: "只读：PO 已结束或取消",
  read_only_account: "只读：当前账号没有更新权限",
  task_not_assigned: "只读：节点未分配给当前账号",
  task_not_ready: "只读：节点尚未放行或已经完成",
};
