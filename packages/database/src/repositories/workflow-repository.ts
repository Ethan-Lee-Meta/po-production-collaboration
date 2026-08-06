import {
  type ProgressNodeState,
  type PurchaseOrderState,
  type ResponsibilityVariant,
  SPECIAL_PROCESS_DECISION_RESPONSIBILITY_KEY,
  V3_FIELDS,
  V3_RESPONSIBILITIES,
  V3_SOURCE,
  V3_STAGES,
  type V3FieldDefinition,
  type V3StageDefinition,
  type WorkflowTaskBucket,
} from "@po-flow/contracts";
import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  ilike,
  inArray,
  isNull,
  lte,
  or,
  sql,
  type SQL,
} from "drizzle-orm";

import type { Database } from "../client.js";
import { auditEvents } from "../schema/audit.js";
import { customers } from "../schema/customers.js";
import { users } from "../schema/identity.js";
import { purchaseOrders } from "../schema/purchase-orders.js";
import {
  purchaseOrderStageTasks,
  purchaseOrderWorkflowSnapshots,
  specialProcessDecisions,
  statusValues,
  workflowResponsibilityAssignments,
  workflowTemplates,
  workflowTemplateVersions,
} from "../schema/workflow.js";
import { V3_TEMPLATE_CODE } from "../seeds/workflow-v3.js";

export class WorkflowPurchaseOrderNotFoundError extends Error {}
export class WorkflowAlreadyActivatedError extends Error {}
export class WorkflowPurchaseOrderStateError extends Error {}
export class WorkflowActivationConflictError extends Error {}
export class WorkflowTemplateUnavailableError extends Error {}

export interface WorkflowActor {
  id: string;
  requestId: string;
  sourceClient: string;
}

export interface WorkflowSnapshotDefinition extends Record<string, unknown> {
  source: typeof V3_SOURCE;
  templateCode: string;
  templateVersion: number;
  batchVariant: Exclude<ResponsibilityVariant, "default">;
  stages: V3StageDefinition[];
  fields: V3FieldDefinition[];
}

export interface WorkflowTaskFilters {
  bucket: WorkflowTaskBucket;
  customerId?: string | undefined;
  purchaseOrderState?: PurchaseOrderState | undefined;
  stageKey?: string | undefined;
  assigneeUserId?: string | undefined;
  exFactoryDateFrom?: string | undefined;
  exFactoryDateTo?: string | undefined;
  keyword?: string | undefined;
  limit: number;
}

export interface WorkflowTaskPurchaseOrderCursor {
  exFactoryDate: string | null;
  purchaseOrderId: string;
}

export interface WorkflowTaskCursor {
  exFactoryDate: string | null;
  sequence: number;
  taskId: string;
}

const readyStates: ProgressNodeState[] = ["ready", "partial"];
const completedStates: ProgressNodeState[] = ["complete", "closed", "skipped"];

function batchVariant(batchNumber: string): "odd" | "even" {
  const number = Number.parseInt(batchNumber.slice(1), 10);
  return number % 2 === 0 ? "even" : "odd";
}

function responsibilityForStage(
  stage: (typeof V3_STAGES)[number],
  variant: "odd" | "even",
) {
  if (stage.assignmentStrategy !== "batch_parity") {
    return {
      key: stage.responsibilityKeys[0] ?? null,
      variant: "default" as const,
    };
  }
  const responsibility = V3_RESPONSIBILITIES.find(
    (candidate) =>
      candidate.variant === variant &&
      stage.responsibilityKeys.includes(candidate.key),
  );
  return { key: responsibility?.key ?? null, variant };
}

function initialFieldValue(
  fieldKey: string,
  purchaseOrder: typeof purchaseOrders.$inferSelect,
): unknown {
  switch (fieldKey) {
    case "image":
      return purchaseOrder.extraData.image ?? null;
    case "factory_number":
      return purchaseOrder.batchNumber;
    case "po_number":
      return purchaseOrder.poNumber;
    case "item_number":
      return purchaseOrder.customerStyle;
    case "order_quantity":
      return purchaseOrder.orderedQuantity;
    case "color":
      return purchaseOrder.colorZh;
    case "freight_method":
      return (
        purchaseOrder.freightMethodZh ??
        purchaseOrder.freightMethodOriginal ??
        null
      );
    case "ex_factory_date":
      return purchaseOrder.exFactoryDate;
    case "order_received_at":
      return purchaseOrder.orderDate;
    default:
      return null;
  }
}

function taskBucketCondition(bucket: WorkflowTaskBucket): SQL | undefined {
  switch (bucket) {
    case "ready":
      return inArray(purchaseOrderStageTasks.state, readyStates);
    case "waiting":
      return eq(purchaseOrderStageTasks.state, "locked");
    case "completed":
      return inArray(purchaseOrderStageTasks.state, completedStates);
    case "all":
      return undefined;
  }
}

const taskSelection = {
  id: purchaseOrderStageTasks.id,
  purchaseOrderId: purchaseOrderStageTasks.purchaseOrderId,
  workflowSnapshotId: purchaseOrderStageTasks.workflowSnapshotId,
  stageKey: purchaseOrderStageTasks.stageKey,
  stageLabel: purchaseOrderStageTasks.stageLabel,
  sequence: purchaseOrderStageTasks.sequence,
  roleKey: purchaseOrderStageTasks.roleKey,
  responsibilityKey: purchaseOrderStageTasks.responsibilityKey,
  assignmentVariant: purchaseOrderStageTasks.assignmentVariant,
  assigneeUserId: purchaseOrderStageTasks.assigneeUserId,
  assigneeName: users.displayName,
  state: purchaseOrderStageTasks.state,
  releasedQuantity: purchaseOrderStageTasks.releasedQuantity,
  version: purchaseOrderStageTasks.version,
  readyAt: purchaseOrderStageTasks.readyAt,
  completedAt: purchaseOrderStageTasks.completedAt,
  updatedAt: purchaseOrderStageTasks.updatedAt,
  customerId: customers.id,
  customerCode: customers.code,
  customerName: customers.name,
  poNumber: purchaseOrders.poNumber,
  batchNumber: purchaseOrders.batchNumber,
  customerStyle: purchaseOrders.customerStyle,
  descriptionZh: purchaseOrders.descriptionZh,
  colorZh: purchaseOrders.colorZh,
  destinationCountry: purchaseOrders.destinationCountry,
  orderedQuantity: purchaseOrders.orderedQuantity,
  exFactoryDate: purchaseOrders.exFactoryDate,
  purchaseOrderState: purchaseOrders.state,
};

export class WorkflowRepository {
  constructor(private readonly database: Database) {}

  async assignResponsibility(input: {
    responsibilityKey: string;
    variant: ResponsibilityVariant;
    roleKey: string;
    userId: string;
    updatedBy: string;
    audit?: WorkflowActor;
    reason?: string;
  }) {
    return this.database.transaction(async (transaction) => {
      const [current] = await transaction
        .select()
        .from(workflowResponsibilityAssignments)
        .where(
          and(
            eq(
              workflowResponsibilityAssignments.responsibilityKey,
              input.responsibilityKey,
            ),
            eq(workflowResponsibilityAssignments.variant, input.variant),
          ),
        )
        .for("update")
        .limit(1);

      const [assignment] = await transaction
        .insert(workflowResponsibilityAssignments)
        .values({
          responsibilityKey: input.responsibilityKey,
          variant: input.variant,
          roleKey: input.roleKey,
          userId: input.userId,
          updatedBy: input.updatedBy,
        })
        .onConflictDoUpdate({
          target: [
            workflowResponsibilityAssignments.responsibilityKey,
            workflowResponsibilityAssignments.variant,
          ],
          set: {
            roleKey: input.roleKey,
            userId: input.userId,
            updatedBy: input.updatedBy,
            updatedAt: new Date(),
          },
        })
        .returning();

      if (assignment && input.audit) {
        await transaction.insert(auditEvents).values({
          action: "workflow.responsibility-assigned",
          actorId: input.audit.id,
          entityId: assignment.id,
          entityType: "workflow_responsibility_assignment",
          newValue: assignment,
          oldValue: current ?? null,
          reason: input.reason ?? "更新流程负责人",
          requestId: input.audit.requestId,
          sourceClient: input.audit.sourceClient,
        });
      }
      return assignment;
    });
  }

  async specialProcessDelegate() {
    const [assignment] = await this.database
      .select({
        userId: workflowResponsibilityAssignments.userId,
        username: users.username,
        displayName: users.displayName,
        updatedAt: workflowResponsibilityAssignments.updatedAt,
      })
      .from(workflowResponsibilityAssignments)
      .innerJoin(users, eq(workflowResponsibilityAssignments.userId, users.id))
      .where(
        and(
          eq(
            workflowResponsibilityAssignments.responsibilityKey,
            SPECIAL_PROCESS_DECISION_RESPONSIBILITY_KEY,
          ),
          eq(workflowResponsibilityAssignments.variant, "default"),
        ),
      )
      .limit(1);
    return assignment ?? null;
  }

  async activatePurchaseOrder(
    purchaseOrderId: string,
    expectedRowVersion: number,
    actor: WorkflowActor,
  ) {
    return this.database.transaction(async (transaction) => {
      const [purchaseOrder] = await transaction
        .select()
        .from(purchaseOrders)
        .where(eq(purchaseOrders.id, purchaseOrderId))
        .for("update")
        .limit(1);
      if (!purchaseOrder) {
        throw new WorkflowPurchaseOrderNotFoundError();
      }
      if (purchaseOrder.rowVersion !== expectedRowVersion) {
        throw new WorkflowActivationConflictError();
      }
      if (
        purchaseOrder.state === "cancelled" ||
        purchaseOrder.state === "completed"
      ) {
        throw new WorkflowPurchaseOrderStateError();
      }

      const [existingSnapshot] = await transaction
        .select({ id: purchaseOrderWorkflowSnapshots.id })
        .from(purchaseOrderWorkflowSnapshots)
        .where(
          eq(purchaseOrderWorkflowSnapshots.purchaseOrderId, purchaseOrderId),
        )
        .limit(1);
      if (existingSnapshot) {
        throw new WorkflowAlreadyActivatedError();
      }

      const [workflowVersion] = await transaction
        .select({
          id: workflowTemplateVersions.id,
          version: workflowTemplateVersions.version,
          settings: workflowTemplateVersions.settings,
        })
        .from(workflowTemplateVersions)
        .innerJoin(
          workflowTemplates,
          eq(workflowTemplateVersions.templateId, workflowTemplates.id),
        )
        .where(
          and(
            eq(workflowTemplates.code, V3_TEMPLATE_CODE),
            eq(workflowTemplateVersions.state, "published"),
          ),
        )
        .orderBy(desc(workflowTemplateVersions.version))
        .limit(1);
      if (
        !workflowVersion ||
        workflowVersion.settings.sourceHash !== V3_SOURCE.sha256
      ) {
        throw new WorkflowTemplateUnavailableError();
      }

      const variant = batchVariant(purchaseOrder.batchNumber);
      const definition: WorkflowSnapshotDefinition = {
        source: V3_SOURCE,
        templateCode: V3_TEMPLATE_CODE,
        templateVersion: workflowVersion.version,
        batchVariant: variant,
        stages: V3_STAGES.map((stage) => ({
          ...stage,
          responsibilityKeys: [...stage.responsibilityKeys],
        })),
        fields: V3_FIELDS.map((field) => ({ ...field })),
      };
      const [snapshot] = await transaction
        .insert(purchaseOrderWorkflowSnapshots)
        .values({
          purchaseOrderId,
          workflowVersionId: workflowVersion.id,
          definition,
          activatedBy: actor.id,
        })
        .returning({
          id: purchaseOrderWorkflowSnapshots.id,
          activatedAt: purchaseOrderWorkflowSnapshots.activatedAt,
        });
      if (!snapshot) {
        throw new Error("Workflow snapshot insert did not return a record");
      }

      const assignments = await transaction
        .select()
        .from(workflowResponsibilityAssignments);
      const assignmentByKey = new Map(
        assignments.map((assignment) => [
          `${assignment.responsibilityKey}:${assignment.variant}`,
          assignment,
        ]),
      );
      const now = new Date();
      const taskRows = V3_STAGES.map((stage) => {
        const responsibility = responsibilityForStage(stage, variant);
        const assignment = responsibility.key
          ? assignmentByKey.get(
              `${responsibility.key}:${responsibility.variant}`,
            )
          : undefined;
        const isSetup = stage.key === "po_setup";
        const isFirstTask = stage.key === "production_order";
        return {
          purchaseOrderId,
          workflowSnapshotId: snapshot.id,
          stageKey: stage.key,
          stageLabel: stage.label,
          sequence: stage.sequence,
          roleKey: stage.roleKey,
          responsibilityKey: responsibility.key,
          assignmentVariant: responsibility.variant,
          assigneeUserId: isSetup ? actor.id : (assignment?.userId ?? null),
          state: isSetup
            ? ("complete" as const)
            : isFirstTask
              ? ("ready" as const)
              : ("locked" as const),
          releasedQuantity: isSetup ? purchaseOrder.orderedQuantity : 0,
          version: isSetup ? 1 : 0,
          readyAt: isSetup || isFirstTask ? now : null,
          completedAt: isSetup ? now : null,
          updatedAt: now,
        };
      });
      const createdTasks = await transaction
        .insert(purchaseOrderStageTasks)
        .values(taskRows)
        .returning();

      await transaction.insert(statusValues).values(
        V3_FIELDS.map((field) => {
          const isSetup = field.stageKey === "po_setup";
          const isFirstTask = field.stageKey === "production_order";
          const value = initialFieldValue(field.key, purchaseOrder);
          return {
            purchaseOrderId,
            workflowSnapshotId: snapshot.id,
            stageKey: field.stageKey,
            fieldKey: field.key,
            value,
            numericValue:
              field.key === "order_quantity"
                ? purchaseOrder.orderedQuantity
                : null,
            state: isSetup
              ? ("complete" as const)
              : isFirstTask
                ? ("ready" as const)
                : ("locked" as const),
            manuallyCompleted: false,
            version: isSetup ? 1 : 0,
            completedAt: isSetup ? now : null,
            updatedBy: isSetup ? actor.id : null,
            updatedAt: now,
          };
        }),
      );

      const [updatedPurchaseOrder] = await transaction
        .update(purchaseOrders)
        .set({
          state: "active",
          rowVersion: purchaseOrder.rowVersion + 1,
          updatedAt: now,
        })
        .where(eq(purchaseOrders.id, purchaseOrderId))
        .returning({ rowVersion: purchaseOrders.rowVersion });
      if (!updatedPurchaseOrder) {
        throw new Error("Workflow activation did not update the PO");
      }

      await transaction.insert(auditEvents).values({
        customerId: purchaseOrder.customerId,
        purchaseOrderId,
        actorId: actor.id,
        action: "workflow.activated",
        entityType: "purchase_order_workflow_snapshot",
        entityId: snapshot.id,
        newValue: {
          templateCode: V3_TEMPLATE_CODE,
          templateVersion: workflowVersion.version,
          batchVariant: variant,
          taskCount: createdTasks.length,
          fieldCount: V3_FIELDS.length,
        },
        requestId: actor.requestId,
        sourceClient: actor.sourceClient,
      });

      return {
        snapshotId: snapshot.id,
        activatedAt: snapshot.activatedAt,
        rowVersion: updatedPurchaseOrder.rowVersion,
        batchVariant: variant,
        taskCount: createdTasks.length,
        fieldCount: V3_FIELDS.length,
      };
    });
  }

  async listTasksForUser(userId: string, filters: WorkflowTaskFilters) {
    return this.listTasks(
      filters,
      eq(purchaseOrderStageTasks.assigneeUserId, userId),
    );
  }

  async listAllTasks(filters: WorkflowTaskFilters) {
    return this.listTasks(filters);
  }

  async listTaskPageForUser(
    userId: string,
    filters: WorkflowTaskFilters,
    cursor?: WorkflowTaskCursor,
  ) {
    return this.listTaskPage(
      filters,
      cursor,
      eq(purchaseOrderStageTasks.assigneeUserId, userId),
    );
  }

  async listAllTaskPage(
    filters: WorkflowTaskFilters,
    cursor?: WorkflowTaskCursor,
  ) {
    return this.listTaskPage(filters, cursor);
  }

  async listTaskPurchaseOrderPageForUser(
    userId: string,
    filters: WorkflowTaskFilters,
    cursor?: WorkflowTaskPurchaseOrderCursor,
  ) {
    return this.listTaskPurchaseOrderPage(
      filters,
      cursor,
      eq(purchaseOrderStageTasks.assigneeUserId, userId),
    );
  }

  async listAllTaskPurchaseOrderPage(
    filters: WorkflowTaskFilters,
    cursor?: WorkflowTaskPurchaseOrderCursor,
  ) {
    return this.listTaskPurchaseOrderPage(filters, cursor);
  }

  async resolveTaskPurchaseOrderIdsForUser(
    userId: string,
    filters: Omit<WorkflowTaskFilters, "limit">,
  ) {
    return this.collectTaskPurchaseOrderIds(
      filters,
      eq(purchaseOrderStageTasks.assigneeUserId, userId),
    );
  }

  async resolveAllTaskPurchaseOrderIds(
    filters: Omit<WorkflowTaskFilters, "limit">,
  ) {
    return this.collectTaskPurchaseOrderIds(filters);
  }

  async findPurchaseOrderProgress(purchaseOrderId: string) {
    const tasks = await this.database
      .select(taskSelection)
      .from(purchaseOrderStageTasks)
      .innerJoin(
        purchaseOrders,
        eq(purchaseOrderStageTasks.purchaseOrderId, purchaseOrders.id),
      )
      .innerJoin(customers, eq(purchaseOrders.customerId, customers.id))
      .leftJoin(users, eq(purchaseOrderStageTasks.assigneeUserId, users.id))
      .where(eq(purchaseOrderStageTasks.purchaseOrderId, purchaseOrderId))
      .orderBy(asc(purchaseOrderStageTasks.sequence));
    const firstTask = tasks[0];
    if (!firstTask) {
      return null;
    }
    const [snapshot] = await this.database
      .select({ definition: purchaseOrderWorkflowSnapshots.definition })
      .from(purchaseOrderWorkflowSnapshots)
      .where(
        eq(purchaseOrderWorkflowSnapshots.id, firstTask.workflowSnapshotId),
      )
      .limit(1);
    if (!snapshot) {
      throw new Error("Workflow tasks have no snapshot");
    }
    const definition = snapshot.definition as WorkflowSnapshotDefinition;
    const values = await this.database
      .select()
      .from(statusValues)
      .where(eq(statusValues.workflowSnapshotId, firstTask.workflowSnapshotId));
    const valueByField = new Map(
      values.map((value) => [`${value.stageKey}:${value.fieldKey}`, value]),
    );
    const [decision] = await this.database
      .select({
        required: specialProcessDecisions.required,
        frontRequired: specialProcessDecisions.frontRequired,
        backRequired: specialProcessDecisions.backRequired,
        reason: specialProcessDecisions.reason,
        version: specialProcessDecisions.version,
        decidedAt: specialProcessDecisions.decidedAt,
      })
      .from(specialProcessDecisions)
      .where(
        eq(
          specialProcessDecisions.workflowSnapshotId,
          firstTask.workflowSnapshotId,
        ),
      )
      .limit(1);
    return {
      purchaseOrder: {
        id: firstTask.purchaseOrderId,
        customerId: firstTask.customerId,
        customerCode: firstTask.customerCode,
        customerName: firstTask.customerName,
        poNumber: firstTask.poNumber,
        batchNumber: firstTask.batchNumber,
        customerStyle: firstTask.customerStyle,
        descriptionZh: firstTask.descriptionZh,
        colorZh: firstTask.colorZh,
        destinationCountry: firstTask.destinationCountry,
        orderedQuantity: firstTask.orderedQuantity,
        exFactoryDate: firstTask.exFactoryDate,
        state: firstTask.purchaseOrderState,
      },
      specialProcessDecision: decision ?? null,
      tasks: tasks.map((task) => ({
        ...task,
        canEdit: false,
        fields: definition.fields
          .filter((field) => field.stageKey === task.stageKey)
          .map((field) => ({
            ...field,
            applicable:
              field.variant === "all" ||
              field.variant === task.assignmentVariant,
            status: valueByField.get(`${field.stageKey}:${field.key}`) ?? null,
          })),
      })),
    };
  }

  private async listTaskPage(
    filters: WorkflowTaskFilters,
    cursor?: WorkflowTaskCursor,
    scope?: SQL,
  ) {
    const conditions: SQL[] = [];
    if (scope) conditions.push(scope);
    const bucketCondition = taskBucketCondition(filters.bucket);
    if (bucketCondition) conditions.push(bucketCondition);
    if (filters.customerId) {
      conditions.push(eq(purchaseOrders.customerId, filters.customerId));
    }
    if (filters.purchaseOrderState) {
      conditions.push(eq(purchaseOrders.state, filters.purchaseOrderState));
    }
    if (filters.stageKey) {
      conditions.push(eq(purchaseOrderStageTasks.stageKey, filters.stageKey));
    }
    if (filters.assigneeUserId) {
      conditions.push(
        eq(purchaseOrderStageTasks.assigneeUserId, filters.assigneeUserId),
      );
    }
    if (filters.exFactoryDateFrom) {
      conditions.push(
        gte(purchaseOrders.exFactoryDate, filters.exFactoryDateFrom),
      );
    }
    if (filters.exFactoryDateTo) {
      conditions.push(
        lte(purchaseOrders.exFactoryDate, filters.exFactoryDateTo),
      );
    }
    if (filters.keyword) {
      const pattern = `%${filters.keyword}%`;
      const keywordCondition = or(
        ilike(purchaseOrders.poNumber, pattern),
        ilike(purchaseOrders.batchNumber, pattern),
        ilike(purchaseOrders.customerStyle, pattern),
        ilike(customers.name, pattern),
      );
      if (keywordCondition) conditions.push(keywordCondition);
    }

    const pageConditions = [...conditions];
    if (cursor) {
      const cursorCondition = cursor.exFactoryDate
        ? or(
            gt(purchaseOrders.exFactoryDate, cursor.exFactoryDate),
            and(
              eq(purchaseOrders.exFactoryDate, cursor.exFactoryDate),
              gt(purchaseOrderStageTasks.sequence, cursor.sequence),
            ),
            and(
              eq(purchaseOrders.exFactoryDate, cursor.exFactoryDate),
              eq(purchaseOrderStageTasks.sequence, cursor.sequence),
              gt(purchaseOrderStageTasks.id, cursor.taskId),
            ),
            isNull(purchaseOrders.exFactoryDate),
          )
        : and(
            isNull(purchaseOrders.exFactoryDate),
            or(
              gt(purchaseOrderStageTasks.sequence, cursor.sequence),
              and(
                eq(purchaseOrderStageTasks.sequence, cursor.sequence),
                gt(purchaseOrderStageTasks.id, cursor.taskId),
              ),
            ),
          );
      if (cursorCondition) pageConditions.push(cursorCondition);
    }

    const [rows, countRows] = await Promise.all([
      this.database
        .select(taskSelection)
        .from(purchaseOrderStageTasks)
        .innerJoin(
          purchaseOrders,
          eq(purchaseOrderStageTasks.purchaseOrderId, purchaseOrders.id),
        )
        .innerJoin(customers, eq(purchaseOrders.customerId, customers.id))
        .leftJoin(users, eq(purchaseOrderStageTasks.assigneeUserId, users.id))
        .where(pageConditions.length > 0 ? and(...pageConditions) : undefined)
        .orderBy(
          asc(purchaseOrders.exFactoryDate),
          asc(purchaseOrderStageTasks.sequence),
          asc(purchaseOrderStageTasks.id),
        )
        .limit(filters.limit + 1),
      this.database
        .select({
          totalCount: sql<number>`count(${purchaseOrderStageTasks.id})::int`,
        })
        .from(purchaseOrderStageTasks)
        .innerJoin(
          purchaseOrders,
          eq(purchaseOrderStageTasks.purchaseOrderId, purchaseOrders.id),
        )
        .innerJoin(customers, eq(purchaseOrders.customerId, customers.id))
        .where(conditions.length > 0 ? and(...conditions) : undefined),
    ]);
    const hasMore = rows.length > filters.limit;
    const items = rows.slice(0, filters.limit);
    const last = items.at(-1);
    return {
      items,
      nextCursor:
        hasMore && last
          ? {
              exFactoryDate: last.exFactoryDate,
              sequence: last.sequence,
              taskId: last.id,
            }
          : null,
      totalCount: countRows[0]?.totalCount ?? 0,
    };
  }

  private async listTaskPurchaseOrderPage(
    filters: WorkflowTaskFilters,
    cursor?: WorkflowTaskPurchaseOrderCursor,
    scope?: SQL,
  ) {
    const conditions: SQL[] = [];
    if (scope) conditions.push(scope);
    const bucketCondition = taskBucketCondition(filters.bucket);
    if (bucketCondition) conditions.push(bucketCondition);
    if (filters.customerId) {
      conditions.push(eq(purchaseOrders.customerId, filters.customerId));
    }
    if (filters.purchaseOrderState) {
      conditions.push(eq(purchaseOrders.state, filters.purchaseOrderState));
    }
    if (filters.stageKey) {
      conditions.push(eq(purchaseOrderStageTasks.stageKey, filters.stageKey));
    }
    if (filters.assigneeUserId) {
      conditions.push(
        eq(purchaseOrderStageTasks.assigneeUserId, filters.assigneeUserId),
      );
    }
    if (filters.exFactoryDateFrom) {
      conditions.push(
        gte(purchaseOrders.exFactoryDate, filters.exFactoryDateFrom),
      );
    }
    if (filters.exFactoryDateTo) {
      conditions.push(
        lte(purchaseOrders.exFactoryDate, filters.exFactoryDateTo),
      );
    }
    if (filters.keyword) {
      const pattern = `%${filters.keyword}%`;
      const keywordCondition = or(
        ilike(purchaseOrders.poNumber, pattern),
        ilike(purchaseOrders.batchNumber, pattern),
        ilike(purchaseOrders.customerStyle, pattern),
        ilike(customers.name, pattern),
      );
      if (keywordCondition) conditions.push(keywordCondition);
    }

    const filteredPurchaseOrders = this.database
      .selectDistinct({
        purchaseOrderId: purchaseOrders.id,
        exFactoryDate: purchaseOrders.exFactoryDate,
        orderedQuantity: purchaseOrders.orderedQuantity,
      })
      .from(purchaseOrderStageTasks)
      .innerJoin(
        purchaseOrders,
        eq(purchaseOrderStageTasks.purchaseOrderId, purchaseOrders.id),
      )
      .innerJoin(customers, eq(purchaseOrders.customerId, customers.id))
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .as("filtered_progress_purchase_orders");

    const cursorCondition = cursor
      ? cursor.exFactoryDate
        ? or(
            gt(filteredPurchaseOrders.exFactoryDate, cursor.exFactoryDate),
            and(
              eq(filteredPurchaseOrders.exFactoryDate, cursor.exFactoryDate),
              gt(
                filteredPurchaseOrders.purchaseOrderId,
                cursor.purchaseOrderId,
              ),
            ),
            isNull(filteredPurchaseOrders.exFactoryDate),
          )
        : and(
            isNull(filteredPurchaseOrders.exFactoryDate),
            gt(filteredPurchaseOrders.purchaseOrderId, cursor.purchaseOrderId),
          )
      : undefined;

    const [pageRows, summaryRows, detailRows] = await Promise.all([
      this.database
        .select()
        .from(filteredPurchaseOrders)
        .where(cursorCondition)
        .orderBy(
          asc(filteredPurchaseOrders.exFactoryDate),
          asc(filteredPurchaseOrders.purchaseOrderId),
        )
        .limit(filters.limit + 1),
      this.database
        .select({
          totalCount: sql<number>`count(*)::int`,
          totalQuantity: sql<number>`coalesce(sum(${filteredPurchaseOrders.orderedQuantity}), 0)::int`,
        })
        .from(filteredPurchaseOrders),
      this.database
        .select({
          detailCount: sql<number>`count(${purchaseOrderStageTasks.id})::int`,
        })
        .from(filteredPurchaseOrders)
        .innerJoin(
          purchaseOrderStageTasks,
          eq(
            purchaseOrderStageTasks.purchaseOrderId,
            filteredPurchaseOrders.purchaseOrderId,
          ),
        ),
    ]);

    const hasMore = pageRows.length > filters.limit;
    const selectedRows = pageRows.slice(0, filters.limit);
    const purchaseOrderIds = selectedRows.map(
      ({ purchaseOrderId }) => purchaseOrderId,
    );
    const items = purchaseOrderIds.length
      ? await this.database
          .select(taskSelection)
          .from(purchaseOrderStageTasks)
          .innerJoin(
            purchaseOrders,
            eq(purchaseOrderStageTasks.purchaseOrderId, purchaseOrders.id),
          )
          .innerJoin(customers, eq(purchaseOrders.customerId, customers.id))
          .leftJoin(users, eq(purchaseOrderStageTasks.assigneeUserId, users.id))
          .where(
            inArray(purchaseOrderStageTasks.purchaseOrderId, purchaseOrderIds),
          )
          .orderBy(
            asc(purchaseOrders.exFactoryDate),
            asc(purchaseOrders.id),
            asc(purchaseOrderStageTasks.sequence),
            asc(purchaseOrderStageTasks.id),
          )
      : [];
    const last = selectedRows.at(-1);
    return {
      items,
      nextCursor:
        hasMore && last
          ? {
              exFactoryDate: last.exFactoryDate,
              purchaseOrderId: last.purchaseOrderId,
            }
          : null,
      totalCount: summaryRows[0]?.totalCount ?? 0,
      detailCount: detailRows[0]?.detailCount ?? 0,
      totalQuantity: summaryRows[0]?.totalQuantity ?? 0,
    };
  }

  private async collectTaskPurchaseOrderIds(
    filters: Omit<WorkflowTaskFilters, "limit">,
    scope?: SQL,
  ): Promise<string[]> {
    const purchaseOrderIds = new Set<string>();
    let cursor: WorkflowTaskPurchaseOrderCursor | undefined;
    do {
      const page = await this.listTaskPurchaseOrderPage(
        { ...filters, limit: 200 },
        cursor,
        scope,
      );
      for (const task of page.items) {
        purchaseOrderIds.add(task.purchaseOrderId);
      }
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    return [...purchaseOrderIds];
  }

  private async listTasks(filters: WorkflowTaskFilters, scope?: SQL) {
    const conditions: SQL[] = [];
    if (scope) {
      conditions.push(scope);
    }
    const bucketCondition = taskBucketCondition(filters.bucket);
    if (bucketCondition) {
      conditions.push(bucketCondition);
    }
    if (filters.customerId) {
      conditions.push(eq(purchaseOrders.customerId, filters.customerId));
    }
    if (filters.purchaseOrderState) {
      conditions.push(eq(purchaseOrders.state, filters.purchaseOrderState));
    }
    if (filters.stageKey) {
      conditions.push(eq(purchaseOrderStageTasks.stageKey, filters.stageKey));
    }
    if (filters.assigneeUserId) {
      conditions.push(
        eq(purchaseOrderStageTasks.assigneeUserId, filters.assigneeUserId),
      );
    }
    if (filters.exFactoryDateFrom) {
      conditions.push(
        gte(purchaseOrders.exFactoryDate, filters.exFactoryDateFrom),
      );
    }
    if (filters.exFactoryDateTo) {
      conditions.push(
        lte(purchaseOrders.exFactoryDate, filters.exFactoryDateTo),
      );
    }
    if (filters.keyword) {
      const pattern = `%${filters.keyword}%`;
      const keywordCondition = or(
        ilike(purchaseOrders.poNumber, pattern),
        ilike(purchaseOrders.batchNumber, pattern),
        ilike(purchaseOrders.customerStyle, pattern),
        ilike(customers.name, pattern),
      );
      if (keywordCondition) {
        conditions.push(keywordCondition);
      }
    }
    return this.database
      .select(taskSelection)
      .from(purchaseOrderStageTasks)
      .innerJoin(
        purchaseOrders,
        eq(purchaseOrderStageTasks.purchaseOrderId, purchaseOrders.id),
      )
      .innerJoin(customers, eq(purchaseOrders.customerId, customers.id))
      .leftJoin(users, eq(purchaseOrderStageTasks.assigneeUserId, users.id))
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(
        asc(purchaseOrders.exFactoryDate),
        asc(purchaseOrderStageTasks.sequence),
        asc(purchaseOrderStageTasks.id),
      )
      .limit(filters.limit);
  }

  async findTaskById(taskId: string, actorId: string, isAdmin = false) {
    const [task] = await this.database
      .select(taskSelection)
      .from(purchaseOrderStageTasks)
      .innerJoin(
        purchaseOrders,
        eq(purchaseOrderStageTasks.purchaseOrderId, purchaseOrders.id),
      )
      .innerJoin(customers, eq(purchaseOrders.customerId, customers.id))
      .leftJoin(users, eq(purchaseOrderStageTasks.assigneeUserId, users.id))
      .where(eq(purchaseOrderStageTasks.id, taskId))
      .limit(1);
    if (!task) {
      return null;
    }
    const [snapshot] = await this.database
      .select({ definition: purchaseOrderWorkflowSnapshots.definition })
      .from(purchaseOrderWorkflowSnapshots)
      .where(eq(purchaseOrderWorkflowSnapshots.id, task.workflowSnapshotId))
      .limit(1);
    if (!snapshot) {
      throw new Error("Workflow task has no snapshot");
    }
    const definition = snapshot.definition as WorkflowSnapshotDefinition;
    const fieldDefinitions = definition.fields.filter(
      (field) =>
        field.stageKey === task.stageKey &&
        (field.variant === "all" || field.variant === task.assignmentVariant),
    );
    const values = await this.database
      .select()
      .from(statusValues)
      .where(
        and(
          eq(statusValues.workflowSnapshotId, task.workflowSnapshotId),
          eq(statusValues.stageKey, task.stageKey),
        ),
      );
    const valueByField = new Map(
      values.map((value) => [value.fieldKey, value]),
    );
    return {
      ...task,
      canEdit:
        (isAdmin || task.assigneeUserId === actorId) &&
        readyStates.includes(task.state) &&
        task.purchaseOrderState === "active",
      fields: fieldDefinitions.map((field) => ({
        ...field,
        status: valueByField.get(field.key) ?? null,
      })),
    };
  }
}
