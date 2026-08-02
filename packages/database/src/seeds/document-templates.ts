import type { Database } from "../client.js";
import { documentTemplates } from "../schema/documents.js";

export const DOCUMENT_TEMPLATE_SEEDS = [
  {
    id: "40000000-0000-4000-8000-000000000001",
    key: "internal-progress-v1",
    version: 1,
    title: "内部完整进度",
    category: "progress",
    availability: "available",
    rules: {
      customerPolicy: "mixed",
      format: "xlsx",
      maxPurchaseOrders: 500,
    },
    active: true,
  },
  {
    id: "40000000-0000-4000-8000-000000000002",
    key: "customer-progress-v1",
    version: 1,
    title: "客户进度表",
    category: "progress",
    availability: "available",
    rules: {
      customerPolicy: "single",
      format: "xlsx",
      maxPurchaseOrders: 500,
    },
    active: true,
  },
  {
    id: "40000000-0000-4000-8000-000000000003",
    key: "commercial-invoice-v1",
    version: 1,
    title: "商业发票",
    category: "trade",
    availability: "available",
    rules: { customerPolicy: "single", format: "xlsx", maxPurchaseOrders: 500 },
    active: true,
  },
  {
    id: "40000000-0000-4000-8000-000000000004",
    key: "packing-list-v1",
    version: 1,
    title: "装箱单",
    category: "shipping",
    availability: "available",
    rules: { customerPolicy: "single", format: "xlsx", maxPurchaseOrders: 500 },
    active: true,
  },
  {
    id: "40000000-0000-4000-8000-000000000005",
    key: "customs-invoice-v1",
    version: 1,
    title: "清关发票",
    category: "trade",
    availability: "available",
    rules: { customerPolicy: "single", format: "xlsx", maxPurchaseOrders: 500 },
    active: true,
  },
  {
    id: "40000000-0000-4000-8000-000000000006",
    key: "yarn-calculation-v1",
    version: 1,
    title: "毛料计算表",
    category: "production",
    availability: "available",
    rules: { customerPolicy: "single", format: "xlsx", maxPurchaseOrders: 500 },
    active: true,
  },
  {
    id: "40000000-0000-4000-8000-000000000007",
    key: "source-archive-v1",
    version: 1,
    title: "原始 PO 打包",
    category: "source",
    availability: "available",
    rules: { customerPolicy: "mixed", format: "zip", maxPurchaseOrders: 2_000 },
    active: true,
  },
] as const;

export async function seedDocumentTemplates(database: Database): Promise<void> {
  for (const template of DOCUMENT_TEMPLATE_SEEDS) {
    await database
      .insert(documentTemplates)
      .values(template)
      .onConflictDoUpdate({
        target: [documentTemplates.key, documentTemplates.version],
        set: {
          active: template.active,
          availability: template.availability,
          rules: template.rules,
          title: template.title,
        },
      });
  }
}
