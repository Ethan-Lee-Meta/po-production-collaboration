import { describe, expect, it } from "vitest";

import {
  documentSelectionPage,
  selectAllDocumentResults,
  updateDocumentSelection,
} from "./document-selection.js";

describe("document selection semantics", () => {
  const ids = Array.from({ length: 121 }, (_, index) => `po-${index + 1}`);

  it("clamps pages and reports the visible range", () => {
    expect(documentSelectionPage(ids, 1)).toMatchObject({
      from: 1,
      page: 1,
      pageCount: 3,
      to: 50,
      total: 121,
    });
    expect(documentSelectionPage(ids, 3)).toMatchObject({
      from: 101,
      page: 3,
      pageCount: 3,
      to: 121,
      total: 121,
    });
    expect(documentSelectionPage(ids, 2, 20)).toMatchObject({
      from: 21,
      page: 2,
      pageCount: 7,
      to: 40,
      total: 121,
    });
    expect(documentSelectionPage(ids, 99).page).toBe(3);
    expect(documentSelectionPage(ids, 0).page).toBe(1);
    expect(documentSelectionPage([], 2)).toEqual({
      from: 0,
      items: [],
      page: 1,
      pageCount: 1,
      to: 0,
      total: 0,
    });
  });

  it("selects or clears only the requested page ids", () => {
    const current = new Set(["po-75"]);
    const withFirstPage = updateDocumentSelection(
      current,
      documentSelectionPage(ids, 1).items,
      true,
    );
    expect(withFirstPage.size).toBe(51);
    expect(withFirstPage.has("po-75")).toBe(true);
    expect(withFirstPage.has("po-50")).toBe(true);
    expect(withFirstPage.has("po-51")).toBe(false);

    const clearedFirstPage = updateDocumentSelection(
      withFirstPage,
      documentSelectionPage(ids, 1).items,
      false,
    );
    expect([...clearedFirstPage]).toEqual(["po-75"]);
  });

  it("selects every filtered result only when explicitly requested", () => {
    const selected = selectAllDocumentResults(ids);
    expect(selected.size).toBe(121);
    expect(selected.has("po-1")).toBe(true);
    expect(selected.has("po-121")).toBe(true);
  });
});
