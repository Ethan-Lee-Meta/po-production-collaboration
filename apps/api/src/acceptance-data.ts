import { createPurchaseOrderSchema } from "@po-flow/contracts";
import {
  type Database,
  PurchaseOrderRepository,
  schema,
  WorkflowRepository,
} from "@po-flow/database";
import { and, eq } from "drizzle-orm";
import { z } from "zod";

import {
  businessPurchaseOrderDifferences,
  type BusinessPurchaseOrder,
} from "./business-data-import.js";

export const acceptancePurchaseOrderSchema = createPurchaseOrderSchema
  .omit({ customerId: true })
  .extend({
    activateWorkflow: z.literal(true),
    customerCode: z.string().trim().min(1).max(30).toUpperCase(),
    extraData: z
      .object({
        acceptanceDataset: z.literal("miniapp-v1"),
        isTest: z.literal(true),
        purpose: z.string().min(1),
      })
      .passthrough(),
  })
  .strict();

export const ACCEPTANCE_DATA_DOCUMENT = {
  version: 1 as const,
  purchaseOrders: [
    {
      activateWorkflow: true as const,
      customerCode: "WALLIS",
      poNumber: "ACCEPTANCE-WALLIS-001",
      customerStyle: "JY-ACCEPT-101",
      descriptionOriginal: "Knitted crew neck pullover",
      descriptionZh: "针织圆领套头衫",
      colorOriginal: "Navy",
      colorZh: "藏青",
      destinationCountry: "GB",
      currency: "GBP",
      unitPrice: 12.8,
      orderedQuantity: 600,
      orderDate: "2026-08-30",
      exFactoryDate: "2026-09-15",
      extraData: {
        acceptanceDataset: "miniapp-v1" as const,
        isTest: true as const,
        purpose: "生产环境小程序验收；可由网页管理员删除",
      },
    },
    {
      activateWorkflow: true as const,
      customerCode: "NEXT_UK",
      poNumber: "ACCEPTANCE-NEXT-001",
      customerStyle: "JY-ACCEPT-202",
      descriptionOriginal: "Cable knit cardigan",
      descriptionZh: "绞花针织开衫",
      colorOriginal: "Oatmeal",
      colorZh: "燕麦色",
      destinationCountry: "GB",
      currency: "GBP",
      unitPrice: 15.6,
      orderedQuantity: 480,
      orderDate: "2026-08-30",
      exFactoryDate: "2026-09-22",
      extraData: {
        acceptanceDataset: "miniapp-v1" as const,
        isTest: true as const,
        purpose: "生产环境小程序验收；可由网页管理员删除",
      },
    },
    {
      activateWorkflow: true as const,
      customerCode: "JADED_LONDON",
      poNumber: "ACCEPTANCE-JADED-001",
      customerStyle: "JY-ACCEPT-303",
      descriptionOriginal: "Jacquard knitted vest",
      descriptionZh: "提花针织背心",
      colorOriginal: "Forest Green",
      colorZh: "森林绿",
      destinationCountry: "GB",
      currency: "GBP",
      unitPrice: 10.9,
      orderedQuantity: 720,
      orderDate: "2026-08-30",
      exFactoryDate: "2026-09-30",
      extraData: {
        acceptanceDataset: "miniapp-v1" as const,
        isTest: true as const,
        purpose: "生产环境小程序验收；可由网页管理员删除",
      },
    },
  ],
};

export interface AcceptanceDataPlanItem {
  action: "activate" | "conflict" | "create" | "unchanged";
  customerCode: string;
  differences: readonly string[];
  poNumber: string;
}

export interface AcceptanceDataPlan {
  dataset: "miniapp-v1";
  items: readonly AcceptanceDataPlanItem[];
  summary: Readonly<Record<AcceptanceDataPlanItem["action"], number>>;
  version: 1;
}

async function requireAdministrator(database: Database, username: string) {
  const [operator] = await database
    .select({ id: schema.users.id })
    .from(schema.users)
    .innerJoin(schema.userRoles, eq(schema.userRoles.userId, schema.users.id))
    .innerJoin(schema.roles, eq(schema.roles.id, schema.userRoles.roleId))
    .where(
      and(
        eq(schema.users.username, username),
        eq(schema.users.state, "active"),
        eq(schema.roles.key, "administrator"),
      ),
    )
    .limit(1);
  if (!operator) {
    throw new Error(
      "The acceptance-data operator must be an active administrator.",
    );
  }
  return operator;
}

export async function initializeAcceptanceData(
  database: Database,
  input: {
    apply: boolean;
    operatorUsername: string;
    reason: string;
  },
): Promise<AcceptanceDataPlan> {
  const document = z
    .object({
      version: z.literal(1),
      purchaseOrders: z.array(acceptancePurchaseOrderSchema).min(1).max(20),
    })
    .strict()
    .parse(ACCEPTANCE_DATA_DOCUMENT);
  const reason = input.reason.trim();
  if (!input.operatorUsername.trim()) throw new Error("Operator is required.");
  if (input.apply && reason.length < 2) {
    throw new Error(
      "A reason of at least two characters is required with --apply.",
    );
  }
  const operator = await requireAdministrator(
    database,
    input.operatorUsername.trim(),
  );
  const records: Array<{
    customerId: string;
    current: { id: string; rowVersion: number } | null;
    proposed: BusinessPurchaseOrder;
  }> = [];
  const items: AcceptanceDataPlanItem[] = [];
  for (const proposed of document.purchaseOrders) {
    const [customer] = await database
      .select({ id: schema.customers.id })
      .from(schema.customers)
      .where(
        and(
          eq(schema.customers.code, proposed.customerCode),
          eq(schema.customers.active, true),
        ),
      )
      .limit(1);
    if (!customer)
      throw new Error(`Active customer not found: ${proposed.customerCode}`);
    const [current] = await database
      .select()
      .from(schema.purchaseOrders)
      .where(
        and(
          eq(schema.purchaseOrders.customerId, customer.id),
          eq(schema.purchaseOrders.poNumber, proposed.poNumber),
        ),
      )
      .limit(1);
    const differences = current
      ? businessPurchaseOrderDifferences(current, proposed)
      : [];
    let action: AcceptanceDataPlanItem["action"] = "create";
    if (current) {
      if (differences.length > 0) {
        action = "conflict";
      } else {
        const [workflow] = await database
          .select({ id: schema.purchaseOrderWorkflowSnapshots.id })
          .from(schema.purchaseOrderWorkflowSnapshots)
          .where(
            eq(
              schema.purchaseOrderWorkflowSnapshots.purchaseOrderId,
              current.id,
            ),
          )
          .limit(1);
        action = workflow ? "unchanged" : "activate";
      }
    }
    items.push({
      action,
      customerCode: proposed.customerCode,
      differences,
      poNumber: proposed.poNumber,
    });
    records.push({
      customerId: customer.id,
      current: current
        ? { id: current.id, rowVersion: current.rowVersion }
        : null,
      proposed,
    });
  }
  const plan: AcceptanceDataPlan = {
    dataset: "miniapp-v1",
    items,
    summary: {
      activate: items.filter(({ action }) => action === "activate").length,
      conflict: items.filter(({ action }) => action === "conflict").length,
      create: items.filter(({ action }) => action === "create").length,
      unchanged: items.filter(({ action }) => action === "unchanged").length,
    },
    version: 1,
  };
  if (!input.apply) return plan;
  if (plan.summary.conflict > 0) {
    throw new Error(
      "Acceptance data conflicts with existing records; no changes were applied.",
    );
  }
  const purchaseOrders = new PurchaseOrderRepository(database);
  const workflows = new WorkflowRepository(database);
  const requestId = `acceptance-data-initialize-${Date.now()}`;
  const actor = {
    id: operator.id,
    isAdmin: true,
    requestId,
    sourceClient: "cli",
  };
  for (const [index, record] of records.entries()) {
    const item = items[index];
    if (!item || item.action === "unchanged") continue;
    let purchaseOrder = record.current;
    if (item.action === "create") {
      const {
        activateWorkflow: _activateWorkflow,
        customerCode: _customerCode,
        ...fields
      } = record.proposed;
      purchaseOrder = await purchaseOrders.create(
        { ...fields, customerId: record.customerId },
        actor,
      );
    }
    if (!purchaseOrder) {
      throw new Error(`Purchase order unavailable: ${item.poNumber}`);
    }
    await workflows.activatePurchaseOrder(
      purchaseOrder.id,
      purchaseOrder.rowVersion,
      actor,
    );
    await database.insert(schema.auditEvents).values({
      action: "acceptance_data.initialized",
      actorId: operator.id,
      customerId: record.customerId,
      entityId: purchaseOrder.id,
      entityType: "purchase_order",
      newValue: {
        action: item.action,
        customerCode: item.customerCode,
        dataset: plan.dataset,
        poNumber: item.poNumber,
      },
      purchaseOrderId: purchaseOrder.id,
      reason,
      requestId,
      sourceClient: "cli",
    });
  }
  return plan;
}
