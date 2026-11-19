import {
  canHandleTaskRole,
  type ProgressCorrectionView,
  type SubmitProgressCorrection,
  type ReviewProgressCorrection,
  type ReportedQuantityEntry,
} from "@po-flow/contracts";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { Database } from "../client.js";
import { auditEvents } from "../schema/audit.js";
import { roles, users } from "../schema/identity.js";
import { progressCorrections as corrections } from "../schema/progress-corrections.js";
import { purchaseOrders } from "../schema/purchase-orders.js";
import {
  purchaseOrderStageTasks as stages,
  purchaseOrderWorkflowSnapshots as snapshots,
  specialProcessDecisions,
  statusEvents,
  statusValues,
} from "../schema/workflow.js";
import {
  activeFields,
  ProgressFieldNotFoundError,
  ProgressTaskNotFoundError,
  ProgressPermissionError,
  ProgressVersionConflictError,
} from "./progress-repository.js";
import {
  canRequestProgressCorrection,
  CorrectionReviewConflict,
  CorrectionValidationError,
  type CorrectionContext,
  planCorrection,
} from "./progress-correction-plan.js";
import type {
  WorkflowActor,
  WorkflowSnapshotDefinition,
} from "./workflow-repository.js";

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Actor = WorkflowActor & {
  roleKeys: readonly string[];
  canWrite: boolean;
  isAdmin: boolean;
};
type Row = typeof corrections.$inferSelect;
const reviewer = alias(users, "correction_reviewer");

async function lockContext(
  tx: Tx,
  taskId: string,
  fieldKey: string,
): Promise<CorrectionContext> {
  const [ref] = await tx
    .select({ id: stages.purchaseOrderId })
    .from(stages)
    .where(eq(stages.id, taskId));
  if (!ref) throw new ProgressTaskNotFoundError();
  const [po] = await tx
    .select()
    .from(purchaseOrders)
    .where(eq(purchaseOrders.id, ref.id))
    .for("update");
  if (!po) throw new ProgressTaskNotFoundError();
  const tasks = await tx
    .select()
    .from(stages)
    .where(eq(stages.purchaseOrderId, po.id))
    .orderBy(asc(stages.sequence))
    .for("update");
  const task = tasks.find((t) => t.id === taskId);
  if (!task) throw new ProgressTaskNotFoundError();
  const [snapshot] = await tx
    .select({ definition: snapshots.definition })
    .from(snapshots)
    .where(eq(snapshots.id, task.workflowSnapshotId));
  if (!snapshot) throw new ProgressTaskNotFoundError();
  const definition = snapshot.definition as WorkflowSnapshotDefinition;
  const field = activeFields(definition, task).find((f) => f.key === fieldKey);
  const rows = await tx
    .select()
    .from(statusValues)
    .where(eq(statusValues.workflowSnapshotId, task.workflowSnapshotId))
    .for("update");
  const values = new Map(rows.map((v) => [v.fieldKey, v]));
  const current = values.get(fieldKey);
  if (!field || !current) throw new ProgressFieldNotFoundError();
  const [decision] = await tx
    .select()
    .from(specialProcessDecisions)
    .where(
      eq(specialProcessDecisions.workflowSnapshotId, task.workflowSnapshotId),
    );
  const roleNames = await tx
    .select({ key: roles.key, name: roles.name })
    .from(roles);
  return {
    po,
    roleLabels: new Map(roleNames.map((role) => [role.key, role.name])),
    stages: tasks,
    task,
    definition,
    field,
    current,
    values,
    decision,
  };
}

async function quantityEntries(
  db: Database | Tx,
  taskId: string,
  entryId?: string,
): Promise<ReportedQuantityEntry[]> {
  const rows = await db
    .select({
      id: statusEvents.id,
      fieldKey: statusEvents.fieldKey,
      original: statusEvents.quantityDelta,
      adjustment: sql<number>`coalesce((select sum(${corrections.quantityDelta}) from ${corrections} where ${corrections.sourceEventId}=${statusEvents.id} and ${corrections.status}='applied'),0)`,
      createdAt: statusEvents.createdAt,
      actor: users.displayName,
    })
    .from(statusEvents)
    .innerJoin(statusValues, eq(statusValues.id, statusEvents.statusValueId))
    .innerJoin(
      stages,
      and(
        eq(stages.workflowSnapshotId, statusValues.workflowSnapshotId),
        eq(stages.stageKey, statusValues.stageKey),
      ),
    )
    .leftJoin(users, eq(users.id, statusEvents.actorId))
    .where(
      and(
        eq(stages.id, taskId),
        eq(statusEvents.eventType, "quantity_added"),
        entryId ? eq(statusEvents.id, entryId) : undefined,
      ),
    )
    .orderBy(desc(statusEvents.createdAt), desc(statusEvents.id));
  return rows.map((r) => ({
    id: r.id,
    fieldKey: r.fieldKey,
    originalAmount: r.original ?? 0,
    effectiveAmount: (r.original ?? 0) + Number(r.adjustment),
    actor: r.actor ?? "系统",
    createdAt: r.createdAt.toISOString(),
  }));
}

async function prepare(
  tx: Tx,
  ctx: CorrectionContext,
  input: SubmitProgressCorrection,
) {
  if (ctx.current.version !== input.expectedVersion)
    throw new ProgressVersionConflictError();
  let entryAmount: number | undefined;
  if (input.change.kind === "quantity") {
    const [entry] = await quantityEntries(
      tx,
      ctx.task.id,
      input.change.eventId,
    );
    if (!entry || entry.fieldKey !== ctx.field.key)
      throw new CorrectionValidationError("这笔报数不属于该字段。");
    entryAmount = entry.effectiveAmount;
  }
  return planCorrection(ctx, input.change, entryAmount);
}

function display(value: unknown) {
  if (value === null || value === undefined) return "未填写";
  if (typeof value === "boolean") return value ? "完成" : "未完成";
  return String(value);
}

async function audit(
  tx: Tx,
  ctx: CorrectionContext,
  row: Row,
  actor: Actor,
  action: string,
  reason: string,
) {
  await tx.insert(auditEvents).values({
    customerId: ctx.po.customerId,
    purchaseOrderId: ctx.po.id,
    actorId: actor.id,
    sourceClient: actor.sourceClient,
    requestId: actor.requestId,
    action,
    entityType: "progress_correction",
    entityId: row.id,
    oldValue: row.beforeValue,
    newValue: row.afterValue,
    reason: ctx.field.label + " · " + reason,
  });
}

async function applyCorrection(
  tx: Tx,
  ctx: CorrectionContext,
  row: Row,
  plan: Awaited<ReturnType<typeof prepare>>,
  actor: Actor,
) {
  const now = new Date();
  const { current, po, task, field } = ctx;
  const { next } = plan;
  if (row.change.kind !== "note") {
    await tx
      .update(statusValues)
      .set({
        value: next.value,
        numericValue: next.numericValue,
        state: next.state,
        manuallyCompleted: next.manuallyCompleted,
        version: current.version + 1,
        updatedAt: now,
        updatedBy: actor.id,
        completedAt:
          next.state === "complete" ? (current.completedAt ?? now) : null,
      })
      .where(eq(statusValues.id, current.id));
    const changes = plan.stages;
    for (const p of changes) {
      await tx
        .update(stages)
        .set({
          state: p.state,
          releasedQuantity: p.releasedQuantity,
          version: p.stage.version + 1,
          updatedAt: now,
          readyAt: p.state === "locked" ? null : (p.stage.readyAt ?? now),
          completedAt:
            p.state === "complete" || p.state === "skipped"
              ? (p.stage.completedAt ?? now)
              : null,
          skipReason:
            p.state === "skipped" ? "special_process_not_required" : null,
        })
        .where(eq(stages.id, p.stage.id));
      if (p.stage.id === task.id) continue;
      const keys = activeFields(ctx.definition, p.stage).map((f) => f.key);
      if (keys.length === 0) continue;
      const where = and(
        eq(statusValues.workflowSnapshotId, task.workflowSnapshotId),
        inArray(statusValues.fieldKey, keys),
      );
      if (p.state === "locked" || p.state === "skipped") {
        await tx
          .update(statusValues)
          .set({
            state: p.state,
            version: sql`${statusValues.version}+1`,
            updatedAt: now,
            completedAt: p.state === "skipped" ? now : null,
          })
          .where(where);
      } else if (p.stage.state === "locked" || p.stage.state === "skipped") {
        await tx
          .update(statusValues)
          .set({
            state: "ready",
            version: sql`${statusValues.version}+1`,
            updatedAt: now,
            completedAt: null,
          })
          .where(
            and(where, inArray(statusValues.state, ["locked", "skipped"])),
          );
      }
    }
    if (!changes.some((p) => p.stage.id === task.id))
      await tx
        .update(stages)
        .set({ version: task.version + 1, updatedAt: now })
        .where(eq(stages.id, task.id));
    const final = ctx.stages.at(-1);
    const last = changes.find((p) => p.stage.id === final?.id);
    if (last) {
      const newState =
        last.state === "complete" && last.releasedQuantity >= po.orderedQuantity
          ? "completed"
          : "active";
      if (newState !== po.state) {
        await tx
          .update(purchaseOrders)
          .set({
            state: newState,
            rowVersion: po.rowVersion + 1,
            updatedAt: now,
          })
          .where(eq(purchaseOrders.id, po.id));
        await audit(
          tx,
          ctx,
          row,
          actor,
          newState === "completed"
            ? "purchase_order.completed"
            : "purchase_order.reopened",
          row.reason,
        );
      }
    }
  }
  await tx.insert(statusEvents).values({
    customerId: po.customerId,
    purchaseOrderId: po.id,
    statusValueId: current.id,
    stageKey: task.stageKey,
    fieldKey: field.key,
    eventType:
      row.change.kind === "note" ? "correction_note" : "progress_corrected",
    oldValue: plan.before,
    newValue: plan.after,
    quantityDelta: plan.delta,
    cumulativeQuantity: next.numericValue,
    releasedQuantity:
      plan.stages.find((p) => p.stage.id === task.id)?.releasedQuantity ??
      task.releasedQuantity,
    actorId: actor.id,
    sourceClient: actor.sourceClient,
    note:
      row.change.kind === "note"
        ? row.reason
        : `${display(plan.before)} → ${display(plan.after)} · ${row.reason}`,
  });
}

function sameChange(
  a: SubmitProgressCorrection["change"],
  b: SubmitProgressCorrection["change"],
) {
  return (
    Object.entries(a).every(([k, v]) => Reflect.get(b, k) === v) &&
    Object.keys(a).length === Object.keys(b).length
  );
}

export class ProgressCorrectionRepository {
  constructor(private readonly db: Database) {}

  entries(taskId: string) {
    return quantityEntries(this.db, taskId);
  }

  async list(poId: string, taskId?: string): Promise<ProgressCorrectionView[]> {
    const rows = await this.db
      .select({
        row: corrections,
        requester: users.displayName,
        reviewer: reviewer.displayName,
      })
      .from(corrections)
      .innerJoin(users, eq(users.id, corrections.requestedBy))
      .leftJoin(reviewer, eq(reviewer.id, corrections.reviewedBy))
      .where(
        and(
          eq(corrections.purchaseOrderId, poId),
          taskId ? eq(corrections.taskId, taskId) : undefined,
        ),
      )
      .orderBy(desc(corrections.createdAt), desc(corrections.id));
    return rows.map(({ row: r, requester, reviewer }) => ({
      id: r.id,
      taskId: r.taskId,
      fieldKey: r.fieldKey,
      stageLabel: r.stageLabel,
      fieldLabel: r.fieldLabel,
      roleKey: r.roleKey,
      status: r.status,
      kind: r.change.kind,
      beforeValue: r.beforeValue,
      afterValue: r.afterValue,
      reason: r.reason,
      reviewReason: r.reviewReason,
      decisionNote: r.decisionNote,
      requester,
      reviewer,
      reviewedAt: r.reviewedAt?.toISOString() ?? null,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  submit(
    taskId: string,
    fieldKey: string,
    input: SubmitProgressCorrection,
    actor: Actor,
  ) {
    return this.db.transaction(async (tx) => {
      const ctx = await lockContext(tx, taskId, fieldKey);
      if (
        !actor.canWrite ||
        !canHandleTaskRole(actor.roleKeys, ctx.task.roleKey)
      )
        throw new ProgressPermissionError();
      const [old] = await tx
        .select()
        .from(corrections)
        .where(
          and(
            eq(corrections.requestedBy, actor.id),
            eq(corrections.clientKey, input.key),
          ),
        );
      if (old) {
        if (
          old.taskId !== taskId ||
          old.fieldKey !== fieldKey ||
          old.reason !== input.reason ||
          old.expectedVersion !== input.expectedVersion ||
          !sameChange(old.change, input.change)
        )
          throw new ProgressVersionConflictError();
        return {
          id: old.id,
          status: old.status,
          reviewReason: old.reviewReason,
        };
      }
      if (
        !canRequestProgressCorrection(
          true,
          ctx.po.state,
          ctx.task.stageKey,
          ctx.task.state,
        )
      )
        throw new CorrectionValidationError(
          "该节点尚未开放更正，建档资料请通过 PO 修改。",
        );
      const plan = await prepare(tx, ctx, input);
      const reviewReason =
        plan.conflicts.join(" ") ||
        plan.review ||
        (ctx.po.state === "completed" && input.change.kind !== "note"
          ? "整张订单已完成，须由系统管理员确认。"
          : null);
      if (reviewReason) {
        const [pending] = await tx
          .select({
            id: corrections.id,
            status: corrections.status,
            reviewReason: corrections.reviewReason,
          })
          .from(corrections)
          .where(
            and(
              eq(corrections.taskId, taskId),
              eq(corrections.fieldKey, fieldKey),
              eq(corrections.requestedBy, actor.id),
              eq(corrections.expectedVersion, input.expectedVersion),
              eq(corrections.reason, input.reason),
              eq(corrections.status, "pending"),
              sql`${corrections.change} = ${JSON.stringify(input.change)}::jsonb`,
            ),
          )
          .limit(1);
        if (pending) return pending;
      }
      const [row] = await tx
        .insert(corrections)
        .values({
          purchaseOrderId: ctx.po.id,
          taskId,
          fieldKey,
          stageLabel:
            ctx.definition.stages.find((s) => s.key === ctx.task.stageKey)
              ?.label ?? ctx.task.stageKey,
          fieldLabel: ctx.field.label,
          roleKey: ctx.task.roleKey,
          expectedVersion: input.expectedVersion,
          clientKey: input.key,
          requestedBy: actor.id,
          change: input.change,
          sourceEventId:
            input.change.kind === "quantity" ? input.change.eventId : null,
          quantityDelta: plan.delta,
          beforeValue: plan.before,
          afterValue: plan.after,
          status: reviewReason ? "pending" : "applied",
          reason: input.reason,
          reviewReason,
        })
        .returning();
      if (!row) throw new Error("Correction was not recorded");
      if (row.status === "pending")
        await audit(
          tx,
          ctx,
          row,
          actor,
          "progress_correction.requested",
          row.reason + " · " + reviewReason,
        );
      else await applyCorrection(tx, ctx, row, plan, actor);
      return { id: row.id, status: row.status, reviewReason };
    });
  }

  review(id: string, input: ReviewProgressCorrection, actor: Actor) {
    if (!actor.isAdmin || !actor.canWrite) throw new ProgressPermissionError();
    return this.db.transaction(async (tx) => {
      const [ref] = await tx
        .select({ taskId: corrections.taskId, fieldKey: corrections.fieldKey })
        .from(corrections)
        .where(eq(corrections.id, id));
      if (!ref) throw new ProgressTaskNotFoundError();
      const ctx = await lockContext(tx, ref.taskId, ref.fieldKey);
      const [row] = await tx
        .select()
        .from(corrections)
        .where(eq(corrections.id, id))
        .for("update");
      if (!row) throw new ProgressTaskNotFoundError();
      const status = input.decision === "approve" ? "applied" : "rejected";
      if (row.status === status) return { id, status };
      if (row.status !== "pending")
        throw new CorrectionReviewConflict("该申请已处理，请刷新记录。");
      if (input.decision === "approve") {
        if (
          !canRequestProgressCorrection(
            true,
            ctx.po.state,
            ctx.task.stageKey,
            ctx.task.state,
          )
        )
          throw new CorrectionReviewConflict(
            "订单或节点状态已变化，请退回并重新填报。",
          );
        const plan = await prepare(tx, ctx, {
          key: row.clientKey,
          change: row.change,
          expectedVersion: row.expectedVersion,
          reason: row.reason,
        });
        if (plan.conflicts.length)
          throw new CorrectionReviewConflict(
            plan.conflicts.join(" ") + " 请相关岗位核实报数，再处理该申请。",
          );
        await applyCorrection(tx, ctx, row, plan, actor);
      }
      await tx
        .update(corrections)
        .set({
          status,
          reviewedBy: actor.id,
          reviewedAt: new Date(),
          decisionNote: input.note,
        })
        .where(eq(corrections.id, id));
      await audit(
        tx,
        ctx,
        row,
        actor,
        input.decision === "approve"
          ? "progress_correction.approved"
          : "progress_correction.rejected",
        input.note,
      );
      return { id, status };
    });
  }
}
