import fs from "node:fs";

function replaceOnce(path, search, replacement, label) {
  const content = fs.readFileSync(path, "utf8");
  const index = content.indexOf(search);
  if (index < 0 || content.indexOf(search, index + search.length) >= 0) {
    throw new Error(`Expected one patch anchor: ${label}`);
  }
  fs.writeFileSync(
    path,
    content.slice(0, index) + replacement + content.slice(index + search.length),
  );
}

replaceOnce(
  "packages/document-engine/src/progress-workbooks.ts",
  `import { V3_FACTORY_FIELD_KEYS, V3_FIELDS } from "@po-flow/contracts";`,
  `import { type V3_FACTORY_FIELD_KEYS, V3_FIELDS } from "@po-flow/contracts";`,
  "factory type import",
);
replaceOnce(
  "apps/api/src/documents.integration.test.ts",
  `    sheet.getCell("O2").value = "客户要求更新交期";`,
  `    sheet.getCell("P2").value = "客户要求更新交期";`,
  "customer comment column",
);

fs.rmSync("scripts/fix-customer-comment-column-phase-5.mjs");
fs.rmSync(".github/workflows/fix-customer-comment-column-phase-5.yml");
