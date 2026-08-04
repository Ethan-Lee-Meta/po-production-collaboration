import { SPECIAL_PROCESS_DECISION_RESPONSIBILITY_KEY } from "@po-flow/contracts";
import type {
  SpecialProcessDecisionRequest,
  V3FieldDefinition,
  WorkflowFieldUpdateRequest,
} from "@po-flow/contracts";
import { and, asc, eq, inArray } from "drizzle-orm";

import type { Database } from "../client.js";
import { auditEvents } from "../schema/audit.js";
import { purchaseOrders } from "../schema/purchase-orders.js";
import {
  purchaseOrderStageTasks,
  purchaseOrderWorkflowSnapshots,
  specialProcessDecisions,
  statusEvents,
  statusValues,
  workflowResponsibilityAssignments,
} from "../schema/workflow.js";
import type {
  WorkflowActor,
  WorkflowSnapshotDefinition,
} from "./workflow-repository.js";

export class ProgressTaskNotFoundError extends Error {}
export class ProgressTaskLockedError extends Error {}
export class ProgressPermissionError extends Error {}
export class ProgressFieldNotFoundError extends Error {}
export class ProgressVersionConflictError extends Error {}
export class ProgressInvalidUpdateError extends Error {}
export class ProgressOverproductionConfirmationError extends Error {}
export class SpecialProcessDecisionLockedError extends Error {}

type StageTask = typeof purchaseOrderStageTasks.$inferSelect;
type StatusValue = typeof statusValues.$inferSelect;

interface ProgressActor extends WorkflowActor {
  isAdmin: boolean;
}

function activeFields(
  definition: WorkflowSnapshotDefinition,
  task: StageTask,
): V3FieldDefinition[] {
  return definition.fields.filter(
    (field) =>
      field.stageKey === task.stageKey &&
      (field.variant === "all" || field.variant === task.assignmentVariant),
  );
}

function completed(status: StatusValue | undefined): boolean {
  return status?.state === "complete" || status?.state === "skipped";
}

function calculateTaskProgress(
  fields: V3FieldDefinition[],
  valueByField: Map<string, StatusValue>,
  incomingQuantity: number,
  orderedQuantity: number,
) {
  const requiredFields = fields.filter((field) => field.required);
  const releaseFields = fields.filter(
    (field) => field.required && field.controlsRelease,
  );
  const prerequisitesComplete = requiredFields
    .filter((field) => !field.controlsRelease)
    .every((field) => completed(valueByField.get(field.key)));
  const allComplete = requiredFields.every((field) =>
    completed(valueByField.get(field.key)),
  );
  let localQuantity = 0;
  if (prerequisitesComplete && releaseFields.length > 0) {
    localQuantity = Math.min(
      ...releaseFields.map((field) => {
        const status = valueByField.get(field.key);
        return status?.manuallyCompleted
          ? orderedQuantity
          : (status?.numericValue ?? 0);
      }),
    );
  } else if (prerequisitesComplete && allComplete) {
    localQuantity = orderedQuantity;
  }
  const releasedQuantity = Math.min(incomingQuantity, localQuantity);
  return {
    releasedQuantity,
    state: allComplete
      ? ("complete" as const)
      : releasedQuantity > 0
        ? ("partial" as const)
        : ("ready" as const),
  };
}

function isConditionalStage(stageKey: string): boolean {
  return stageKey === "special_front" || stageKey === "special_back";
}

function conditionalRequired(
  stageKey: string,
  decision: typeof specialProcessDecisions.$inferSelect | undefined,
): boolean | undefined {
  if (!isConditionalStage(stageKey)) {
    return true;
  }
  if (!decision) {
    return undefined;
  }
  return stageKey === "special_front"
    ? decision.frontRequired
    : decision.backRequired;
}

export class ProgressRepository {
  constructor(private readonly database: Database) {}

  async canDecideSpecialProcess(userId: string): Promise<boolean> {
    const [assignment] = await this.database
      .select({ id: workflowResponsibilityAssignments.id })
      .from(workflowResponsibilityAssignments)
      .where(
        and(
          eq(
            workflowResponsibilityAssignments.responsibilityKey,
            SPECIAL_PROCESS_DECISION_RESPONSIBILITY_KEY,
          ),
          eq(workflowResponsibilityAssignments.variant, "default"),
          eq(workflowResponsibilityAssignments.userId, userId),
        ),
      )
      .limit(1);
    return Boolean(assignment);
  }

  async updateField(
    taskId: string,
    fieldKey: string,
    input: WorkflowFieldUpdateRequest,
    actor: ProgressActor,
  ) {
    return this.database.transaction(async (transaction) => {
      const [taskReference] = await transaction
        .select({ purchaseOrderId: purchaseOrderStageTasks.purchaseOrderId })
        .from(purchaseOrderStageTasks)
        .where(eq(purchaseOrderStageTasks.id, taskId))
        .limit(1);
      if (!taskReference) {
        throw new ProgressTaskNotFoundError();
      }
      const [purchaseOrder] = await transaction
        .select()
        .from(purchaseOrders)
        .where(eq(purchaseOrders.id, taskReference.purchaseOrderId))
        .for("update")
        .limit(1);
      if (!purchaseOrder) {
        throw new ProgressTaskNotFoundError();
      }
      const tasks = await transaction
        .select()
        .from(purchaseOrderStageTasks)
        .where(eq(purchaseOrderStageTasks.purchaseOrderId, purchaseOrder.id))
        .orderBy(asc(purchaseOrderStageTasks.sequence))
        .for("update");
      const task = tasks.find((candidate) => candidate.id === taskId);
      if (!task) {
        throw new ProgressTaskNotFoundError();
      }
      if (
        !actor.isAdmin &&
        (!task.assigneeUserId || task.assigneeUserId !== actor.id)
      ) {
        throw new ProgressPermissionError();
      }
      if (
        purchaseOrder.state !== "active" ||
        (task.state !== "ready" && task.state !== "partial")
      ) {
        throw new ProgressTaskLockedError();
      }

      const [snapshot] = await transaction
        .select({ definition: purchaseOrderWorkflowSnapshots.definition })
        .from(purchaseOrderWorkflowSnapshots)
        .where(eq(purchaseOrderWorkflowSnapshots.id, task.workflowSnapshotId))
        .limit(1);
      if (!snapshot) {
        throw new Error("Progress task has no workflow snapshot");
      }
      const definition = snapshot.definition as WorkflowSnapshotDefinition;
      const field = activeFields(definition, task).find(
        (candidate) => candidate.key === fieldKey,
      );
      if (!field) {
        throw new ProgressFieldNotFoundError();
      }

      const values = await transaction
        .select()
        .from(statusValues)
        .where(eq(statusValues.workflowSnapshotId, task.workflowSnapshotId))
        .for("update");
      const valueByField = new Map(
        values.map((value) => [value.fieldKey, value]),
      );
      const current = valueByField.get(fieldKey);
      if (!current) {
        throw new ProgressFieldNotFoundError();
      }
      if (current.version !== input.expectedVersion) {
        throw new ProgressVersionConflictError();
      }
      if (current.state === "locked" || current.state === "skipped") {
        throw new ProgressTaskLockedError();
      }

      const oldValue = current.value;
      const oldNumericValue = current.numericValue;
      let nextValue: unknown = current.value;
      let nextNumericValue = current.numericValue;
      let nextState = current.state;
      let manuallyCompleted = current.manuallyCompleted;
      let eventType: string;
      let note = input.note;

      if (input.kind === "quantity") {
        if (field.type !== "number") {
          throw new ProgressInvalidUpdateError();
        }
        nextNumericValue = (current.numericValue ?? 0) + input.addition;
        if (
          nextNumericValue > purchaseOrder.orderedQuantity &&
          !input.overproductionConfirmed
        ) {
          throw new ProgressOverproductionConfirmationError();
        }
        nextValue = nextNumericValue;
        nextState =
          nextNumericValue >= purchaseOrder.orderedQuantity
            ? "complete"
            : "partial";
        manuallyCompleted = false;
        eventType = "quantity_added";
      } else if (input.kind === "complete") {
        if (field.type !== "number") {
          throw new ProgressInvalidUpdateError();
        }
        nextState = "complete";
        manuallyCompleted = true;
        eventType = "manually_completed";
        note = input.reason;
      } else {
        if (
          field.type === "number" ||
          (field.type === "boolean" && typeof input.value !== "boolean") ||
          (field.type !== "boolean" && typeof input.value !== "string")
        ) {
          throw new ProgressInvalidUpdateError();
        }
        nextValue = input.value;
        nextState = input.value === false ? "ready" : "complete";
        eventType = "value_updated";
      }

      const now = new Date();
      const [updatedValue] = await transaction
        .update(statusValues)
        .set({
          value: nextValue,
          numericValue: nextNumericValue,
          state: nextState,
          manuallyCompleted,
          version: current.version + 1,
          completedAt: nextState === "complete" ? now : null,
          updatedBy: actor.id,
          updatedAt: now,
        })
        .where(eq(statusValues.id, current.id))
        .returning();
      if (!updatedValue) {
        throw new Error("Progress update did not return a value");
      }
      valueByField.set(fieldKey, updatedValue);

      const previousTask = tasks.find(
        (candidate) => candidate.sequence === task.sequence - 1,
      );
      const incomingQuantity =
        previousTask?.releasedQuantity ?? purchaseOrder.orderedQuantity;
      const progress = calculateTaskProgress(
        activeFields(definition, task),
        valueByField,
        incomingQuantity,
        purchaseOrder.orderedQuantity,
      );
      const [updatedTask] = await transaction
        .update(purchaseOrderStageTasks)
        .set({
          ...progress,
          version: task.version + 1,
          completedAt: progress.state === "complete" ? now : null,
          updatedAt: now,
        })
        .where(eq(purchaseOrderStageTasks.id, task.id))
        .returning();
      if (!updatedTask) {
        throw new Error("Progress update did not return a task");
      }
      const taskIndex = tasks.findIndex(
        (candidate) => candidate.id === task.id,
      );
      tasks[taskIndex] = updatedTask;

      const [event] = await transaction
        .insert(statusEvents)
        .values({
          customerId: purchaseOrder.customerId,
          purchaseOrderId: purchaseOrder.id,
          statusValueId: updatedValue.id,
          stageKey: task.stageKey,
          fieldKey,
          eventType,
          oldValue,
          newValue: nextValue,
          quantityDelta: input.kind === "quantity" ? input.addition : undefined,
          cumulativeQuantity: nextNumericValue,
          releasedQuantity: progress.releasedQuantity,
          actorId: actor.id,
          sourceClient: actor.sourceClient,
          note,
        })
        .returning({ id: statusEvents.id });
      if (!event) {
        throw new Error("Progress update did not create an event");
      }

      await this.propagate(
        transaction,
        purchaseOrder,
        definition,
        tasks,
        valueByField,
        updatedTask.sequence,
        now,
      );

      const finalTask = tasks[tasks.length - 1];
      if (
        finalTask?.state === "complete" &&
        finalTask.releasedQuantity >= purchaseOrder.orderedQuantity
      ) {
        await transaction
          .update(purchaseOrders)
          .set({
            state: "completed",
            rowVersion: purchaseOrder.rowVersion + 1,
            updatedAt: now,
          })
          .where(eq(purchaseOrders.id, purchaseOrder.id));
        await transaction.insert(auditEvents).values({
          customerId: purchaseOrder.customerId,
          purchaseOrderId: purchaseOrder.id,
          actorId: actor.id,
          action: "purchase_order.completed",
          entityType: "purchase_order",
          entityId: purchaseOrder.id,
          newValue: {
            releasedQuantity: finalTask.releasedQuantity,
            orderedQuantity: purchaseOrder.orderedQuantity,
          },
          requestId: actor.requestId,
          sourceClient: actor.sourceClient,
        });
      }
      return {
        eventId: event.id,
        taskId: updatedTask.id,
        taskState: updatedTask.state,
        taskVersion: updatedTask.version,
        releasedQuantity: updatedTask.releasedQuantity,
        field: updatedValue,
        oldNumericValue,
      };
    });
  }

  async decideSpecialProcess(
    purchaseOrderId: string,
    input: SpecialProcessDecisionRequest,
    actor: ProgressActor,
  ) {
    return this.database.transaction(async (transaction) => {
      const [purchaseOrder] = await transaction
        .select()
        .from(purchaseOrders)
        .where(eq(purchaseOrders.id, purchaseOrderId))
        .for("update")
        .limit(1);
      if (!purchaseOrder) {
        throw new ProgressTaskNotFoundError();
      }
      const tasks = await transaction
        .select()
        .from(purchaseOrderStageTasks)
        .where(eq(purchaseOrderStageTasks.purchaseOrderId, purchaseOrderId))
        .orderBy(asc(purchaseOrderStageTasks.sequence))
        .for("update");
      if (!actor.isAdmin) {
        const [assignment] = await transaction
          .select({ id: workflowResponsibilityAssignments.id })
          .from(workflowResponsibilityAssignments)
          .where(
            and(
              eq(
                workflowResponsibilityAssignments.responsibilityKey,
                SPECIAL_PROCESS_DECISION_RESPONSIBILITY_KEY,
              ),
              eq(workflowResponsibilityAssignments.variant, "default"),
              eq(workflowResponsibilityAssignments.userId, actor.id),
            ),
          )
          .limit(1);
        if (!assignment) throw new ProgressPermissionError();
      }
      const snapshotId = tasks[0]?.workflowSnapshotId;
      if (!snapshotId) {
        throw new ProgressTaskNotFoundError();
      }
      const [snapshot] = await transaction
        .select({ definition: purchaseOrderWorkflowSnapshots.definition })
        .from(purchaseOrderWorkflowSnapshots)
        .where(eq(purchaseOrderWorkflowSnapshots.id, snapshotId))
        .limit(1);
      if (!snapshot) {
        throw new Error("Special-process decision has no workflow snapshot");
      }
      const [currentDecision] = await transaction
        .select()
        .from(specialProcessDecisions)
        .where(eq(specialProcessDecisions.workflowSnapshotId, snapshotId))
        .for("update")
        .limit(1);
      if ((currentDecision?.version ?? 0) !== input.expectedVersion) {
        throw new ProgressVersionConflictError();
      }
      const branchReached = tasks.some(
        (task) => task.sequence >= 8 && task.state !== "locked",
      );
      if (currentDecision && branchReached) {
        throw new SpecialProcessDecisionLockedError();
      }

      const now = new Date();
      const [decision] = currentDecision
        ? await transaction
            .update(specialProcessDecisions)
            .set({
              required: input.frontRequired || input.backRequired,
              frontRequired: input.frontRequired,
              backRequired: input.backRequired,
              reason: input.reason,
              version: currentDecision.version + 1,
              decidedBy: actor.id,
              decidedAt: now,
              updatedAt: now,
            })
            .where(eq(specialProcessDecisions.id, currentDecision.id))
            .returning()
        : await transaction
            .insert(specialProcessDecisions)
            .values({
              purchaseOrderId,
              workflowSnapshotId: snapshotId,
              required: input.frontRequired || input.backRequired,
              frontRequired: input.frontRequired,
              backRequired: input.backRequired,
              reason: input.reason,
              decidedBy: actor.id,
            })
            .returning();
      if (!decision) {
        throw new Error("Special-process decision was not persisted");
      }

      const values = await transaction
        .select()
        .from(statusValues)
        .where(eq(statusValues.workflowSnapshotId, snapshotId))
        .for("update");
      const valueByField = new Map(
        values.map((value) => [value.fieldKey, value]),
      );
      await this.propagate(
        transaction,
        purchaseOrder,
        snapshot.definition as WorkflowSnapshotDefinition,
        tasks,
        valueByField,
        7,
        now,
        decision,
      );
      await transaction.insert(auditEvents).values({
        customerId: purchaseOrder.customerId,
        purchaseOrderId,
        actorId: actor.id,
        action: "workflow.special_process_decided",
        entityType: "special_process_decision",
        entityId: decision.id,
        oldValue: currentDecision
          ? {
              frontRequired: currentDecision.frontRequired,
              backRequired: currentDecision.backRequired,
              version: currentDecision.version,
            }
          : null,
        newValue: {
          frontRequired: decision.frontRequired,
          backRequired: decision.backRequired,
          version: decision.version,
        },
        reason: input.reason,
        requestId: actor.requestId,
        sourceClient: actor.sourceClient,
      });
      return decision;
    });
  }

  private async propagate(
    transaction: Parameters<Parameters<Database["transaction"]>[0]>[0],
    purchaseOrder: typeof purchaseOrders.$inferSelect,
    definition: WorkflowSnapshotDefinition,
    tasks: StageTask[],
    valueByField: Map<string, StatusValue>,
    fromSequence: number,
    now: Date,
    suppliedDecision?: typeof specialProcessDecisions.$inferSelect,
  ) {
    let source = tasks.find((task) => task.sequence === fromSequence);
    if (!source || source.releasedQuantity <= 0) {
      return;
    }
    const [storedDecision] = suppliedDecision
      ? [suppliedDecision]
      : await transaction
          .select()
          .from(specialProcessDecisions)
          .where(
            eq(
              specialProcessDecisions.workflowSnapshotId,
              source.workflowSnapshotId,
            ),
          )
          .limit(1);
    const decision = suppliedDecision ?? storedDecision;

    while (source.sequence < tasks.length && source.releasedQuantity > 0) {
      const nextSequence = source.sequence + 1;
      const nextIndex = tasks.findIndex(
        (task) => task.sequence === nextSequence,
      );
      const next = tasks[nextIndex];
      if (!next) {
        return;
      }
      const required = conditionalRequired(next.stageKey, decision);
      if (required === undefined) {
        return;
      }
      if (!required) {
        const skipped = await this.skipTask(
          transaction,
          next,
          source.releasedQuantity,
          now,
        );
        tasks[nextIndex] = skipped;
        for (const field of definition.fields.filter(
          (candidate) => candidate.stageKey === next.stageKey,
        )) {
          const status = valueByField.get(field.key);
          if (status) {
            status.state = "skipped";
          }
        }
        source = skipped;
        continue;
      }

      if (next.state === "locked") {
        const [unlocked] = await transaction
          .update(purchaseOrderStageTasks)
          .set({
            state: "ready",
            version: next.version + 1,
            readyAt: next.readyAt ?? now,
            updatedAt: now,
          })
          .where(eq(purchaseOrderStageTasks.id, next.id))
          .returning();
        if (!unlocked) {
          throw new Error("Failed to unlock downstream task");
        }
        tasks[nextIndex] = unlocked;
        const fieldKeys = activeFields(definition, unlocked).map(
          (field) => field.key,
        );
        if (fieldKeys.length > 0) {
          const unlockedValues = await transaction
            .update(statusValues)
            .set({ state: "ready", updatedAt: now })
            .where(
              and(
                eq(statusValues.workflowSnapshotId, next.workflowSnapshotId),
                inArray(statusValues.fieldKey, fieldKeys),
                eq(statusValues.state, "locked"),
              ),
            )
            .returning();
          for (const value of unlockedValues) {
            valueByField.set(value.fieldKey, value);
          }
        }
        return;
      }

      if (next.state === "skipped") {
        const skipped = await this.skipTask(
          transaction,
          next,
          source.releasedQuantity,
          now,
        );
        tasks[nextIndex] = skipped;
        source = skipped;
        continue;
      }

      const progress = calculateTaskProgress(
        activeFields(definition, next),
        valueByField,
        source.releasedQuantity,
        purchaseOrder.orderedQuantity,
      );
      if (
        progress.releasedQuantity === next.releasedQuantity &&
        progress.state === next.state
      ) {
        return;
      }
      const [recalculated] = await transaction
        .update(purchaseOrderStageTasks)
        .set({
          ...progress,
          version: next.version + 1,
          completedAt: progress.state === "complete" ? now : null,
          updatedAt: now,
        })
        .where(eq(purchaseOrderStageTasks.id, next.id))
        .returning();
      if (!recalculated) {
        throw new Error("Failed to propagate downstream quantity");
      }
      tasks[nextIndex] = recalculated;
      source = recalculated;
    }
  }

  private async skipTask(
    transaction: Parameters<Parameters<Database["transaction"]>[0]>[0],
    task: StageTask,
    releasedQuantity: number,
    now: Date,
  ) {
    const [skipped] = await transaction
      .update(purchaseOrderStageTasks)
      .set({
        state: "skipped",
        releasedQuantity,
        version: task.version + 1,
        skipReason: "special_process_not_required",
        completedAt: now,
        updatedAt: now,
      })
      .where(eq(purchaseOrderStageTasks.id, task.id))
      .returning();
    if (!skipped) {
      throw new Error("Failed to skip conditional task");
    }
    await transaction
      .update(statusValues)
      .set({ state: "skipped", completedAt: now, updatedAt: now })
      .where(
        and(
          eq(statusValues.workflowSnapshotId, task.workflowSnapshotId),
          eq(statusValues.stageKey, task.stageKey),
        ),
      );
    return skipped;
  }
}
