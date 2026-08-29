import { createPurchaseOrderSchema } from "@po-flow/contracts";
import {
  type Database,
  PurchaseOrderRepository,
  schema,
  WorkflowRepository,
} from "@po-flow/database";
import { and, eq } from "drizzle-orm";
import { z } from "zod";

const businessPurchaseOrderSchema = createPurchaseOrderSchema
  .omit({ customerId: true })
  .extend({
    activateWorkflow: z.boolean().default(true),
    customerCode: z.string().trim().min(1).max(30).toUpperCase(),
  })
  .strict();

export const businessDataDocumentSchema = z
  .object({
    purchaseOrders: z.array(businessPurchaseOrderSchema).min(1).max(500),
    version: z.literal(1),
  })
  .strict()
  .superRefine((document, context) => {
    const identities = new Set<string>();
    for (const [index, purchaseOrder] of document.purchaseOrders.entries()) {
      const identity = `${purchaseOrder.customerCode}\0${purchaseOrder.poNumber}`;
      if (identities.has(identity)) {
        context.addIssue({
          code: "custom",
          message: "The same customer and PO number may only appear once.",
          path: ["purchaseOrders", index, "poNumber"],
        });
      }
      identities.add(identity);
      if (
        purchaseOrder.extraData?.isTest === true ||
        purchaseOrder.extraData?.localWorkflowDemo === true
      ) {
        context.addIssue({
          code: "custom",
          message: "Formal business imports cannot create test records.",
          path: ["purchaseOrders", index, "extraData"],
        });
      }
    }
  });

export type BusinessDataDocument = z.infer<typeof businessDataDocumentSchema>;
export type BusinessPurchaseOrder =
  BusinessDataDocument["purchaseOrders"][number];

export interface BusinessDataImportPlanItem {
  action: "activate" | "conflict" | "create" | "unchanged";
  customerCode: string;
  differences: readonly string[];
  poNumber: string;
}

export interface BusinessDataImportPlan {
  items: readonly BusinessDataImportPlanItem[];
  summary: Readonly<Record<BusinessDataImportPlanItem["action"], number>>;
  version: 1;
}

interface ExistingPurchaseOrder {
  batchNumber: string;
  colorOriginal: string | null;
  colorZh: string;
  currency: string | null;
  customerStyle: string;
  descriptionOriginal: string | null;
  descriptionZh: string;
  destinationAddress: string | null;
  destinationCountry: string;
  exFactoryDate: string | null;
  extraData: Record<string, unknown>;
  freightMethodOriginal: string | null;
  freightMethodZh: string | null;
  id: string;
  orderDate: string | null;
  orderedQuantity: number;
  rowVersion: number;
  unitPrice: string | null;
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableJson).join(",")}]`;
  }
  if (value && typeof value === "object") {
    return `{${Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

function nullable(value: string | null | undefined): string | null {
  return value ?? null;
}

export function businessPurchaseOrderDifferences(
  current: ExistingPurchaseOrder,
  proposed: BusinessPurchaseOrder,
): string[] {
  const differences: string[] = [];
  const compare = (field: string, left: unknown, right: unknown) => {
    if (left !== right) differences.push(field);
  };
  if (proposed.batchNumber !== undefined) {
    compare("batchNumber", current.batchNumber, proposed.batchNumber);
  }
  compare("customerStyle", current.customerStyle, proposed.customerStyle);
  compare(
    "descriptionOriginal",
    current.descriptionOriginal,
    nullable(proposed.descriptionOriginal),
  );
  compare("descriptionZh", current.descriptionZh, proposed.descriptionZh);
  compare(
    "colorOriginal",
    current.colorOriginal,
    nullable(proposed.colorOriginal),
  );
  compare("colorZh", current.colorZh, proposed.colorZh);
  compare(
    "destinationCountry",
    current.destinationCountry,
    proposed.destinationCountry,
  );
  compare(
    "destinationAddress",
    current.destinationAddress,
    nullable(proposed.destinationAddress),
  );
  compare(
    "freightMethodOriginal",
    current.freightMethodOriginal,
    nullable(proposed.freightMethodOriginal),
  );
  compare(
    "freightMethodZh",
    current.freightMethodZh,
    nullable(proposed.freightMethodZh),
  );
  compare("currency", current.currency, nullable(proposed.currency));
  compare(
    "unitPrice",
    current.unitPrice === null ? null : Number(current.unitPrice),
    proposed.unitPrice ?? null,
  );
  compare("orderedQuantity", current.orderedQuantity, proposed.orderedQuantity);
  compare("orderDate", current.orderDate, proposed.orderDate);
  compare("exFactoryDate", current.exFactoryDate, proposed.exFactoryDate);
  compare(
    "extraData",
    stableJson(current.extraData),
    stableJson(proposed.extraData ?? {}),
  );
  return differences;
}

function summarize(
  items: readonly BusinessDataImportPlanItem[],
): BusinessDataImportPlan["summary"] {
  const summary = { activate: 0, conflict: 0, create: 0, unchanged: 0 };
  for (const item of items) summary[item.action] += 1;
  return summary;
}

async function requireAdministrator(
  database: Database,
  username: string,
): Promise<{ id: string }> {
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
    throw new Error("The import operator must be an active administrator.");
  }
  return operator;
}

async function resolveImportPlan(
  database: Database,
  document: BusinessDataDocument,
): Promise<{
  items: BusinessDataImportPlanItem[];
  records: Array<{
    customerId: string;
    current: ExistingPurchaseOrder | null;
    proposed: BusinessPurchaseOrder;
  }>;
}> {
  const items: BusinessDataImportPlanItem[] = [];
  const records: Array<{
    customerId: string;
    current: ExistingPurchaseOrder | null;
    proposed: BusinessPurchaseOrder;
  }> = [];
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
    if (!customer) {
      throw new Error(`Active customer not found: ${proposed.customerCode}`);
    }
    const [current] = await database
      .select({
        batchNumber: schema.purchaseOrders.batchNumber,
        colorOriginal: schema.purchaseOrders.colorOriginal,
        colorZh: schema.purchaseOrders.colorZh,
        currency: schema.purchaseOrders.currency,
        customerStyle: schema.purchaseOrders.customerStyle,
        descriptionOriginal: schema.purchaseOrders.descriptionOriginal,
        descriptionZh: schema.purchaseOrders.descriptionZh,
        destinationAddress: schema.purchaseOrders.destinationAddress,
        destinationCountry: schema.purchaseOrders.destinationCountry,
        exFactoryDate: schema.purchaseOrders.exFactoryDate,
        extraData: schema.purchaseOrders.extraData,
        freightMethodOriginal: schema.purchaseOrders.freightMethodOriginal,
        freightMethodZh: schema.purchaseOrders.freightMethodZh,
        id: schema.purchaseOrders.id,
        orderDate: schema.purchaseOrders.orderDate,
        orderedQuantity: schema.purchaseOrders.orderedQuantity,
        rowVersion: schema.purchaseOrders.rowVersion,
        unitPrice: schema.purchaseOrders.unitPrice,
      })
      .from(schema.purchaseOrders)
      .where(
        and(
          eq(schema.purchaseOrders.customerId, customer.id),
          eq(schema.purchaseOrders.poNumber, proposed.poNumber),
        ),
      )
      .limit(1);
    let action: BusinessDataImportPlanItem["action"] = "create";
    let differences: string[] = [];
    if (current) {
      differences = businessPurchaseOrderDifferences(current, proposed);
      if (differences.length > 0) {
        action = "conflict";
      } else if (proposed.activateWorkflow) {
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
      } else {
        action = "unchanged";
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
      current: current ?? null,
      proposed,
    });
  }
  return { items, records };
}

export async function importBusinessData(
  database: Database,
  rawDocument: unknown,
  input: {
    apply: boolean;
    operatorUsername: string;
    reason: string;
  },
): Promise<BusinessDataImportPlan> {
  const document = businessDataDocumentSchema.parse(rawDocument);
  const operatorUsername = input.operatorUsername.trim();
  const reason = input.reason.trim();
  if (!operatorUsername) throw new Error("Import operator is required.");
  if (input.apply && reason.length < 2) {
    throw new Error("An import reason of at least two characters is required.");
  }
  const operator = await requireAdministrator(database, operatorUsername);
  const resolved = await resolveImportPlan(database, document);
  const plan: BusinessDataImportPlan = {
    items: resolved.items,
    summary: summarize(resolved.items),
    version: 1,
  };
  if (!input.apply) return plan;
  if (plan.summary.conflict > 0) {
    throw new Error(
      "Business data conflicts with existing formal records; no changes were applied.",
    );
  }

  const purchaseOrders = new PurchaseOrderRepository(database);
  const workflows = new WorkflowRepository(database);
  const requestId = `business-data-import-${Date.now()}`;
  const actor = {
    id: operator.id,
    isAdmin: true,
    requestId,
    sourceClient: "cli",
  };
  for (const [index, record] of resolved.records.entries()) {
    const item = resolved.items[index];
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
      if (!purchaseOrder) {
        throw new Error(`Purchase order creation failed: ${item.poNumber}`);
      }
    }
    if (
      (item.action === "activate" || record.proposed.activateWorkflow) &&
      purchaseOrder
    ) {
      await workflows.activatePurchaseOrder(
        purchaseOrder.id,
        purchaseOrder.rowVersion,
        actor,
      );
    }
    await database.insert(schema.auditEvents).values({
      action: "business_data.imported",
      actorId: operator.id,
      customerId: record.customerId,
      entityId: purchaseOrder?.id,
      entityType: "purchase_order",
      newValue: {
        action: item.action,
        customerCode: item.customerCode,
        documentVersion: document.version,
        poNumber: item.poNumber,
      },
      purchaseOrderId: purchaseOrder?.id,
      reason,
      requestId,
      sourceClient: "cli",
    });
  }
  return plan;
}
