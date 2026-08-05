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
  gte,
  ilike,
  inArray,
  lte,
  or,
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
  return {
    key:
      stage.responsibilityKeys.find((key) =>
        key.endsWith(variant === "odd" ? "_odd" : "_even"),
      ) ?? null,
    variant,
  };
}

function applicableField(
  field: (typeof V3_FIELDS)[number],
  variant: "odd" | "even",
): boolean {
  return field.variant === "all" || field.variant === variant;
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
  customerId: purchaseOrders.customerId,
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
          roleKey: input.roleKey,
          updatedBy: input.updatedBy,
          userId: input.userId,
          variant: input.variant,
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
          purchaseOrderId: purchaseOrder.id,
          workflowVersionId: workflowVersion.id,
          definition,
          activatedBy: actor.id,
        })
        .returning();
      if (!snapshot) {
        throw new WorkflowTemplateUnavailableError();
      }

      const assignments = await transaction
        .select()
        .from(workflowResponsibilityAssignments);
      const assigneeByKey = new Map(
        assignments.map((assignment) => [
          `${assignment.responsibilityKey}:${assignment.variant}`,
          assignment.userId,
        ]),
      );
      const now = new Date();
      const tasks = V3_STAGES.map((stage) => {
        const responsibility = responsibilityForStage(stage, variant);
        const state = stage.sequence === 1 ? "complete" : "locked";
        return {
          purchaseOrderId: purchaseOrder.id,
          workflowSnapshotId: snapshot.id,
          stageKey: stage.key,
          stageLabel: stage.label,
          sequence: stage.sequence,
          roleKey: stage.roleKey,
          responsibilityKey: responsibility.key,
          assignmentVariant: responsibility.variant,
          assigneeUserId: responsibility.key
            ? (assigneeByKey.get(
                `${responsibility.key}:${responsibility.variant}`,
              ) ?? null)
            : null,
          state,
          releasedQuantity: stage.sequence === 1 ? purchaseOrder.orderedQuantity : 0,
          readyAt: stage.sequence === 1 ? now : null,
          completedAt: stage.sequence === 1 ? now : null,
          updatedAt: now,
        } as const;
      });
      const insertedTasks = await transaction
        .insert(purchaseOrderStageTasks)
        .values(tasks)
        .returning();

      const firstLockedTask = insertedTasks.find((task) => task.sequence === 2);
      if (firstLockedTask) {
        await transaction
          .update(purchaseOrderStageTasks)
          .set({ state: "ready", readyAt: now, updatedAt: now })
          .where(eq(purchaseOrderStageTasks.id, firstLockedTask.id));
      }

      const fields = V3_FIELDS.map((field) => {
        const applicable = applicableField(field, variant);
        const initialValue =
          field.key === "factory_number"
            ? purchaseOrder.batchNumber
            : field.key === "customer"
              ? purchaseOrder.customerId
              : field.key === "contract_number"
                ? purchaseOrder.poNumber
                : field.key === "style_id"
                  ? purchaseOrder.customerStyle
                  : field.key === "order_quantity"
                    ? purchaseOrder.orderedQuantity
                    : field.key === "color"
                      ? purchaseOrder.colorZh
                      : field.key === "freight_method"
                        ? purchaseOrder.freightMethodZh
                        : field.key === "ex_factory_date"
                          ? purchaseOrder.exFactoryDate
                          : field.key === "country"
                            ? purchaseOrder.destinationCountry
                            : field.key === "order_received_date"
                              ? purchaseOrder.orderDate
                              : null;
        const isInitial = initialValue !== null && initialValue !== undefined;
        return {
          purchaseOrderId: purchaseOrder.id,
          workflowSnapshotId: snapshot.id,
          stageKey: field.stageKey,
          fieldKey: field.key,
          column: field.column,
          label: field.label,
          type: field.type,
          required: field.required,
          unit: field.unit ?? null,
          value: isInitial ? initialValue : null,
          numericValue:
            typeof initialValue === "number" ? initialValue : null,
          state: isInitial ? "complete" : applicable ? "locked" : "skipped",
          manuallyCompleted: !applicable,
          updatedAt: isInitial ? now : null,
          version: 1,
        } as const;
      });
      await transaction.insert(statusValues).values(fields);

      const rowVersion = purchaseOrder.rowVersion + 1;
      await transaction
        .update(purchaseOrders)
        .set({ state: "active", rowVersion, updatedAt: now })
        .where(eq(purchaseOrders.id, purchaseOrder.id));
      await transaction.insert(auditEvents).values({
        actorId: actor.id,
        customerId: purchaseOrder.customerId,
        action: "workflow.activate",
        entityType: "purchase_order",
        entityId: purchaseOrder.id,
        newValue: {
          batchVariant: variant,
          fields: fields.length,
          tasks: insertedTasks.length,
          workflowVersion: workflowVersion.version,
        },
        oldValue: { state: purchaseOrder.state, rowVersion: purchaseOrder.rowVersion },
        requestId: actor.requestId,
        sourceClient: actor.sourceClient,
      });
      return {
        purchaseOrderId: purchaseOrder.id,
        snapshotId: snapshot.id,
        batchVariant: variant,
        taskCount: insertedTasks.length,
        fieldCount: fields.length,
        rowVersion,
      };
    });
  }

  async listTasksForUser(userId: string, filters: WorkflowTaskFilters) {
    return this.listTasks(filters, userId);
  }

  async listAllTasks(filters: WorkflowTaskFilters) {
    return this.listTasks(filters);
  }

  private async listTasks(filters: WorkflowTaskFilters, userId?: string) {
    const conditions: Array<SQL<unknown> | undefined> = [
      userId ? eq(purchaseOrderStageTasks.assigneeUserId, userId) : undefined,
      filters.customerId
        ? eq(purchaseOrders.customerId, filters.customerId)
        : undefined,
      filters.purchaseOrderState
        ? eq(purchaseOrders.state, filters.purchaseOrderState)
        : undefined,
      filters.stageKey
        ? eq(purchaseOrderStageTasks.stageKey, filters.stageKey)
        : undefined,
      filters.assigneeUserId
        ? eq(purchaseOrderStageTasks.assigneeUserId, filters.assigneeUserId)
        : undefined,
      filters.exFactoryDateFrom
        ? gte(purchaseOrders.exFactoryDate, filters.exFactoryDateFrom)
        : undefined,
      filters.exFactoryDateTo
        ? lte(purchaseOrders.exFactoryDate, filters.exFactoryDateTo)
        : undefined,
      filters.keyword
        ? or(
            ilike(purchaseOrders.poNumber, `%${filters.keyword}%`),
            ilike(purchaseOrders.batchNumber, `%${filters.keyword}%`),
            ilike(purchaseOrders.customerStyle, `%${filters.keyword}%`),
            ilike(purchaseOrders.descriptionZh, `%${filters.keyword}%`),
            ilike(purchaseOrders.colorZh, `%${filters.keyword}%`),
          )
        : undefined,
    ];

    const bucketCondition =
      filters.bucket === "ready"
        ? inArray(purchaseOrderStageTasks.state, readyStates)
        : filters.bucket === "waiting"
          ? eq(purchaseOrderStageTasks.state, "locked")
          : filters.bucket === "completed"
            ? inArray(purchaseOrderStageTasks.state, completedStates)
            : undefined;
    conditions.push(bucketCondition);

    return this.database
      .select(taskSelection)
      .from(purchaseOrderStageTasks)
      .innerJoin(
        purchaseOrders,
        eq(purchaseOrderStageTasks.purchaseOrderId, purchaseOrders.id),
      )
      .innerJoin(customers, eq(purchaseOrders.customerId, customers.id))
      .leftJoin(users, eq(purchaseOrderStageTasks.assigneeUserId, users.id))
      .where(and(...conditions.filter(Boolean)))
      .orderBy(
        asc(purchaseOrders.exFactoryDate),
        asc(purchaseOrders.poNumber),
        asc(purchaseOrderStageTasks.sequence),
      )
      .limit(filters.limit);
  }

  async findTaskById(id: string, userId: string, isAdmin = false) {
    const conditions = [eq(purchaseOrderStageTasks.id, id)];
    if (!isAdmin) {
      conditions.push(eq(purchaseOrderStageTasks.assigneeUserId, userId));
    }
    const [task] = await this.database
      .select(taskSelection)
      .from(purchaseOrderStageTasks)
      .innerJoin(
        purchaseOrders,
        eq(purchaseOrderStageTasks.purchaseOrderId, purchaseOrders.id),
      )
      .innerJoin(customers, eq(purchaseOrders.customerId, customers.id))
      .leftJoin(users, eq(purchaseOrderStageTasks.assigneeUserId, users.id))
      .where(and(...conditions))
      .limit(1);
    if (!task) return null;

    const fieldDefinitions = V3_FIELDS.filter(
      (field) => field.stageKey === task.stageKey,
    );
    const fieldKeys = fieldDefinitions.map((field) => field.key);
    const values = fieldKeys.length
      ? await this.database
          .select()
          .from(statusValues)
          .where(
            and(
              eq(statusValues.purchaseOrderId, task.purchaseOrderId),
              inArray(statusValues.fieldKey, fieldKeys),
            ),
          )
      : [];
    const valueByKey = new Map(values.map((value) => [value.fieldKey, value]));
    return {
      ...task,
      canEdit: isAdmin || task.assigneeUserId === userId,
      fields: fieldDefinitions.map((field) => {
        const status = valueByKey.get(field.key) ?? null;
        return {
          ...field,
          applicable: status?.state !== "skipped",
          status,
        };
      }),
    };
  }

  async findPurchaseOrderProgress(purchaseOrderId: string) {
    const [purchaseOrder] = await this.database
      .select({
        id: purchaseOrders.id,
        customerId: purchaseOrders.customerId,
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
        state: purchaseOrders.state,
      })
      .from(purchaseOrders)
      .innerJoin(customers, eq(purchaseOrders.customerId, customers.id))
      .where(eq(purchaseOrders.id, purchaseOrderId))
      .limit(1);
    if (!purchaseOrder) return null;

    const tasks = await this.database
      .select(taskSelection)
      .from(purchaseOrderStageTasks)
      .leftJoin(users, eq(purchaseOrderStageTasks.assigneeUserId, users.id))
      .innerJoin(
        purchaseOrders,
        eq(purchaseOrderStageTasks.purchaseOrderId, purchaseOrders.id),
      )
      .innerJoin(customers, eq(purchaseOrders.customerId, customers.id))
      .where(eq(purchaseOrderStageTasks.purchaseOrderId, purchaseOrderId))
      .orderBy(asc(purchaseOrderStageTasks.sequence));

    const fields = await this.database
      .select()
      .from(statusValues)
      .where(eq(statusValues.purchaseOrderId, purchaseOrderId));
    const fieldByKey = new Map(fields.map((field) => [field.fieldKey, field]));

    const [specialProcessDecision] = await this.database
      .select()
      .from(specialProcessDecisions)
      .where(eq(specialProcessDecisions.purchaseOrderId, purchaseOrderId))
      .limit(1);

    return {
      purchaseOrder,
      specialProcessDecision: specialProcessDecision ?? null,
      tasks: tasks.map((task) => ({
        ...task,
        canEdit: false,
        fields: V3_FIELDS.filter(
          (field) => field.stageKey === task.stageKey,
        ).map((field) => {
          const status = fieldByKey.get(field.key) ?? null;
          return {
            ...field,
            applicable: status?.state !== "skipped",
            status,
          };
        }),
      })),
    };
  }
}
