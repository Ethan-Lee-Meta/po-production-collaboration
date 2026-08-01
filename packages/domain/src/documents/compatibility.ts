export type DocumentScope = "single" | "multi";
export type CustomerPolicy = "single" | "mixed";
export type DocumentAvailability = "available" | "reserved" | "disabled";

export interface DocumentTemplateRule {
  id: string;
  title: string;
  scope: DocumentScope;
  customerPolicy: CustomerPolicy;
  allowedPoStates: readonly string[];
  requiredEqualFields: readonly string[];
  requiredFields: readonly string[];
  availability: DocumentAvailability;
}

export interface DocumentPurchaseOrder {
  id: string;
  customerId: string;
  state: string;
  data: Readonly<Record<string, unknown>>;
}

export type DocumentCompatibilityIssue =
  | { code: "NO_SELECTION" }
  | { code: "SINGLE_PO_ONLY"; poIds: readonly string[] }
  | {
      code: "TEMPLATE_UNAVAILABLE";
      availability: Exclude<DocumentAvailability, "available">;
    }
  | { code: "PO_STATE_NOT_ALLOWED"; poIds: readonly string[] }
  | { code: "MIXED_CUSTOMERS"; customerIds: readonly string[] }
  | { code: "MISSING_REQUIRED_FIELD"; field: string; poIds: readonly string[] }
  | {
      code: "GROUPING_FIELD_MISMATCH";
      field: string;
      poIds: readonly string[];
    };

export interface DocumentCompatibilityResult {
  compatible: boolean;
  issues: readonly DocumentCompatibilityIssue[];
}

function isMissing(value: unknown): boolean {
  return (
    value === null ||
    value === undefined ||
    (typeof value === "string" && value.trim() === "")
  );
}

export function validateDocumentCompatibility(
  template: DocumentTemplateRule,
  purchaseOrders: readonly DocumentPurchaseOrder[],
): DocumentCompatibilityResult {
  const issues: DocumentCompatibilityIssue[] = [];

  if (template.availability !== "available") {
    issues.push({
      code: "TEMPLATE_UNAVAILABLE",
      availability: template.availability,
    });
  }

  if (purchaseOrders.length === 0) {
    issues.push({ code: "NO_SELECTION" });
    return { compatible: false, issues };
  }

  if (template.scope === "single" && purchaseOrders.length !== 1) {
    issues.push({
      code: "SINGLE_PO_ONLY",
      poIds: purchaseOrders.map(({ id }) => id),
    });
  }

  const disallowedPoIds = purchaseOrders
    .filter(({ state }) => !template.allowedPoStates.includes(state))
    .map(({ id }) => id);
  if (disallowedPoIds.length > 0) {
    issues.push({ code: "PO_STATE_NOT_ALLOWED", poIds: disallowedPoIds });
  }

  const customerIds = [
    ...new Set(purchaseOrders.map(({ customerId }) => customerId)),
  ];
  if (template.customerPolicy === "single" && customerIds.length > 1) {
    issues.push({ code: "MIXED_CUSTOMERS", customerIds });
  }

  for (const field of template.requiredFields) {
    const poIds = purchaseOrders
      .filter(({ data }) => isMissing(data[field]))
      .map(({ id }) => id);
    if (poIds.length > 0) {
      issues.push({ code: "MISSING_REQUIRED_FIELD", field, poIds });
    }
  }

  for (const field of template.requiredEqualFields) {
    const values = purchaseOrders.map(({ data }) => data[field]);
    if (values.some(isMissing)) {
      continue;
    }

    const first = values[0];
    const mismatchedPoIds = purchaseOrders
      .filter((_, index) => values[index] !== first)
      .map(({ id }) => id);
    if (mismatchedPoIds.length > 0) {
      issues.push({
        code: "GROUPING_FIELD_MISMATCH",
        field,
        poIds: mismatchedPoIds,
      });
    }
  }

  return { compatible: issues.length === 0, issues };
}

export function groupPurchaseOrdersByCustomer(
  purchaseOrders: readonly DocumentPurchaseOrder[],
): ReadonlyMap<string, readonly DocumentPurchaseOrder[]> {
  const groups = new Map<string, DocumentPurchaseOrder[]>();

  for (const purchaseOrder of purchaseOrders) {
    const group = groups.get(purchaseOrder.customerId) ?? [];
    group.push(purchaseOrder);
    groups.set(purchaseOrder.customerId, group);
  }

  return groups;
}
