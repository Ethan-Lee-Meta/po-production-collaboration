export interface ExistingPurchaseOrderVersion {
  customerId: string;
  poNumber: string;
  sourceHash: string;
  semanticFingerprint: string;
  version: number;
}

export interface ImportedPurchaseOrderFingerprint {
  customerId: string;
  poNumber: string;
  sourceHash: string;
  semanticFingerprint: string;
}

export type ImportClassification =
  | { action: "CREATE_PO"; version: 1 }
  | { action: "REJECT_EXACT_FILE"; matchedVersion: number }
  | { action: "REJECT_DUPLICATE_CONTENT"; matchedVersion: number }
  | { action: "PROPOSE_NEW_VERSION"; version: number };

export function classifyPurchaseOrderImport(
  existingVersions: readonly ExistingPurchaseOrderVersion[],
  candidate: ImportedPurchaseOrderFingerprint,
): ImportClassification {
  const exactFile = existingVersions.find(
    ({ sourceHash }) => sourceHash === candidate.sourceHash,
  );
  if (exactFile) {
    return { action: "REJECT_EXACT_FILE", matchedVersion: exactFile.version };
  }

  const samePurchaseOrder = existingVersions.filter(
    ({ customerId, poNumber }) =>
      customerId === candidate.customerId && poNumber === candidate.poNumber,
  );
  if (samePurchaseOrder.length === 0) {
    return { action: "CREATE_PO", version: 1 };
  }

  const duplicateContent = samePurchaseOrder.find(
    ({ semanticFingerprint }) =>
      semanticFingerprint === candidate.semanticFingerprint,
  );
  if (duplicateContent) {
    return {
      action: "REJECT_DUPLICATE_CONTENT",
      matchedVersion: duplicateContent.version,
    };
  }

  return {
    action: "PROPOSE_NEW_VERSION",
    version: Math.max(...samePurchaseOrder.map(({ version }) => version)) + 1,
  };
}
