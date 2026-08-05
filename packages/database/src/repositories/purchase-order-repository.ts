import {
  and,
  desc,
  eq,
  gte,
  ilike,
  lt,
  lte,
  or,
  type SQL,
  sql,
} from "drizzle-orm";

import type { Database } from "../client.js";
import { isTestPurchaseOrderExtraData } from "./test-purchase-order-deletion-repository.js";
import { auditEvents } from "../schema/audit.js";
import { customers } from "../schema/customers.js";
import {
  purchaseOrders,
  purchaseOrderVersions,
} from "../schema/purchase-orders.js";
import {
  purchaseOrderFingerprint,
  purchaseOrderSnapshot,
} from "./purchase-order-versioning.js";

export class PurchaseOrderNotFoundError extends Error {}
export class PurchaseOrderConflictError extends Error {}
export class PurchaseOrderCancelledError extends Error {}
export class CustomerNotFoundError extends Error {}
export class PurchaseOrderMutationEmptyError extends Error {}
export class PurchaseOrderTestFlagForbiddenError extends Error {}

export interface CreatePurchaseOrderRecord {
  customerId: string;
  poNumber: string;
  batchNumber?: string | undefined;
  customerStyle: string;
  descriptionOriginal?: string | null | undefined;
  descriptionZh: string;
  colorOriginal?: string | null | undefined;
  colorZh: string;
  destinationCountry: string;
  destinationAddress?: string | null | undefined;
  freightMethodOriginal?: string | null | undefined;
  freightMethodZh?: string | null | undefined;
  currency?: string | null | undefined;
  unitPrice?: number | null | undefined;
  orderedQuantity: number;
  orderDate: string;
  exFactoryDate: string;
  extraData?: Record<string, unknown> | undefined;
}

export interface PurchaseOrderMutationRecord {
  rowVersion: number;
  reason: string;
  customerStyle?: string | undefined;
  descriptionOriginal?: string | null | undefined;
  descriptionZh?: string | undefined;
  colorOriginal?: string | null | undefined;
  colorZh?: string | undefined;
  destinationCountry?: string | undefined;
  destinationAddress?: string | null | undefined;
  freightMethodOriginal?: string | null | undefined;
  freightMethodZh?: string | null | undefined;
  currency?: string | null | undefined;
  unitPrice?: number | null | undefined;
  orderedQuantity?: number | undefined;
  orderDate?: string | null | undefined;
  exFactoryDate?: string | null | undefined;
  extraData?: Record<string, unknown> | undefined;
}

export interface PurchaseOrderFilters {
  customerId?: string | undefined;
  state?: "draft" | "review" | "active" | "completed" | "cancelled" | undefined;
  orderDateFrom?: string | undefined;
  orderDateTo?: string | undefined;
  exFactoryDateFrom?: string | undefined;
  exFactoryDateTo?: string | undefined;
  createdFrom?: Date | undefined;
  createdTo?: Date | undefined;
  updatedFrom?: Date | undefined;
  updatedTo?: Date | undefined;
  ownerId?: string | undefined;
  keyword?: string | undefined;
  testOnly?: boolean | undefined;
  cursor?: { updatedAt: Date; id: string } | undefined;
  limit: number;
}

const detailSelection = {
  id: purchaseOrders.id,
  customerId: purchaseOrders.customerId,
  customerCode: customers.code,
  customerName: customers.name,
  poNumber: purchaseOrders.poNumber,
  batchNumber: purchaseOrders.batchNumber,
  customerStyle: purchaseOrders.customerStyle,
  descriptionOriginal: purchaseOrders.descriptionOriginal,
  descriptionZh: purchaseOrders.descriptionZh,
  colorOriginal: purchaseOrders.colorOriginal,
  colorZh: purchaseOrders.colorZh,
  destinationCountry: purchaseOrders.destinationCountry,
  destinationAddress: purchaseOrders.destinationAddress,
  freightMethodOriginal: purchaseOrders.freightMethodOriginal,
  freightMethodZh: purchaseOrders.freightMethodZh,
  currency: purchaseOrders.currency,
  unitPrice: purchaseOrders.unitPrice,
  orderedQuantity: purchaseOrders.orderedQuantity,
  orderDate: purchaseOrders.orderDate,
  exFactoryDate: purchaseOrders.exFactoryDate,
  state: purchaseOrders.state,
  currentVersion: purchaseOrders.currentVersion,
  rowVersion: purchaseOrders.rowVersion,
  extraData: purchaseOrders.extraData,
  cancellationReason: purchaseOrders.cancellationReason,
  cancelledAt: purchaseOrders.cancelledAt,
  createdBy: purchaseOrders.createdBy,
  createdAt: purchaseOrders.createdAt,
  updatedAt: purchaseOrders.updatedAt,
};

function postgresErrorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) {
    return undefined;
  }
  if ("code" in error && typeof error.code === "string") {
    return error.code;
  }
  return "cause" in error ? postgresErrorCode(error.cause) : undefined;
}

function purchaseOrderConditions(
  filters: PurchaseOrderFilters,
  includeCursor: boolean,
): SQL[] {
  const conditions: SQL[] = [];
  if (filters.customerId)
    conditions.push(eq(purchaseOrders.customerId, filters.customerId));
  if (filters.state) conditions.push(eq(purchaseOrders.state, filters.state));
  if (filters.orderDateFrom)
    conditions.push(gte(purchaseOrders.orderDate, filters.orderDateFrom));
  if (filters.orderDateTo)
    conditions.push(lte(purchaseOrders.orderDate, filters.orderDateTo));
  if (filters.exFactoryDateFrom)
    conditions.push(
      gte(purchaseOrders.exFactoryDate, filters.exFactoryDateFrom),
    );
  if (filters.exFactoryDateTo)
    conditions.push(lte(purchaseOrders.exFactoryDate, filters.exFactoryDateTo));
  if (filters.createdFrom)
    conditions.push(gte(purchaseOrders.createdAt, filters.createdFrom));
  if (filters.createdTo)
    conditions.push(lte(purchaseOrders.createdAt, filters.createdTo));
  if (filters.updatedFrom)
    conditions.push(gte(purchaseOrders.updatedAt, filters.updatedFrom));
  if (filters.updatedTo)
    conditions.push(lte(purchaseOrders.updatedAt, filters.updatedTo));
  if (filters.ownerId)
    conditions.push(eq(purchaseOrders.createdBy, filters.ownerId));
  if (filters.keyword) {
    const pattern = `%${filters.keyword}%`;
    const keywordCondition = or(
      ilike(purchaseOrders.poNumber, pattern),
      ilike(purchaseOrders.batchNumber, pattern),
      ilike(purchaseOrders.customerStyle, pattern),
      ilike(purchaseOrders.descriptionZh, pattern),
      ilike(customers.name, pattern),
    );
    if (keywordCondition) conditions.push(keywordCondition);
  }
  if (filters.testOnly) {
    conditions.push(sql`(
      coalesce((${purchaseOrders.extraData} ->> 'isTest')::boolean, false)
      or coalesce((${purchaseOrders.extraData} ->> 'localWorkflowDemo')::boolean, false)
    )`);
  }
  if (includeCursor && filters.cursor) {
    const cursorCondition = or(
      lt(purchaseOrders.updatedAt, filters.cursor.updatedAt),
      and(
        eq(purchaseOrders.updatedAt, filters.cursor.updatedAt),
        lt(purchaseOrders.id, filters.cursor.id),
      ),
    );
    if (cursorCondition) conditions.push(cursorCondition);
  }
  return conditions;
}

export class PurchaseOrderRepository {
  constructor(private readonly database: Database) {}

  async findById(id: string) {
    const [record] = await this.database
      .select(detailSelection)
      .from(purchaseOrders)
      .innerJoin(customers, eq(purchaseOrders.customerId, customers.id))
      .where(eq(purchaseOrders.id, id))
      .limit(1);
    return record ?? null;
  }

  async list(filters: PurchaseOrderFilters) {
    const conditions = purchaseOrderConditions(filters, true);
    return this.database
      .select(detailSelection)
      .from(purchaseOrders)
      .innerJoin(customers, eq(purchaseOrders.customerId, customers.id))
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(purchaseOrders.updatedAt), desc(purchaseOrders.id))
      .limit(filters.limit + 1);
  }

  async count(filters: PurchaseOrderFilters): Promise<number> {
    const conditions = purchaseOrderConditions(filters, false);
    const [result] = await this.database
      .select({ totalCount: sql<number>`count(*)::int` })
      .from(purchaseOrders)
      .innerJoin(customers, eq(purchaseOrders.customerId, customers.id))
      .where(conditions.length > 0 ? and(...conditions) : undefined);
    return result?.totalCount ?? 0;
  }

  async create(
    input: CreatePurchaseOrderRecord,
    actor: {
      id: string;
      requestId: string;
      sourceClient: string;
      isAdmin?: boolean;
    },
  ) {
    if (isTestPurchaseOrderExtraData(input.extraData) && !actor.isAdmin) {
      throw new PurchaseOrderTestFlagForbiddenError();
    }
    let id: string;
    try {
      id = await this.database.transaction(async (transaction) => {
        const [customer] = await transaction
          .select({ id: customers.id })
          .from(customers)
          .where(eq(customers.id, input.customerId))
          .limit(1);
        if (!customer) {
          throw new CustomerNotFoundError();
        }

        await transaction.execute(
          sql`select pg_advisory_xact_lock(hashtext('po-flow-batch-number'))`,
        );
        const nextBatchResult = await transaction.execute<{ next: string }>(
          sql`select (coalesce(max(substring(${purchaseOrders.batchNumber} from 2)::bigint), 0) + 1)::text as next from ${purchaseOrders}`,
        );
        const batchNumber =
          input.batchNumber ?? `K${nextBatchResult[0]?.next ?? "1"}`;
        const [record] = await transaction
          .insert(purchaseOrders)
          .values({
            ...input,
            batchNumber,
            unitPrice:
              input.unitPrice === null || input.unitPrice === undefined
                ? input.unitPrice
                : String(input.unitPrice),
            state: "active",
            createdBy: actor.id,
          })
          .returning();
        if (!record) {
          throw new Error("PO insert did not return a record");
        }
        const initialSnapshot = purchaseOrderSnapshot(record);
        await transaction.insert(purchaseOrderVersions).values({
          purchaseOrderId: record.id,
          version: 1,
          semanticFingerprint: purchaseOrderFingerprint(initialSnapshot),
          snapshot: initialSnapshot,
          changeReason: "manual creation",
          createdBy: actor.id,
        });
        await transaction.insert(auditEvents).values({
          customerId: record.customerId,
          purchaseOrderId: record.id,
          actorId: actor.id,
          action: "purchase_order.created",
          entityType: "purchase_order",
          entityId: record.id,
          newValue: initialSnapshot,
          requestId: actor.requestId,
          sourceClient: actor.sourceClient,
        });
        return record.id;
      });
    } catch (error) {
      if (postgresErrorCode(error) === "23505") {
        throw new PurchaseOrderConflictError();
      }
      throw error;
    }
    return this.findById(id);
  }

  async mutate(
    id: string,
    input: PurchaseOrderMutationRecord,
    actor: {
      id: string;
      requestId: string;
      sourceClient: string;
      isAdmin?: boolean;
    },
  ) {
    const { rowVersion, reason, ...changes } = input;
    if (Object.keys(changes).length === 0) {
      throw new PurchaseOrderMutationEmptyError();
    }
    await this.database.transaction(async (transaction) => {
      const [current] = await transaction
        .select()
        .from(purchaseOrders)
        .where(eq(purchaseOrders.id, id))
        .for("update")
        .limit(1);
      if (!current) {
        throw new PurchaseOrderNotFoundError();
      }
      if (current.state === "cancelled") {
        throw new PurchaseOrderCancelledError();
      }
      if (
        changes.extraData !== undefined &&
        isTestPurchaseOrderExtraData(current.extraData) !==
          isTestPurchaseOrderExtraData(changes.extraData) &&
        !actor.isAdmin
      ) {
        throw new PurchaseOrderTestFlagForbiddenError();
      }
      if (current.rowVersion !== rowVersion) {
        throw new PurchaseOrderConflictError();
      }
      const nextVersion = current.currentVersion + 1;
      const { unitPrice, ...otherChanges } = changes;
      const databaseChanges = {
        ...otherChanges,
        ...(unitPrice !== undefined
          ? { unitPrice: unitPrice === null ? null : String(unitPrice) }
          : {}),
      };
      const [updated] = await transaction
        .update(purchaseOrders)
        .set({
          ...databaseChanges,
          currentVersion: nextVersion,
          rowVersion: current.rowVersion + 1,
          updatedAt: new Date(),
        })
        .where(eq(purchaseOrders.id, id))
        .returning();
      if (!updated) {
        throw new Error("PO update did not return a record");
      }
      const oldSnapshot = purchaseOrderSnapshot(current);
      const nextSnapshot = purchaseOrderSnapshot(updated);
      await transaction.insert(purchaseOrderVersions).values({
        purchaseOrderId: id,
        version: nextVersion,
        semanticFingerprint: purchaseOrderFingerprint(nextSnapshot),
        snapshot: nextSnapshot,
        changeReason: reason,
        createdBy: actor.id,
      });
      await transaction.insert(auditEvents).values({
        customerId: current.customerId,
        purchaseOrderId: id,
        actorId: actor.id,
        action: "purchase_order.version_created",
        entityType: "purchase_order",
        entityId: id,
        oldValue: oldSnapshot,
        newValue: nextSnapshot,
        reason,
        requestId: actor.requestId,
        sourceClient: actor.sourceClient,
      });
    });
    return this.findById(id);
  }

  async cancel(
    id: string,
    input: { rowVersion: number; reason: string },
    actor: {
      id: string;
      requestId: string;
      sourceClient: string;
      isAdmin?: boolean;
    },
  ) {
    await this.database.transaction(async (transaction) => {
      const [current] = await transaction
        .select()
        .from(purchaseOrders)
        .where(eq(purchaseOrders.id, id))
        .for("update")
        .limit(1);
      if (!current) {
        throw new PurchaseOrderNotFoundError();
      }
      if (current.state === "cancelled") {
        throw new PurchaseOrderCancelledError();
      }
      if (current.rowVersion !== input.rowVersion) {
        throw new PurchaseOrderConflictError();
      }
      const now = new Date();
      const nextVersion = current.currentVersion + 1;
      const [updated] = await transaction
        .update(purchaseOrders)
        .set({
          state: "cancelled",
          cancellationReason: input.reason,
          cancelledAt: now,
          cancelledBy: actor.id,
          currentVersion: nextVersion,
          rowVersion: current.rowVersion + 1,
          updatedAt: now,
        })
        .where(eq(purchaseOrders.id, id))
        .returning();
      if (!updated) {
        throw new Error("PO cancellation did not return a record");
      }
      const oldSnapshot = purchaseOrderSnapshot(current);
      const nextSnapshot = purchaseOrderSnapshot(updated);
      await transaction.insert(purchaseOrderVersions).values({
        purchaseOrderId: id,
        version: nextVersion,
        semanticFingerprint: purchaseOrderFingerprint(nextSnapshot),
        snapshot: nextSnapshot,
        changeReason: input.reason,
        createdBy: actor.id,
      });
      await transaction.insert(auditEvents).values({
        customerId: current.customerId,
        purchaseOrderId: id,
        actorId: actor.id,
        action: "purchase_order.cancelled",
        entityType: "purchase_order",
        entityId: id,
        oldValue: oldSnapshot,
        newValue: nextSnapshot,
        reason: input.reason,
        requestId: actor.requestId,
        sourceClient: actor.sourceClient,
      });
    });
    return this.findById(id);
  }
}
