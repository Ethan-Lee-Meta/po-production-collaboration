import type { ProgressNodeState } from "./progress.js";
import type { PurchaseOrderState } from "./purchase-orders.js";

const globalProgressScopeRoles = new Set(["administrator", "sales", "viewer"]);

export type ProgressEditBlockReason =
  | "read_only_account"
  | "purchase_order_inactive"
  | "task_not_assigned"
  | "task_not_ready";

export interface ProgressEditAccessInput {
  roleKeys: readonly string[];
  taskRoleKey: string;
  canWrite: boolean;
  purchaseOrderState: PurchaseOrderState;
  taskState: ProgressNodeState;
}

export interface ProgressEditAccess {
  canEdit: boolean;
  blockReason: ProgressEditBlockReason | null;
}

export function hasGlobalProgressScope(roleKeys: readonly string[]): boolean {
  return roleKeys.some((roleKey) => globalProgressScopeRoles.has(roleKey));
}

export function canHandleTaskRole(
  roleKeys: readonly string[],
  taskRoleKey: string,
): boolean {
  return roleKeys.includes("administrator") || roleKeys.includes(taskRoleKey);
}

export function progressEditAccess(
  input: ProgressEditAccessInput,
): ProgressEditAccess {
  if (!input.canWrite) {
    return { canEdit: false, blockReason: "read_only_account" };
  }
  if (input.purchaseOrderState !== "active") {
    return { canEdit: false, blockReason: "purchase_order_inactive" };
  }
  if (!canHandleTaskRole(input.roleKeys, input.taskRoleKey)) {
    return { canEdit: false, blockReason: "task_not_assigned" };
  }
  if (input.taskState !== "ready" && input.taskState !== "partial") {
    return { canEdit: false, blockReason: "task_not_ready" };
  }
  return { canEdit: true, blockReason: null };
}
