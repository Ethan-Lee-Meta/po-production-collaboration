import type {
  ProgressCorrectionChange,
  ProgressNodeState,
  V3FieldDefinition,
} from "@po-flow/contracts";
import type { purchaseOrders } from "../schema/purchase-orders.js";
import type {
  purchaseOrderStageTasks,
  specialProcessDecisions,
  statusValues,
} from "../schema/workflow.js";
import {
  activeFields,
  calculateTaskProgress,
  conditionalRequired,
  ProgressOverproductionConfirmationError,
} from "./progress-repository.js";
import type { WorkflowSnapshotDefinition } from "./workflow-repository.js";

export class CorrectionValidationError extends Error {}
export class CorrectionReviewConflict extends Error {}
type Stage = typeof purchaseOrderStageTasks.$inferSelect;
type Value = typeof statusValues.$inferSelect;
export interface CorrectionContext {
  po: typeof purchaseOrders.$inferSelect;
  stages: Stage[];
  task: Stage;
  definition: WorkflowSnapshotDefinition;
  field: V3FieldDefinition;
  current: Value;
  values: Map<string, Value>;
  decision: typeof specialProcessDecisions.$inferSelect | undefined;
  roleLabels: Map<string, string>;
}

export function canRequestProgressCorrection(
  rolesMatch: boolean,
  poState: string,
  stageKey: string,
  taskState: string,
) {
  if (!rolesMatch || stageKey === "po_setup") return false;
  if (poState === "cancelled") return true;
  return (
    (poState === "active" || poState === "completed") &&
    !["locked", "skipped"].includes(taskState)
  );
}

function hasReport(v: Value) {
  if (v.state === "skipped" || v.state === "locked") return false;
  if (v.numericValue !== null) return v.numericValue > 0 || v.manuallyCompleted;
  return v.value !== null && v.value !== undefined && v.value !== "";
}

function correctedValue(
  field: V3FieldDefinition,
  old: unknown,
  value: string | boolean,
) {
  if (field.type === "boolean" && typeof value === "boolean") return value;
  if (
    typeof value !== "string" ||
    !["date", "datetime", "text"].includes(field.type)
  )
    throw new CorrectionValidationError("更正内容与字段类型不符。");
  if (field.type === "text" && !/_(?:at|date)$/.test(field.key)) return value;
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    value.startsWith("0000") ||
    !Number.isFinite(Date.parse(value)) ||
    new Date(value).toISOString().slice(0, 10) !== value
  )
    throw new CorrectionValidationError("请选择有效的日期。");
  const time =
    /^\d{4}[-/]\d{1,2}[-/]\d{1,2}([T ](?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)$/.exec(
      String(old ?? ""),
    );
  return value + (time?.[1] ?? "");
}

export function planCorrection(
  ctx: CorrectionContext,
  change: ProgressCorrectionChange,
  entryAmount?: number,
) {
  const { current, field, task, po } = ctx;
  const next = { ...current };
  let before: unknown = current.value;
  let after: unknown = null;
  let delta: number | null = null;
  const stages: {
    stage: Stage;
    state: ProgressNodeState;
    releasedQuantity: number;
  }[] = [];
  const conflicts: string[] = [];
  if (change.kind === "note")
    return { next, before: null, after, delta, stages, conflicts };
  if (po.state === "cancelled")
    throw new CorrectionValidationError("取消的订单仅接受补充说明。");
  if (
    field.type === "image" ||
    current.state === "locked" ||
    current.state === "skipped"
  )
    throw new CorrectionValidationError("该字段当前不能更正。");
  if (change.kind === "quantity") {
    if (field.type !== "number" || entryAmount === undefined)
      throw new CorrectionValidationError("请选择该字段的一笔原始报数。");
    before = entryAmount;
    after = change.amount;
    delta = change.amount - entryAmount;
    const total = (current.numericValue ?? 0) + delta;
    if (!delta || total < 0 || total > 2147483647)
      throw new CorrectionValidationError("请填写不同且有效的单笔数量。");
    if (
      delta > 0 &&
      total > po.orderedQuantity &&
      !change.overproductionConfirmed
    )
      throw new ProgressOverproductionConfirmationError();
    next.value = total;
    next.numericValue = total;
    next.state =
      next.manuallyCompleted || total >= po.orderedQuantity
        ? "complete"
        : total > 0
          ? "partial"
          : "ready";
  } else if (change.kind === "retract") {
    if (field.type === "number") {
      if (!current.manuallyCompleted)
        throw new CorrectionValidationError("累计数量请选中原始报数更正。");
      before = "手动完成";
      after = "撤回手动完成";
      next.manuallyCompleted = false;
      next.state =
        (current.numericValue ?? 0) >= po.orderedQuantity
          ? "complete"
          : (current.numericValue ?? 0) > 0
            ? "partial"
            : "ready";
    } else {
      if (!hasReport(current))
        throw new CorrectionValidationError("该字段没有可撤回的记录。");
      next.value = null;
      next.state = "ready";
    }
  } else {
    if (!hasReport(current))
      throw new CorrectionValidationError("请先使用正常填报入口。");
    after = correctedValue(field, current.value, change.value);
    if (after === before)
      throw new CorrectionValidationError("更正值与当前值相同。");
    next.value = after;
    next.state = after === false ? "ready" : "complete";
  }
  const values = new Map(ctx.values);
  values.set(field.key, next);
  const start = ctx.stages.findIndex((s) => s.id === task.id);
  let incoming = ctx.stages[start - 1]?.releasedQuantity ?? po.orderedQuantity;
  let previousIncoming = incoming;
  for (const stage of ctx.stages.slice(start)) {
    const active = activeFields(ctx.definition, stage);
    const conditional = conditionalRequired(stage.stageKey, ctx.decision);
    const unlocked = incoming > 0 && conditional !== undefined;
    const progress = !unlocked
      ? { state: "locked" as const, releasedQuantity: 0 }
      : !conditional
        ? { state: "skipped" as const, releasedQuantity: incoming }
        : calculateTaskProgress(active, values, incoming, po.orderedQuantity);
    if (stage.id !== task.id && incoming < previousIncoming) {
      for (const f of active) {
        const v = values.get(f.key);
        if (!v || !hasReport(v)) continue;
        const stageName =
          ctx.definition.stages.find((s) => s.key === stage.stageKey)?.label ??
          stage.stageKey;
        if (
          incoming === 0 ||
          (v.numericValue !== null && v.numericValue > incoming)
        ) {
          conflicts.push(
            `${stageName}（${ctx.roleLabels.get(stage.roleKey) ?? stage.roleKey}）“${f.label}”已报 ${typeof v.value === "boolean" ? (v.value ? "完成" : "未完成") : v.value}，该节点的上游放行将从 ${previousIncoming} 件变为 ${incoming} 件。`,
          );
        }
      }
    }
    if (
      progress.state !== stage.state ||
      progress.releasedQuantity !== stage.releasedQuantity
    )
      stages.push({ stage, ...progress });
    if (progress.releasedQuantity === stage.releasedQuantity) break;
    previousIncoming = stage.releasedQuantity;
    incoming = progress.releasedQuantity;
  }
  // Retracting an explicit completion after later staff have worked always needs a review,
  // even if another prerequisite was already holding the release at zero.
  const downstreamWorked =
    (change.kind === "retract" ||
      (current.state === "complete" && next.value === false)) &&
    ctx.stages.slice(start + 1).some((s) =>
      activeFields(ctx.definition, s).some((f) => {
        const v = values.get(f.key);
        return v && hasReport(v);
      }),
    );
  const review = downstreamWorked
    ? "下游岗位已有填报，请核对撤回对后续进度的影响。"
    : null;
  return { next, before, after, delta, stages, conflicts, review };
}
