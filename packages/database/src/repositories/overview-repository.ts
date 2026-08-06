import type { ProgressNodeState } from "@po-flow/contracts";
import { and, asc, eq, inArray, sql, type SQL } from "drizzle-orm";

import type { Database } from "../client.js";
import { customers } from "../schema/customers.js";
import { purchaseOrders } from "../schema/purchase-orders.js";
import { purchaseOrderStageTasks } from "../schema/workflow.js";

export interface OverviewSummaryOptions {
  userId: string;
  includeAllTasks: boolean;
  asOfDate?: string | undefined;
  upcomingLimit?: number | undefined;
}

export interface OverviewPurchaseOrder {
  id: string;
  customerId: string;
  customerCode: string;
  customerName: string;
  poNumber: string;
  batchNumber: string;
  customerStyle: string;
  orderedQuantity: number;
  exFactoryDate: string | null;
}

export interface OverviewCustomerDistribution {
  customerId: string;
  customerCode: string;
  customerName: string;
  purchaseOrderCount: number;
}

const readyStates: ProgressNodeState[] = ["ready", "partial"];

function businessDateExpression(asOfDate?: string): SQL {
  return asOfDate
    ? sql`${asOfDate}::date`
    : sql`(now() at time zone 'Asia/Shanghai')::date`;
}

export class OverviewRepository {
  constructor(private readonly database: Database) {}

  async summary(options: OverviewSummaryOptions) {
    const businessDate = businessDateExpression(options.asOfDate);
    const taskScope = options.includeAllTasks
      ? undefined
      : eq(purchaseOrderStageTasks.assigneeUserId, options.userId);
    const upcomingLimit = Math.min(
      Math.max(options.upcomingLimit ?? 7, 1),
      20,
    );

    const [purchaseOrderMetrics, taskMetrics, customerDistribution, upcoming] =
      await Promise.all([
        this.database
          .select({
            activePurchaseOrders: sql<number>`count(*) filter (where ${purchaseOrders.state} = 'active')::int`,
            asOfDate: sql<string>`${businessDate}::text`,
            overduePurchaseOrders: sql<number>`count(*) filter (where ${purchaseOrders.state} = 'active' and ${purchaseOrders.exFactoryDate} < ${businessDate})::int`,
            urgentPurchaseOrders: sql<number>`count(*) filter (where ${purchaseOrders.state} = 'active' and ${purchaseOrders.exFactoryDate} <= (${businessDate} + 14))::int`,
          })
          .from(purchaseOrders),
        this.database
          .select({
            readyTasks: sql<number>`count(*) filter (where ${purchaseOrderStageTasks.state} in ('ready', 'partial'))::int`,
            waitingTasks: sql<number>`count(*) filter (where ${purchaseOrderStageTasks.state} = 'locked')::int`,
          })
          .from(purchaseOrderStageTasks)
          .where(taskScope),
        this.database
          .select({
            customerId: customers.id,
            customerCode: customers.code,
            customerName: customers.name,
            purchaseOrderCount: sql<number>`count(*)::int`,
          })
          .from(purchaseOrders)
          .innerJoin(customers, eq(purchaseOrders.customerId, customers.id))
          .where(eq(purchaseOrders.state, "active"))
          .groupBy(customers.id, customers.code, customers.name)
          .orderBy(sql`count(*) desc`, asc(customers.name)),
        this.database
          .select({
            id: purchaseOrders.id,
            customerId: customers.id,
            customerCode: customers.code,
            customerName: customers.name,
            poNumber: purchaseOrders.poNumber,
            batchNumber: purchaseOrders.batchNumber,
            customerStyle: purchaseOrders.customerStyle,
            orderedQuantity: purchaseOrders.orderedQuantity,
            exFactoryDate: purchaseOrders.exFactoryDate,
          })
          .from(purchaseOrders)
          .innerJoin(customers, eq(purchaseOrders.customerId, customers.id))
          .where(
            and(
              eq(purchaseOrders.state, "active"),
              sql`${purchaseOrders.exFactoryDate} <= (${businessDate} + 14)`,
            ),
          )
          .orderBy(asc(purchaseOrders.exFactoryDate), asc(purchaseOrders.id))
          .limit(upcomingLimit),
      ]);

    const poMetrics = purchaseOrderMetrics[0];
    const scopedTaskMetrics = taskMetrics[0];
    return {
      asOfDate: poMetrics?.asOfDate ?? options.asOfDate ?? "",
      metrics: {
        activePurchaseOrders: poMetrics?.activePurchaseOrders ?? 0,
        overduePurchaseOrders: poMetrics?.overduePurchaseOrders ?? 0,
        readyTasks: scopedTaskMetrics?.readyTasks ?? 0,
        urgentPurchaseOrders: poMetrics?.urgentPurchaseOrders ?? 0,
        waitingTasks: scopedTaskMetrics?.waitingTasks ?? 0,
      },
      customerDistribution,
      upcomingPurchaseOrders: upcoming,
    };
  }
}
