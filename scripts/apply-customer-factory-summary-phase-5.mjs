import fs from "node:fs";

function read(path) {
  return fs.readFileSync(path, "utf8");
}

function write(path, content) {
  fs.writeFileSync(path, content);
}

function replaceOnce(content, search, replacement, label) {
  const index = content.indexOf(search);
  if (index < 0) throw new Error(`Patch anchor not found: ${label}`);
  if (content.indexOf(search, index + search.length) >= 0) {
    throw new Error(`Patch anchor is not unique: ${label}`);
  }
  return content.slice(0, index) + replacement + content.slice(index + search.length);
}

function replaceCount(content, search, replacement, expected, label) {
  const count = content.split(search).length - 1;
  if (count !== expected) {
    throw new Error(`Expected ${expected} matches for ${label}, found ${count}`);
  }
  return content.split(search).join(replacement);
}

const workflowPath = "packages/contracts/src/workflow-v3.ts";
let workflow = read(workflowPath);
workflow = replaceOnce(
  workflow,
  'exportRange: "表二!A1:O30",',
  'exportRange: "表二!A1:P30",',
  "customer export range",
);
workflow = replaceOnce(
  workflow,
  `  "Description",
  "Current Progress",`,
  `  "Description",
  "Factory Summary",
  "Current Progress",`,
  "customer factory export column",
);
write(workflowPath, workflow);

const manifestTestPath = "packages/contracts/src/workflow-v3.test.ts";
let manifestTest = read(manifestTestPath);
manifestTest = replaceOnce(
  manifestTest,
  "    expect(V3_EXPORT_COLUMNS).toHaveLength(15);",
  `    expect(V3_EXPORT_COLUMNS).toHaveLength(16);
    expect(V3_EXPORT_COLUMNS[9]).toBe("Factory Summary");`,
  "customer export manifest test",
);
write(manifestTestPath, manifestTest);

const workbookPath = "packages/document-engine/src/progress-workbooks.ts";
let workbook = read(workbookPath);
workbook = replaceOnce(
  workbook,
  `import { V3_FIELDS } from "@po-flow/contracts";`,
  `import { V3_FACTORY_FIELD_KEYS, V3_FIELDS } from "@po-flow/contracts";`,
  "factory field import",
);
workbook = replaceOnce(
  workbook,
  `  "Description",
  "Current Progress",`,
  `  "Description",
  "Factory Summary",
  "Current Progress",`,
  "customer workbook header",
);
workbook = replaceOnce(
  workbook,
  `const CUSTOMER_COLUMN_WIDTHS = [
  12.125, 12.125, 12.125, 12.125, 12.125, 12.125, 12.125, 12.125, 12.125,
  16.125, 12, 12.5, 12.375, 20, 15.125,
] as const;`,
  `const CUSTOMER_COLUMN_WIDTHS = [
  12.125, 12.125, 12.125, 12.125, 12.125, 12.125, 12.125, 12.125, 12.125,
  22, 16.125, 12, 12.5, 12.375, 20, 15.125,
] as const;

type V3FactoryFieldKey = (typeof V3_FACTORY_FIELD_KEYS)[number];

const CUSTOMER_FACTORY_GROUPS: readonly {
  fieldKeys: readonly V3FactoryFieldKey[];
  label: string;
}[] = [
  {
    fieldKeys: [
      "front_odd_knitting_factory",
      "front_even_knitting_factory",
    ],
    label: "Knitting",
  },
  {
    fieldKeys: ["front_odd_linking_factory", "front_even_linking_factory"],
    label: "Linking",
  },
  { fieldKeys: ["washing_factory"], label: "Washing" },
];`,
  "customer widths and factory groups",
);
workbook = replaceOnce(
  workbook,
  `function customerRowValues(
  purchaseOrder: DocumentPurchaseOrderSnapshot,`,
  `function factorySummary(
  purchaseOrder: DocumentPurchaseOrderSnapshot,
): string {
  const fields = fieldMap(purchaseOrder);
  return CUSTOMER_FACTORY_GROUPS.map(({ fieldKeys, label }) => {
    const names = [
      ...new Set(
        fieldKeys
          .map((key) =>
            nonEmptyText(workbookFieldValue(fields.get(key))),
          )
          .filter(Boolean),
      ),
    ];
    return names.length > 0 ? \`${"${label}"}: ${"${names.join(\" / \")}"}\` : "";
  })
    .filter(Boolean)
    .join("\\n");
}

function customerRowValues(
  purchaseOrder: DocumentPurchaseOrderSnapshot,`,
  "factory summary helper",
);
workbook = replaceOnce(
  workbook,
  `    nonEmptyText(
      purchaseOrder.descriptionOriginal ?? purchaseOrder.descriptionZh,
    ),
    progressDescription(purchaseOrder),`,
  `    nonEmptyText(
      purchaseOrder.descriptionOriginal ?? purchaseOrder.descriptionZh,
    ),
    factorySummary(purchaseOrder),
    progressDescription(purchaseOrder),`,
  "customer row factory summary",
);
workbook = replaceOnce(
  workbook,
  `      column >= 9 && column <= 15 ? COLORS.customerGreen : COLORS.white,`,
  `      column >= 9 && column <= 16 ? COLORS.customerGreen : COLORS.white,`,
  "customer green header range",
);
workbook = replaceOnce(
  workbook,
  `      styleDataCell(row.getCell(column), [9, 10, 14, 15].includes(column));`,
  `      styleDataCell(
        row.getCell(column),
        [9, 10, 11, 15, 16].includes(column),
      );`,
  "customer left aligned columns",
);
workbook = replaceOnce(
  workbook,
  `  for (let column = 16; column <= 19; column += 1) {`,
  `  for (let column = 17; column <= 20; column += 1) {`,
  "customer hidden metadata columns",
);
write(workbookPath, workbook);

const workbookTestPath = "packages/document-engine/src/progress-workbooks.test.ts";
let workbookTest = read(workbookTestPath);
workbookTest = replaceOnce(
  workbookTest,
  `    {
      fieldKey: "front_odd_knitting_factory",
      manuallyCompleted: false,
      numericValue: null,
      stageKey: "front_finishing",
      state: "complete",
      updatedAt: "2026-08-01T08:00:00Z",
      updatedByName: "彭加伟",
      value: "东莞织片一厂",
    },`,
  `    {
      fieldKey: "front_odd_knitting_factory",
      manuallyCompleted: false,
      numericValue: null,
      stageKey: "front_finishing",
      state: "complete",
      updatedAt: "2026-08-01T08:00:00Z",
      updatedByName: "彭加伟",
      value: "东莞织片一厂",
    },
    {
      fieldKey: "front_even_knitting_factory",
      manuallyCompleted: false,
      numericValue: null,
      stageKey: "front_finishing",
      state: "complete",
      updatedAt: "2026-08-01T08:00:00Z",
      updatedByName: "柯小君",
      value: "东莞织片一厂",
    },
    {
      fieldKey: "front_odd_linking_factory",
      manuallyCompleted: false,
      numericValue: null,
      stageKey: "front_finishing",
      state: "complete",
      updatedAt: "2026-08-01T08:00:00Z",
      updatedByName: "彭加伟",
      value: "东莞缝挑二厂",
    },
    {
      fieldKey: "washing_factory",
      manuallyCompleted: false,
      numericValue: null,
      stageKey: "back_preparation",
      state: "complete",
      updatedAt: "2026-08-01T09:00:00Z",
      updatedByName: "洪总",
      value: "惠州洗水厂",
    },`,
  "customer factory fixture",
);
workbookTest = replaceOnce(
  workbookTest,
  `    expect(sheet.getColumn(16).hidden).toBe(true);
    expect(sheet.getCell("K2").text).toBe("administrator");
    expect(sheet.getCell("L2").text).toBe("PO 建档");`,
  `    expect(sheet.getCell("J1").text).toBe("Factory Summary");
    expect(sheet.getCell("J2").text).toBe(
      "Knitting: 东莞织片一厂\\nLinking: 东莞缝挑二厂\\nWashing: 惠州洗水厂",
    );
    expect(sheet.getColumn(17).hidden).toBe(true);
    expect(sheet.getCell("L2").text).toBe("administrator");
    expect(sheet.getCell("M2").text).toBe("PO 建档");`,
  "customer factory summary assertions",
);
workbookTest = replaceOnce(
  workbookTest,
  `    sheet.getCell("O2").value = "请更新交期";`,
  `    sheet.getCell("P2").value = "请更新交期";`,
  "shifted new comments column",
);
write(workbookTestPath, workbookTest);

fs.rmSync("scripts/apply-customer-factory-summary-phase-5.mjs");
fs.rmSync(".github/workflows/apply-customer-factory-summary-phase-5.yml");
console.log("Customer factory summary patch applied and temporary files removed.");
