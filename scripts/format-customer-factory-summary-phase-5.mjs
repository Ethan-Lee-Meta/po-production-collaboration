import fs from "node:fs";

const path = "packages/document-engine/src/progress-workbooks.ts";
let content = fs.readFileSync(path, "utf8");

function replaceOnce(search, replacement, label) {
  const index = content.indexOf(search);
  if (index < 0 || content.indexOf(search, index + search.length) >= 0) {
    throw new Error(`Expected one formatting anchor: ${label}`);
  }
  content =
    content.slice(0, index) + replacement + content.slice(index + search.length);
}

replaceOnce(
  `  12.125, 12.125, 12.125, 12.125, 12.125, 12.125, 12.125, 12.125, 12.125,
  22, 16.125, 12, 12.5, 12.375, 20, 15.125,`,
  `  12.125, 12.125, 12.125, 12.125, 12.125, 12.125, 12.125, 12.125, 12.125, 22,
  16.125, 12, 12.5, 12.375, 20, 15.125,`,
  "column widths",
);
replaceOnce(
  `    fieldKeys: [
      "front_odd_knitting_factory",
      "front_even_knitting_factory",
    ],`,
  `    fieldKeys: ["front_odd_knitting_factory", "front_even_knitting_factory"],`,
  "knitting keys",
);
replaceOnce(
  `function factorySummary(
  purchaseOrder: DocumentPurchaseOrderSnapshot,
): string {`,
  `function factorySummary(purchaseOrder: DocumentPurchaseOrderSnapshot): string {`,
  "factory summary signature",
);
replaceOnce(
  `        fieldKeys
          .map((key) =>
            nonEmptyText(workbookFieldValue(fields.get(key))),
          )
          .filter(Boolean),`,
  `        fieldKeys
          .map((key) => nonEmptyText(workbookFieldValue(fields.get(key))))
          .filter(Boolean),`,
  "factory name mapping",
);
replaceOnce(
  `      styleDataCell(
        row.getCell(column),
        [9, 10, 11, 15, 16].includes(column),
      );`,
  `      styleDataCell(row.getCell(column), [9, 10, 11, 15, 16].includes(column));`,
  "customer cell style",
);

fs.writeFileSync(path, content);
fs.rmSync("scripts/format-customer-factory-summary-phase-5.mjs");
fs.rmSync(".github/workflows/format-customer-factory-summary-phase-5.yml");
