import type { ParsedImportDraft } from "./types.js";

export interface ImportBatchNumberContext {
  nextBatchNumber: string;
  existingOrders: {
    customerCode: string;
    poNumber: string;
    batchNumber: string;
  }[];
}

export function assignImportBatchNumbers(
  drafts: ParsedImportDraft[],
  context: ImportBatchNumberContext,
): void {
  const existing = new Map(
    context.existingOrders.map((p) => [
      JSON.stringify([p.customerCode, p.poNumber]),
      p.batchNumber,
    ]),
  );
  for (const draft of drafts) {
    const batch = existing.get(
      JSON.stringify([
        draft.customerCode?.trim().toUpperCase(),
        draft.poNumber?.trim(),
      ]),
    );
    if (batch) {
      draft.existingBatchNumber = batch;
      draft.batchNumber = batch;
      delete draft.batchNumberManual;
    } else {
      delete draft.existingBatchNumber;
    }
  }
  const reserved = new Set(
    drafts.flatMap((d) =>
      (d.batchNumberManual || d.existingBatchNumber) && d.batchNumber
        ? [d.batchNumber]
        : [],
    ),
  );
  let next = BigInt(context.nextBatchNumber.slice(1));
  for (const draft of drafts) {
    if (draft.existingBatchNumber || draft.batchNumberManual) continue;
    while (reserved.has(`K${next}`)) next += 1n;
    draft.batchNumber = `K${next++}`;
  }
}

export function duplicateImportBatchNumber(
  drafts: readonly ParsedImportDraft[],
): string | undefined {
  const seen = new Set<string>();
  for (const draft of drafts) {
    if (!draft.batchNumber) continue;
    if (seen.has(draft.batchNumber)) return draft.batchNumber;
    seen.add(draft.batchNumber);
  }
  return undefined;
}
