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
import { customers } from "../schema/customers.js";
import { purchaseOrders } from "../schema/purchase-orders.js";

export interface PurchaseOrderListPageFilters {
  customerId?: string | undefined;
  state?:
    | "draft"
    | "review"
    | "active"
    | "completed"
    | "cancelled"
    | undefined;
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

function baseConditions(filters: PurchaseOrderListPageFilters): SQL[] {
  const conditions: SQL[] = [];
  if (filters.customerId) {
    conditions.push(eq(purchaseOrders.customerId, filters.customerId));
  }
  if (filters.state) {
    conditions.push(eq(purchaseOrders.state, filters.state));
  }
  if (filters.orderDateFrom) {
    conditions.push(gte(purchaseOrders.orderDate, filters.orderDateFrom));
  }
  if (filters.orderDateTo) {
    conditions.push(lte(purchaseOrders.orderDate, filters.orderDateTo));
  }
  if (filters.exFactoryDateFrom) {
    conditions.push(
      gte(purchaseOrders.exFactoryDate, filters.exFactoryDateFrom),
    );
  }
  if (filters.exFactoryDateTo) {
    conditions.push(lte(purchaseOrders.exFactoryDate, filters.exFactoryDateTo));
  }
  if (filters.createdFrom) {
    conditions.push(gte(purchaseOrders.createdAt, filters.createdFrom));
  }
  if (filters.createdTo) {
    conditions.push(lte(purchaseOrders.createdAt, filters.createdTo));
  }
  if (filters.updatedFrom) {
    conditions.push(gte(purchaseOrders.updatedAt, filters.updatedFrom));
  }
  if (filters.updatedTo) {
    conditions.push(lte(purchaseOrders.updatedAt, filters.updatedTo));
  }
  if (filters.ownerId) {
    conditions.push(eq(purchaseOrders.createdBy, filters.ownerId));
  }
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
  return conditions;
}

function cursorCondition(
  filters: PurchaseOrderListPageFilters,
): SQL | undefined {
  if (!filters.cursor) return undefined;
  return or(
    lt(purchaseOrders.updatedAt, filters.cursor.updatedAt),
    and(
      eq(purchaseOrders.updatedAt, filters.cursor.updatedAt),
      lt(purchaseOrders.id, filters.cursor.id),
    ),
  );
}

export class PurchaseOrderListPaginationRepository {
  constructor(private readonly database: Database) {}

  async list(filters: PurchaseOrderListPageFilters) {
    const filtersWithoutCursor = baseConditions(filters);
    const pageConditions = [...filtersWithoutCursor];
    const cursor = cursorCondition(filters);
    if (cursor) pageConditions.push(cursor);

    const [rows, totals] = await Promise.all([
      this.database
        .select(detailSelection)
        .from(purchaseOrders)
        .innerJoin(customers, eq(purchaseOrders.customerId, customers.id))
        .where(pageConditions.length > 0 ? and(...pageConditions) : undefined)
        .orderBy(desc(purchaseOrders.updatedAt), desc(purchaseOrders.id))
        .limit(filters.limit + 1),
      this.database
        .select({ total: sql<number>`count(*)::int` })
        .from(purchaseOrders)
        .innerJoin(customers, eq(purchaseOrders.customerId, customers.id))
        .where(
          filtersWithoutCursor.length > 0
            ? and(...filtersWithoutCursor)
            : undefined,
        ),
    ]);

    const hasMore = rows.length > filters.limit;
    const items = rows.slice(0, filters.limit);
    const last = items.at(-1);
    return {
      items,
      nextCursor:
        hasMore && last
          ? {
              updatedAt: last.updatedAt,
              id: last.id,
            }
          : null,
      total: totals[0]?.total ?? 0,
    };
  }
}
