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
