import { V3_FIELDS, V3_STAGES } from "@po-flow/contracts";
import {
  and,
  desc,
  eq,
  gte,
  ilike,
  lt,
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
import { statusEvents } from "../schema/workflow.js";

export type AuditLogEventSource = "audit" | "status";

export interface AuditLogCursor {
  createdAt: Date;
  eventSource: AuditLogEventSource;
  id: string;
}

export interface AuditLogFilters {
  action?: string | undefined;
  actorId?: string | undefined;
  createdFrom?: Date | undefined;
  createdTo?: Date | undefined;
  cursor?: AuditLogCursor | undefined;
  keyword?: string | undefined;
  limit: number;
  purchaseOrderId?: string | undefined;
  sourceClient?: string | undefined;
}

export interface AuditLogItem {
  action: string;
  actorId: string | null;
  actorName: string | null;
  actorUsername: string | null;
  createdAt: Date;
  customerCode: string | null;
  customerId: string | null;
  customerName: string | null;
  cumulativeQuantity: number | null;
  entityId: string | null;
  entityType: string;
  eventSource: AuditLogEventSource;
  fieldKey: string | null;
  fieldLabel: string | null;
  id: string;
  poNumber: string | null;
  purchaseOrderId: string | null;
  quantityDelta: number | null;
  reason: string | null;
  releasedQuantity: number | null;
  requestId: string | null;
  sourceClient: string;
  stageKey: string | null;
  stageLabel: string | null;
}

export interface RuntimeErrorRecord {
  actorId: string;
  kind: "network_error" | "runtime_error" | "unhandled_rejection";
  message: string;
  occurredAt: string;
  release?: string | undefined;
  requestId: string;
  route?: string | undefined;
  sourceClient: "miniapp" | "web";
  stack?: string | undefined;
}

const stageLabels = new Map<string, string>(
  V3_STAGES.map((stage) => [stage.key, stage.label]),
);
const fieldLabels = new Map<string, string>(
  V3_FIELDS.map((field) => [field.key, field.label]),
);
const sourceRank: Record<AuditLogEventSource, number> = {
  audit: 0,
  status: 1,
};

const auditSelection = {
  action: auditEvents.action,
  actorId: auditEvents.actorId,
  actorName: users.displayName,
  actorUsername: users.username,
  createdAt: auditEvents.createdAt,
  customerCode: customers.code,
  customerId: auditEvents.customerId,
  customerName: customers.name,
  entityId: auditEvents.entityId,
  entityType: auditEvents.entityType,
  id: auditEvents.id,
  poNumber: purchaseOrders.poNumber,
  purchaseOrderId: auditEvents.purchaseOrderId,
  reason: auditEvents.reason,
  requestId: auditEvents.requestId,
  sourceClient: auditEvents.sourceClient,
};

const statusSelection = {
  actorId: statusEvents.actorId,
  actorName: users.displayName,
  actorUsername: users.username,
  createdAt: statusEvents.createdAt,
  cumulativeQuantity: statusEvents.cumulativeQuantity,
  customerCode: customers.code,
  customerId: statusEvents.customerId,
  customerName: customers.name,
  eventType: statusEvents.eventType,
  fieldKey: statusEvents.fieldKey,
  id: statusEvents.id,
  note: statusEvents.note,
  poNumber: purchaseOrders.poNumber,
  purchaseOrderId: statusEvents.purchaseOrderId,
  quantityDelta: statusEvents.quantityDelta,
  releasedQuantity: statusEvents.releasedQuantity,
  sourceClient: statusEvents.sourceClient,
  stageKey: statusEvents.stageKey,
  statusValueId: statusEvents.statusValueId,
};

function auditConditions(filters: AuditLogFilters): SQL[] {
  const conditions: SQL[] = [];
  if (filters.purchaseOrderId) {
    conditions.push(eq(auditEvents.purchaseOrderId, filters.purchaseOrderId));
  }
  if (filters.actorId) {
    conditions.push(eq(auditEvents.actorId, filters.actorId));
  }
  if (filters.sourceClient) {
    conditions.push(eq(auditEvents.sourceClient, filters.sourceClient));
  }
  if (filters.createdFrom) {
    conditions.push(gte(auditEvents.createdAt, filters.createdFrom));
  }
  if (filters.createdTo) {
    conditions.push(lte(auditEvents.createdAt, filters.createdTo));
  }
  if (filters.action) {
    conditions.push(
      filters.action.startsWith("status.")
        ? sql`false`
        : eq(auditEvents.action, filters.action),
    );
  }
  if (filters.keyword) {
    const pattern = `%${filters.keyword}%`;
    const condition = or(
      ilike(auditEvents.action, pattern),
      ilike(auditEvents.entityType, pattern),
      ilike(auditEvents.reason, pattern),
      ilike(auditEvents.requestId, pattern),
      ilike(users.displayName, pattern),
      ilike(users.username, pattern),
      ilike(purchaseOrders.poNumber, pattern),
      ilike(purchaseOrders.batchNumber, pattern),
      ilike(purchaseOrders.customerStyle, pattern),
      ilike(customers.code, pattern),
      ilike(customers.name, pattern),
    );
    if (condition) conditions.push(condition);
  }
  return conditions;
}

function statusConditions(filters: AuditLogFilters): SQL[] {
  const conditions: SQL[] = [];
  if (filters.purchaseOrderId) {
    conditions.push(eq(statusEvents.purchaseOrderId, filters.purchaseOrderId));
  }
  if (filters.actorId) {
    conditions.push(eq(statusEvents.actorId, filters.actorId));
  }
  if (filters.sourceClient) {
    conditions.push(eq(statusEvents.sourceClient, filters.sourceClient));
  }
  if (filters.createdFrom) {
    conditions.push(gte(statusEvents.createdAt, filters.createdFrom));
  }
  if (filters.createdTo) {
    conditions.push(lte(statusEvents.createdAt, filters.createdTo));
  }
  if (filters.action) {
    conditions.push(
      filters.action.startsWith("status.")
        ? eq(statusEvents.eventType, filters.action.slice("status.".length))
        : sql`false`,
    );
  }
  if (filters.keyword) {
    const pattern = `%${filters.keyword}%`;
    const condition = or(
      ilike(statusEvents.eventType, pattern),
      ilike(statusEvents.stageKey, pattern),
      ilike(statusEvents.fieldKey, pattern),
      ilike(statusEvents.note, pattern),
      ilike(users.displayName, pattern),
      ilike(users.username, pattern),
      ilike(purchaseOrders.poNumber, pattern),
      ilike(purchaseOrders.batchNumber, pattern),
      ilike(purchaseOrders.customerStyle, pattern),
      ilike(customers.code, pattern),
      ilike(customers.name, pattern),
    );
    if (condition) conditions.push(condition);
  }
  return conditions;
}

function auditCursorCondition(
  cursor: AuditLogCursor | undefined,
): SQL | undefined {
  if (!cursor) return undefined;
  const sameTime =
    cursor.eventSource === "status"
      ? eq(auditEvents.createdAt, cursor.createdAt)
      : and(
          eq(auditEvents.createdAt, cursor.createdAt),
          lt(auditEvents.id, cursor.id),
        );
  return or(lt(auditEvents.createdAt, cursor.createdAt), sameTime);
}

function statusCursorCondition(
  cursor: AuditLogCursor | undefined,
): SQL | undefined {
  if (!cursor) return undefined;
  if (cursor.eventSource === "audit") {
    return lt(statusEvents.createdAt, cursor.createdAt);
  }
  return or(
    lt(statusEvents.createdAt, cursor.createdAt),
    and(
      eq(statusEvents.createdAt, cursor.createdAt),
      lt(statusEvents.id, cursor.id),
    ),
  );
}

function compareEvents(left: AuditLogItem, right: AuditLogItem): number {
  const timeDifference = right.createdAt.valueOf() - left.createdAt.valueOf();
  if (timeDifference !== 0) return timeDifference;
  const sourceDifference =
    sourceRank[right.eventSource] - sourceRank[left.eventSource];
  if (sourceDifference !== 0) return sourceDifference;
  return right.id.localeCompare(left.id);
}

export class AuditLogRepository {
  constructor(private readonly database: Database) {}

  async recordRuntimeError(input: RuntimeErrorRecord): Promise<void> {
    const reason = [
      input.message,
      input.route ? `route: ${input.route}` : null,
      input.release ? `release: ${input.release}` : null,
      input.stack ? `stack: ${input.stack}` : null,
    ]
      .filter(Boolean)
      .join("\n");

    await this.database.insert(auditEvents).values({
      action: "runtime.client_error",
      actorId: input.actorId,
      entityType: "runtime_error",
      newValue: {
        kind: input.kind,
        occurredAt: input.occurredAt,
        release: input.release ?? null,
        route: input.route ?? null,
      },
      reason,
      requestId: input.requestId,
      sourceClient: input.sourceClient,
    });
  }

  async list(filters: AuditLogFilters) {
    const auditBase = auditConditions(filters);
    const statusBase = statusConditions(filters);
    const auditPage = [...auditBase];
    const statusPage = [...statusBase];
    const auditCursor = auditCursorCondition(filters.cursor);
    const statusCursor = statusCursorCondition(filters.cursor);
    if (auditCursor) auditPage.push(auditCursor);
    if (statusCursor) statusPage.push(statusCursor);

    const [auditRows, statusRows, auditTotals, statusTotals] =
      await Promise.all([
        this.database
          .select(auditSelection)
          .from(auditEvents)
          .leftJoin(users, eq(auditEvents.actorId, users.id))
          .leftJoin(
            purchaseOrders,
            eq(auditEvents.purchaseOrderId, purchaseOrders.id),
          )
          .leftJoin(customers, eq(auditEvents.customerId, customers.id))
          .where(auditPage.length > 0 ? and(...auditPage) : undefined)
          .orderBy(desc(auditEvents.createdAt), desc(auditEvents.id))
          .limit(filters.limit + 1),
        this.database
          .select(statusSelection)
          .from(statusEvents)
          .leftJoin(users, eq(statusEvents.actorId, users.id))
          .innerJoin(
            purchaseOrders,
            eq(statusEvents.purchaseOrderId, purchaseOrders.id),
          )
          .innerJoin(customers, eq(statusEvents.customerId, customers.id))
          .where(statusPage.length > 0 ? and(...statusPage) : undefined)
          .orderBy(desc(statusEvents.createdAt), desc(statusEvents.id))
          .limit(filters.limit + 1),
        this.database
          .select({ total: sql<number>`count(*)::int` })
          .from(auditEvents)
          .leftJoin(users, eq(auditEvents.actorId, users.id))
          .leftJoin(
            purchaseOrders,
            eq(auditEvents.purchaseOrderId, purchaseOrders.id),
          )
          .leftJoin(customers, eq(auditEvents.customerId, customers.id))
          .where(auditBase.length > 0 ? and(...auditBase) : undefined),
        this.database
          .select({ total: sql<number>`count(*)::int` })
          .from(statusEvents)
          .leftJoin(users, eq(statusEvents.actorId, users.id))
          .innerJoin(
            purchaseOrders,
            eq(statusEvents.purchaseOrderId, purchaseOrders.id),
          )
          .innerJoin(customers, eq(statusEvents.customerId, customers.id))
          .where(statusBase.length > 0 ? and(...statusBase) : undefined),
      ]);

    const normalizedAudit: AuditLogItem[] = auditRows.map((row) => ({
      ...row,
      cumulativeQuantity: null,
      eventSource: "audit",
      fieldKey: null,
      fieldLabel: null,
      quantityDelta: null,
      releasedQuantity: null,
      stageKey: null,
      stageLabel: null,
    }));
    const normalizedStatus: AuditLogItem[] = statusRows.map((row) => ({
      action: `status.${row.eventType}`,
      actorId: row.actorId,
      actorName: row.actorName,
      actorUsername: row.actorUsername,
      createdAt: row.createdAt,
      cumulativeQuantity: row.cumulativeQuantity,
      customerCode: row.customerCode,
      customerId: row.customerId,
      customerName: row.customerName,
      entityId: row.statusValueId,
      entityType: "status_value",
      eventSource: "status",
      fieldKey: row.fieldKey,
      fieldLabel: fieldLabels.get(row.fieldKey) ?? row.fieldKey,
      id: row.id,
      poNumber: row.poNumber,
      purchaseOrderId: row.purchaseOrderId,
      quantityDelta: row.quantityDelta,
      reason: row.note,
      releasedQuantity: row.releasedQuantity,
      requestId: null,
      sourceClient: row.sourceClient,
      stageKey: row.stageKey,
      stageLabel: stageLabels.get(row.stageKey) ?? row.stageKey,
    }));
    const merged = [...normalizedAudit, ...normalizedStatus].sort(
      compareEvents,
    );
    const hasMore = merged.length > filters.limit;
    const items = merged.slice(0, filters.limit);
    const last = items.at(-1);

    return {
      items,
      nextCursor:
        hasMore && last
          ? {
              createdAt: last.createdAt,
              eventSource: last.eventSource,
              id: last.id,
            }
          : null,
      total: (auditTotals[0]?.total ?? 0) + (statusTotals[0]?.total ?? 0),
    };
  }

  listPurchaseOrderTimeline(purchaseOrderId: string, limit = 100) {
    return this.list({ limit, purchaseOrderId });
  }
}
