import { type V3_FACTORY_FIELD_KEYS, V3_FIELDS } from "@po-flow/contracts";
import ExcelJS from "exceljs";

import type {
  DocumentFieldSnapshot,
  DocumentPurchaseOrderSnapshot,
  DocumentStyleImageSnapshot,
  DocumentTaskSnapshot,
  GeneratedWorkbook,
  GenerateProgressWorkbookInput,
} from "./contracts.js";

const XLSX_MEDIA_TYPE =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

const COLORS = {
  black: "FF000000",
  customerGreen: "FF92D050",
  internalTeal: "FF30C0B4",
  white: "FFFFFFFF",
};

const INTERNAL_COLUMN_WIDTHS = [
  10.625, 10.625, 10.625, 10.625, 10.625, 10.625, 10.625, 10.625, 12.875,
  12.875, 12.875, 10.875, 10.875, 11.375, 11.375, 11.375, 11.375, 11.375,
  11.375, 11.375, 11.375, 12.875, 11.375, 9.375, 9.375, 9.375, 9.375, 9.375,
  9.375, 16.375, 16.375, 7.625, 7.625, 7.625, 15.625, 17.125, 17.125, 11.375,
  11.375, 7.625, 7.625, 7.625, 7.625, 7.625, 7.625, 9.5, 9.5, 9.5, 15, 13.875,
  8.875, 12.25, 8.875, 16, 16, 16, 16, 16,
] as const;

const CUSTOMER_HEADERS = [
  "Image",
  "Factory No.",
  "PO No.",
  "ITEM No.",
  "QTY",
  "Color",
  "SEA/AIR",
  "XF DATE",
  "Description",
  "Factory Summary",
  "Current Progress",
  "Current Role",
  "Current Node",
  "Last Updated",
  "Comments Summary",
  "New Comments",
  "__Export Batch ID",
  "__Customer ID",
  "__PO ID",
  "__PO Version",
] as const;

const CUSTOMER_COLUMN_WIDTHS = [
  12.125, 12.125, 12.125, 12.125, 12.125, 12.125, 12.125, 12.125, 12.125, 22,
  16.125, 12, 12.5, 12.375, 20, 15.125,
] as const;

const STYLE_IMAGE_WIDTH = 64;
const STYLE_IMAGE_HEIGHT = 64;

type V3FactoryFieldKey = (typeof V3_FACTORY_FIELD_KEYS)[number];

const CUSTOMER_FACTORY_GROUPS: readonly {
  fieldKeys: readonly V3FactoryFieldKey[];
  label: string;
}[] = [
  {
    fieldKeys: ["front_odd_knitting_factory", "front_even_knitting_factory"],
    label: "Knitting",
  },
  {
    fieldKeys: ["front_odd_linking_factory", "front_even_linking_factory"],
    label: "Linking",
  },
  { fieldKeys: ["washing_factory"], label: "Washing" },
];

const EMPTY_PROGRESS_TEXT = new Set([
  "",
  "0",
  "--",
  "未分配",
  "未决定",
  "未激活",
  "等待上游",
]);

const THIN_BLACK_BORDER: Partial<ExcelJS.Borders> = {
  bottom: { style: "thin", color: { argb: COLORS.black } },
  left: { style: "thin", color: { argb: COLORS.black } },
  right: { style: "thin", color: { argb: COLORS.black } },
  top: { style: "thin", color: { argb: COLORS.black } },
};

function fill(color: string): ExcelJS.FillPattern {
  return {
    fgColor: { argb: color },
    pattern: "solid",
    type: "pattern",
  };
}

function fieldMap(purchaseOrder: DocumentPurchaseOrderSnapshot) {
  return new Map(purchaseOrder.fields.map((field) => [field.fieldKey, field]));
}

function nonEmptyText(value: unknown): string {
  if (value === null || value === undefined) return "";
  const text = typeof value === "string" ? value.trim() : String(value);
  return EMPTY_PROGRESS_TEXT.has(text) ? "" : text;
}

function workbookFieldValue(
  field: DocumentFieldSnapshot | undefined,
): string | number {
  if (!field) return "";
  const untouched =
    field.updatedAt === null && ["locked", "ready"].includes(field.state);
  if (untouched) return "";
  if (typeof field.value === "boolean") {
    if (field.value) return "完成";
    return field.updatedAt ? "未完成" : "";
  }
  if (typeof field.value === "number") {
    return field.value === 0 && !field.updatedAt ? "" : field.value;
  }
  if (field.value === null || field.value === undefined) {
    if (field.numericValue === null || field.numericValue === 0) return "";
    return field.numericValue;
  }
  if (typeof field.value === "string") return nonEmptyText(field.value);
  if (field.fieldKey === "image") return "";
  return JSON.stringify(field.value);
}

function baseFieldValue(
  purchaseOrder: DocumentPurchaseOrderSnapshot,
  key: string,
): string | number {
  const values: Record<string, string | number> = {
    color: nonEmptyText(purchaseOrder.colorOriginal ?? purchaseOrder.colorZh),
    ex_factory_date: nonEmptyText(purchaseOrder.exFactoryDate),
    factory_number: nonEmptyText(purchaseOrder.batchNumber),
    freight_method: nonEmptyText(
      purchaseOrder.freightMethodOriginal ?? purchaseOrder.freightMethodZh,
    ),
    image: "",
    item_number: nonEmptyText(purchaseOrder.customerStyle),
    order_quantity: purchaseOrder.orderedQuantity,
    order_received_at: nonEmptyText(purchaseOrder.orderDate),
    po_number: nonEmptyText(purchaseOrder.poNumber),
  };
  return values[key] ?? "";
}

function internalFieldValue(
  purchaseOrder: DocumentPurchaseOrderSnapshot,
  fieldKey: string,
): string | number {
  if (fieldKey === "image") return "";
  const recorded = workbookFieldValue(fieldMap(purchaseOrder).get(fieldKey));
  if (recorded !== "") return recorded;
  return baseFieldValue(purchaseOrder, fieldKey);
}

function meaningfulCurrentTask(
  tasks: readonly DocumentTaskSnapshot[],
): DocumentTaskSnapshot | undefined {
  const partial = tasks.find((task) => task.state === "partial");
  if (partial) return partial;
  return [...tasks]
    .filter((task) => ["complete", "closed"].includes(task.state))
    .sort((left, right) => right.sequence - left.sequence)[0];
}

function progressDescription(
  purchaseOrder: DocumentPurchaseOrderSnapshot,
): string {
  const completedTasks = purchaseOrder.tasks.filter((task) =>
    ["complete", "closed", "skipped"].includes(task.state),
  ).length;
  const completedFields = purchaseOrder.fields.filter((field) =>
    ["complete", "closed", "skipped"].includes(field.state),
  ).length;
  if (completedTasks === 0 && completedFields === 0) return "";
  return `${completedTasks}/${purchaseOrder.tasks.length} 个节点完成；${completedFields}/${purchaseOrder.fields.length} 个小状态完成`;
}

function commentsSummary(purchaseOrder: DocumentPurchaseOrderSnapshot): string {
  return [...purchaseOrder.comments]
    .sort((left, right) => left.round - right.round)
    .map(
      (comment) =>
        `#${comment.round} ${comment.createdAt.slice(0, 10)} ${comment.content}`,
    )
    .join("\n");
}

function factorySummary(purchaseOrder: DocumentPurchaseOrderSnapshot): string {
  const fields = fieldMap(purchaseOrder);
  return CUSTOMER_FACTORY_GROUPS.map(({ fieldKeys, label }) => {
    const names = [
      ...new Set(
        fieldKeys
          .map((key) => nonEmptyText(workbookFieldValue(fields.get(key))))
          .filter(Boolean),
      ),
    ];
    return names.length > 0 ? `${label}: ${names.join(" / ")}` : "";
  })
    .filter(Boolean)
    .join("\n");
}

function customerRowValues(
  purchaseOrder: DocumentPurchaseOrderSnapshot,
  batchId: string,
): (string | number)[] {
  const current = meaningfulCurrentTask(purchaseOrder.tasks);
  return [
    "",
    purchaseOrder.batchNumber,
    purchaseOrder.poNumber,
    purchaseOrder.customerStyle,
    purchaseOrder.orderedQuantity,
    nonEmptyText(purchaseOrder.colorOriginal ?? purchaseOrder.colorZh),
    nonEmptyText(
      purchaseOrder.freightMethodOriginal ?? purchaseOrder.freightMethodZh,
    ),
    nonEmptyText(purchaseOrder.exFactoryDate),
    nonEmptyText(
      purchaseOrder.descriptionOriginal ?? purchaseOrder.descriptionZh,
    ),
    factorySummary(purchaseOrder),
    progressDescription(purchaseOrder),
    nonEmptyText(current?.roleKey),
    nonEmptyText(current?.stageLabel),
    nonEmptyText(current?.updatedAt),
    commentsSummary(purchaseOrder),
    "",
    batchId,
    purchaseOrder.customerId,
    purchaseOrder.id,
    purchaseOrder.currentVersion,
  ];
}

function styleInternalHeaderCell(
  cell: ExcelJS.Cell,
  options: { teal: boolean; blackText?: boolean },
): void {
  cell.fill = fill(options.teal ? COLORS.internalTeal : COLORS.white);
  cell.font = {
    bold: true,
    color: { argb: options.blackText ? COLORS.black : COLORS.white },
    name: "Arial",
    size: 10,
  };
  cell.alignment = {
    horizontal: "center",
    vertical: "middle",
    wrapText: true,
  };
  cell.border = THIN_BLACK_BORDER;
}

function styleDataCell(cell: ExcelJS.Cell, leftAligned = false): void {
  cell.font = { color: { argb: COLORS.black }, name: "Arial", size: 9 };
  cell.alignment = {
    horizontal: leftAligned ? "left" : "center",
    vertical: "middle",
    wrapText: leftAligned,
  };
  cell.border = THIN_BLACK_BORDER;
}

function imageExtension(
  image: DocumentStyleImageSnapshot,
): "jpeg" | "png" | "webp" {
  if (image.mediaType === "image/jpeg") return "jpeg";
  if (image.mediaType === "image/webp") return "webp";
  return "png";
}

function addStyleImage(
  workbook: ExcelJS.Workbook,
  sheet: ExcelJS.Worksheet,
  rowNumber: number,
  columnNumber: number,
  image: DocumentStyleImageSnapshot | undefined,
): void {
  if (!image) return;
  const imageId = workbook.addImage({
    buffer: image.data,
    extension: imageExtension(image),
  } as unknown as Parameters<ExcelJS.Workbook["addImage"]>[0]);
  sheet.addImage(imageId, {
    editAs: "oneCell",
    ext: { height: STYLE_IMAGE_HEIGHT, width: STYLE_IMAGE_WIDTH },
    tl: { col: columnNumber - 0.92, row: rowNumber - 0.92 },
  });
}

function addInternalProgress(
  workbook: ExcelJS.Workbook,
  input: GenerateProgressWorkbookInput,
): void {
  const sheet = workbook.addWorksheet("表一");
  sheet.views = [
    {
      activeCell: "G4",
      state: "frozen",
      topLeftCell: "G4",
      xSplit: 6,
      ySplit: 3,
    },
  ];
  sheet.pageSetup = {
    fitToPage: true,
    fitToWidth: 1,
    orientation: "landscape",
    paperSize: 9,
  };
  sheet.pageSetup.printTitlesRow = "1:3";

  sheet.mergeCells("AD1:AS1");
  sheet.getCell("AD1").value = "特殊工序";

  const roleGroups = [
    ["A2:I2", "营业-Jeven"],
    ["J2", "营业-刘良"],
    ["K2", "毛仓-薛旺革"],
    ["L2:O2", "前整-彭加伟-单号"],
    ["P2:S2", "前整-柯小君-双号"],
    ["T2:U2", "后整/洪总"],
    ["V2", "辅料/唐德兵"],
    ["W2:AC2", "后整/洪总"],
    ["AD2", "前整-彭加伟-单号"],
    ["AE2", "前整-柯小君-双号"],
    ["AF2:AS2", "后整/洪总"],
    ["AT2:AX2", "营业-刘良"],
    ["AY2:AZ2", "船务-lisa"],
    ["BA2", "洪总"],
    ["BB2:BC2", "前整-彭加伟-单号"],
    ["BD2:BE2", "前整-柯小君-双号"],
    ["BF2", "后整/洪总"],
  ] as const;
  for (const [range, label] of roleGroups) {
    if (range.includes(":")) sheet.mergeCells(range);
    sheet.getCell(range.split(":")[0] ?? range).value = label;
  }

  V3_FIELDS.forEach((field, index) => {
    sheet.getCell(3, index + 1).value = field.label;
  });

  sheet.getRow(1).height = 35;
  sheet.getRow(2).height = 34;
  sheet.getRow(3).height = 30;
  for (let column = 1; column <= V3_FIELDS.length; column += 1) {
    styleInternalHeaderCell(sheet.getCell(1, column), {
      blackText: true,
      teal: false,
    });
    styleInternalHeaderCell(sheet.getCell(2, column), { teal: true });
    styleInternalHeaderCell(sheet.getCell(3, column), { teal: true });
    sheet.getColumn(column).width = INTERNAL_COLUMN_WIDTHS[column - 1] ?? 10;
  }

  const imageColumn = V3_FIELDS.findIndex(({ key }) => key === "image") + 1;
  for (const purchaseOrder of input.purchaseOrders) {
    const row = sheet.addRow(
      V3_FIELDS.map((field) => internalFieldValue(purchaseOrder, field.key)),
    );
    row.height = purchaseOrder.styleImage ? 60 : 27;
    for (let column = 1; column <= V3_FIELDS.length; column += 1) {
      styleDataCell(row.getCell(column));
    }
    addStyleImage(
      workbook,
      sheet,
      row.number,
      imageColumn,
      purchaseOrder.styleImage,
    );
  }
}

function styleCustomerHeader(sheet: ExcelJS.Worksheet): void {
  const row = sheet.getRow(1);
  row.height = 30;
  for (let column = 1; column <= CUSTOMER_HEADERS.length; column += 1) {
    const cell = row.getCell(column);
    cell.font = {
      bold: true,
      color: { argb: COLORS.black },
      name: "Arial",
      size: 10,
    };
    cell.fill = fill(
      column >= 9 && column <= 16 ? COLORS.customerGreen : COLORS.white,
    );
    cell.alignment = {
      horizontal: "center",
      vertical: "middle",
      wrapText: true,
    };
    cell.border = THIN_BLACK_BORDER;
  }
}

function addCustomerCompatibilitySheet(
  workbook: ExcelJS.Workbook,
  input: GenerateProgressWorkbookInput,
): void {
  const sheet = workbook.addWorksheet("客户进度");
  sheet.state = "veryHidden";
  sheet.addRow([...CUSTOMER_HEADERS]);
  for (const purchaseOrder of input.purchaseOrders) {
    sheet.addRow(customerRowValues(purchaseOrder, input.batchId));
  }
}

function addCustomerProgress(
  workbook: ExcelJS.Workbook,
  input: GenerateProgressWorkbookInput,
): void {
  const sheet = workbook.addWorksheet("表二");
  sheet.views = [
    {
      activeCell: "E2",
      state: "frozen",
      topLeftCell: "E2",
      xSplit: 4,
      ySplit: 1,
    },
  ];
  sheet.pageSetup = {
    fitToPage: true,
    fitToWidth: 1,
    orientation: "landscape",
    paperSize: 9,
  };
  sheet.pageSetup.printTitlesRow = "1:1";
  sheet.addRow([...CUSTOMER_HEADERS]);
  styleCustomerHeader(sheet);

  for (const purchaseOrder of input.purchaseOrders) {
    const row = sheet.addRow(customerRowValues(purchaseOrder, input.batchId));
    row.height = 56;
    for (let column = 1; column <= CUSTOMER_HEADERS.length; column += 1) {
      styleDataCell(row.getCell(column), [9, 10, 11, 15, 16].includes(column));
    }
    addStyleImage(workbook, sheet, row.number, 1, purchaseOrder.styleImage);
  }

  CUSTOMER_COLUMN_WIDTHS.forEach((width, index) => {
    sheet.getColumn(index + 1).width = width;
  });
  for (let column = 17; column <= 20; column += 1) {
    sheet.getColumn(column).hidden = true;
    sheet.getColumn(column).width = 3;
  }
  addCustomerCompatibilitySheet(workbook, input);
}

export async function generateProgressWorkbook(
  input: GenerateProgressWorkbookInput,
): Promise<GeneratedWorkbook> {
  if (input.purchaseOrders.length === 0) {
    throw new Error("At least one PO is required to generate a workbook.");
  }
  if (
    input.templateKey === "customer-progress-v1" &&
    new Set(input.purchaseOrders.map(({ customerId }) => customerId)).size !== 1
  ) {
    throw new Error("Customer progress workbooks cannot mix customers.");
  }

  const workbook = new ExcelJS.Workbook();
  workbook.creator = "PO Flow";
  workbook.created = new Date(input.dataCutoffAt);
  workbook.modified = new Date(input.dataCutoffAt);
  workbook.properties.date1904 = false;

  if (input.templateKey === "internal-progress-v1") {
    addInternalProgress(workbook, input);
  } else {
    addCustomerProgress(workbook, input);
  }

  const bytes = await workbook.xlsx.writeBuffer({ useStyles: true });
  const date = input.dataCutoffAt.slice(0, 10);
  const prefix =
    input.templateKey === "internal-progress-v1"
      ? "内部完整进度"
      : `${input.purchaseOrders[0]?.customerCode ?? "客户"}-客户进度`;
  return {
    buffer: Buffer.from(bytes),
    filename: `${prefix}-${date}.xlsx`,
    mediaType: XLSX_MEDIA_TYPE,
  };
}
