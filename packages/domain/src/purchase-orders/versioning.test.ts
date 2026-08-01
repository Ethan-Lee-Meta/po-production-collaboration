import { describe, expect, it } from "vitest";

import {
  classifyPurchaseOrderImport,
  type ExistingPurchaseOrderVersion,
} from "./versioning.js";

const existingVersions: ExistingPurchaseOrderVersion[] = [
  {
    customerId: "wallis",
    poNumber: "PO-100",
    sourceHash: "sha256-file-v1",
    semanticFingerprint: "fields-v1",
    version: 1,
  },
  {
    customerId: "wallis",
    poNumber: "PO-100",
    sourceHash: "sha256-file-v2",
    semanticFingerprint: "fields-v2",
    version: 2,
  },
];

describe("classifyPurchaseOrderImport", () => {
  it("rejects an identical file even if it is presented under another PO", () => {
    expect(
      classifyPurchaseOrderImport(existingVersions, {
        customerId: "another-customer",
        poNumber: "PO-200",
        sourceHash: "sha256-file-v1",
        semanticFingerprint: "other-fields",
      }),
    ).toEqual({ action: "REJECT_EXACT_FILE", matchedVersion: 1 });
  });

  it("rejects semantically identical PO content from a different source file", () => {
    expect(
      classifyPurchaseOrderImport(existingVersions, {
        customerId: "wallis",
        poNumber: "PO-100",
        sourceHash: "sha256-repacked-pdf",
        semanticFingerprint: "fields-v2",
      }),
    ).toEqual({ action: "REJECT_DUPLICATE_CONTENT", matchedVersion: 2 });
  });

  it("proposes the next immutable version for changed PO content", () => {
    expect(
      classifyPurchaseOrderImport(existingVersions, {
        customerId: "wallis",
        poNumber: "PO-100",
        sourceHash: "sha256-file-v3",
        semanticFingerprint: "fields-v3",
      }),
    ).toEqual({ action: "PROPOSE_NEW_VERSION", version: 3 });
  });

  it("allows the same PO number for a different customer", () => {
    expect(
      classifyPurchaseOrderImport(existingVersions, {
        customerId: "jaded-london",
        poNumber: "PO-100",
        sourceHash: "sha256-jaded-v1",
        semanticFingerprint: "jaded-fields-v1",
      }),
    ).toEqual({ action: "CREATE_PO", version: 1 });
  });
});
