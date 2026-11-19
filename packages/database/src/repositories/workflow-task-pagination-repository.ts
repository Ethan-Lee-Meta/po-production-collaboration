import {
  type ProgressNodeState,
  V3_FACTORY_FIELD_KEYS,
  type WorkflowTaskBucket,
} from "@po-flow/contracts";
import {
  and,
  asc,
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
import { customers } from "../schema/customers.js";
import { roles, users } from "../schema/identity.js";
import { purchaseOrders } from "../schema/purchase-orders.js";
import { purchaseOrderStageTasks, statusValues } from "../schema/workflow.js";
import { taskRoleScope, taskScopeForSelectedUser } from "./task-role-scope.js";
import type { WorkflowTaskFilters } from "./workflow-repository.js";

export interface WorkflowTaskPageCursor {
  exFactoryDate: string | null;
  id: string;
  sequence: number;
}

export interface WorkflowTaskPageFilters extends WorkflowTaskFilters {
  cursor?: WorkflowTaskPageCursor | undefined;
}

const readyStates: ProgressNodeState[] = ["ready", "partial"];
const completedStates: ProgressNodeState[] = ["complete", "closed", "skipped"];
const factoryFieldKeysSql = sql.join(
  V3_FACTORY_FIELD_KEYS.map((key) => sql`${key}`),
  sql`, `,
);

const taskSelection = {
  id: purchaseOrderStageTasks.id,
  purchaseOrderId: purchaseOrderStageTasks.purchaseOrderId,
  workflowSnapshotId: purchaseOrderStageTasks.workflowSnapshotId,
  stageKey: purchaseOrderStageTasks.stageKey,
  stageLabel: purchaseOrderStageTasks.stageLabel,
  sequence: purchaseOrderStageTasks.sequence,
  roleKey: purchaseOrderStageTasks.roleKey,
  roleLabel: roles.name,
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

function factoryKeywordCondition(pattern: string): SQL {
  return sql`exists (
    select 1
    from ${statusValues}
    where ${statusValues.purchaseOrderId} = ${purchaseOrders.id}
      and ${statusValues.fieldKey} in (${factoryFieldKeysSql})
      and (${statusValues.value} #>> '{}') ilike ${pattern}
  )`;
}

function filterConditions(
  database: Database,
  filters: WorkflowTaskFilters,
  scope?: SQL,
): SQL[] {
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
    conditions.push(taskScopeForSelectedUser(database, filters.assigneeUserId));
  }
  if (filters.exFactoryDateFrom) {
    conditions.push(
      gte(purchaseOrders.exFactoryDate, filters.exFactoryDateFrom),
    );
  }
  if (filters.exFactoryDateTo) {
    conditions.push(lte(purchaseOrders.exFactoryDate, filters.exFactoryDateTo));
  }
  if (filters.keyword) {
    const pattern = `%${filters.keyword}%`;
    const keywordCondition = or(
      ilike(purchaseOrders.poNumber, pattern),
      ilike(purchaseOrders.batchNumber, pattern),
      ilike(purchaseOrders.customerStyle, pattern),
      ilike(customers.name, pattern),
      factoryKeywordCondition(pattern),
    );
    if (keywordCondition) conditions.push(keywordCondition);
  }
  return conditions;
}

function cursorCondition(cursor: WorkflowTaskPageCursor): SQL | undefined {
  const laterInSameDate = and(
    cursor.exFactoryDate === null
      ? isNull(purchaseOrders.exFactoryDate)
      : eq(purchaseOrders.exFactoryDate, cursor.exFactoryDate),
    or(
      gt(purchaseOrderStageTasks.sequence, cursor.sequence),
      and(
        eq(purchaseOrderStageTasks.sequence, cursor.sequence),
        gt(purchaseOrderStageTasks.id, cursor.id),
      ),
    ),
  );

  if (cursor.exFactoryDate === null) {
    return laterInSameDate;
  }
  return or(
    gt(purchaseOrders.exFactoryDate, cursor.exFactoryDate),
    isNull(purchaseOrders.exFactoryDate),
    laterInSameDate,
  );
}

export class WorkflowTaskPaginationRepository {
  constructor(private readonly database: Database) {}

  async listTasksForRoles(
    roleKeys: readonly string[],
    filters: WorkflowTaskPageFilters,
  ) {
    return this.listTasks(filters, taskRoleScope(roleKeys));
  }

  async listAllTasks(filters: WorkflowTaskPageFilters) {
    return this.listTasks(filters);
  }

  async listPurchaseOrderIdsForRoles(
    roleKeys: readonly string[],
    filters: WorkflowTaskFilters,
  ): Promise<string[]> {
    return this.listPurchaseOrderIds(filters, taskRoleScope(roleKeys));
  }

  async listAllPurchaseOrderIds(
    filters: WorkflowTaskFilters,
  ): Promise<string[]> {
    return this.listPurchaseOrderIds(filters);
  }

  private async listPurchaseOrderIds(
    filters: WorkflowTaskFilters,
    scope?: SQL,
  ): Promise<string[]> {
    const conditions = filterConditions(this.database, filters, scope);
    const rows = await this.database
      .selectDistinct({
        id: purchaseOrders.id,
        exFactoryDate: purchaseOrders.exFactoryDate,
      })
      .from(purchaseOrderStageTasks)
      .innerJoin(
        purchaseOrders,
        eq(purchaseOrderStageTasks.purchaseOrderId, purchaseOrders.id),
      )
      .innerJoin(customers, eq(purchaseOrders.customerId, customers.id))
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(asc(purchaseOrders.exFactoryDate), asc(purchaseOrders.id));
    return rows.map(({ id }) => id);
  }

  private async listTasks(filters: WorkflowTaskPageFilters, scope?: SQL) {
    const baseConditions = filterConditions(this.database, filters, scope);
    const pageConditions = [...baseConditions];
    if (filters.cursor) {
      const condition = cursorCondition(filters.cursor);
      if (condition) pageConditions.push(condition);
    }

    const [rows, totals] = await Promise.all([
      this.database
        .select(taskSelection)
        .from(purchaseOrderStageTasks)
        .innerJoin(
          purchaseOrders,
          eq(purchaseOrderStageTasks.purchaseOrderId, purchaseOrders.id),
        )
        .innerJoin(customers, eq(purchaseOrders.customerId, customers.id))
        .leftJoin(users, eq(purchaseOrderStageTasks.assigneeUserId, users.id))
        .leftJoin(roles, eq(purchaseOrderStageTasks.roleKey, roles.key))
        .where(pageConditions.length > 0 ? and(...pageConditions) : undefined)
        .orderBy(
          asc(purchaseOrders.exFactoryDate),
          asc(purchaseOrderStageTasks.sequence),
          asc(purchaseOrderStageTasks.id),
        )
        .limit(filters.limit + 1),
      this.database
        .select({ total: sql<number>`count(*)::int` })
        .from(purchaseOrderStageTasks)
        .innerJoin(
          purchaseOrders,
          eq(purchaseOrderStageTasks.purchaseOrderId, purchaseOrders.id),
        )
        .innerJoin(customers, eq(purchaseOrders.customerId, customers.id))
        .where(baseConditions.length > 0 ? and(...baseConditions) : undefined),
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
              id: last.id,
              sequence: last.sequence,
            }
          : null,
      total: totals[0]?.total ?? 0,
    };
  }
}
