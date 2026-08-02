import { V3_FIELDS, V3_STAGES } from "@po-flow/contracts";
import ExcelJS from "exceljs";

import type {
  DocumentPurchaseOrderSnapshot,
  DocumentTaskSnapshot,
  GeneratedWorkbook,
  GenerateProgressWorkbookInput,
} from "./contracts.js";

const XLSX_MEDIA_TYPE =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

const COLORS = {
  amber: "FFE4B25C",
  cream: "FFF7F3E9",
  green: "FF123D3B",
  line: "FFD8D2C4",
  mint: "FFDDECE5",
  white: "FFFFFFFF",
};

function valueForWorkbook(value: unknown): string | number | boolean {
  if (value === null || value === undefined) return "";
  if (["string", "number", "boolean"].includes(typeof value)) {
    return value as string | number | boolean;
  }
  return JSON.stringify(value);
}

function fieldMap(purchaseOrder: DocumentPurchaseOrderSnapshot) {
  return new Map(purchaseOrder.fields.map((field) => [field.fieldKey, field]));
}

function currentTask(
  tasks: readonly DocumentTaskSnapshot[],
): DocumentTaskSnapshot | undefined {
  return (
    tasks.find((task) => ["ready", "partial"].includes(task.state)) ??
    tasks.find((task) => task.state === "locked") ??
    tasks.at(-1)
  );
}

function progressDescription(
  purchaseOrder: DocumentPurchaseOrderSnapshot,
): string {
  if (purchaseOrder.tasks.length === 0) return "生产流程未激活";
  const completedTasks = purchaseOrder.tasks.filter((task) =>
    ["complete", "closed", "skipped"].includes(task.state),
  ).length;
  const completedFields = purchaseOrder.fields.filter((field) =>
    ["complete", "closed", "skipped"].includes(field.state),
  ).length;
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

function styleHeader(row: ExcelJS.Row): void {
  row.height = 28;
  row.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: COLORS.white }, size: 10 };
    cell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: COLORS.green },
    };
    cell.alignment = {
      horizontal: "center",
      vertical: "middle",
      wrapText: true,
    };
    cell.border = {
      bottom: { style: "thin", color: { argb: COLORS.line } },
      right: { style: "thin", color: { argb: COLORS.line } },
    };
  });
}

function styleDataSheet(sheet: ExcelJS.Worksheet): void {
  sheet.views = [{ state: "frozen", ySplit: 1 }];
  sheet.autoFilter = {
    from: "A1",
    to: sheet.getCell(1, Math.max(1, sheet.columnCount)).address,
  };
  styleHeader(sheet.getRow(1));
  for (let rowNumber = 2; rowNumber <= sheet.rowCount; rowNumber += 1) {
    const row = sheet.getRow(rowNumber);
    row.alignment = { vertical: "top", wrapText: true };
    if (rowNumber % 2 === 0) {
      row.eachCell((cell) => {
        cell.fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: COLORS.cream },
        };
      });
    }
  }
}

function addInternalSummary(
  workbook: ExcelJS.Workbook,
  input: GenerateProgressWorkbookInput,
): void {
  const sheet = workbook.addWorksheet("完整进度");
  const baseHeaders = [
    "客户代码",
    "客户名称",
    "批号",
    "PO号",
    "客款号",
    "中文款式描述",
    "原始款式描述",
    "中文颜色",
    "目的国家",
    "出货方式",
    "订单日期",
    "出厂日期",
    "订单数量",
    "PO状态",
    "当前角色",
    "当前节点",
    "当前进度",
    "最后更新",
  ];
  sheet.addRow([
    ...baseHeaders,
    ...V3_FIELDS.map((field) => `${field.column} ${field.label}`),
  ]);
  for (const purchaseOrder of input.purchaseOrders) {
    const current = currentTask(purchaseOrder.tasks);
    const values = fieldMap(purchaseOrder);
    sheet.addRow([
      purchaseOrder.customerCode,
      purchaseOrder.customerName,
      purchaseOrder.batchNumber,
      purchaseOrder.poNumber,
      purchaseOrder.customerStyle,
      purchaseOrder.descriptionZh,
      purchaseOrder.descriptionOriginal ?? "",
      purchaseOrder.colorZh,
      purchaseOrder.destinationCountry,
      purchaseOrder.freightMethodZh ??
        purchaseOrder.freightMethodOriginal ??
        "",
      purchaseOrder.orderDate,
      purchaseOrder.exFactoryDate,
      purchaseOrder.orderedQuantity,
      purchaseOrder.state,
      current?.roleKey ?? "",
      current?.stageLabel ?? "未激活",
      progressDescription(purchaseOrder),
      current?.updatedAt ?? purchaseOrder.updatedAt,
      ...V3_FIELDS.map((field) =>
        valueForWorkbook(values.get(field.key)?.value),
      ),
    ]);
  }
  sheet.columns.forEach((column, index) => {
    column.width = index < baseHeaders.length ? (index < 5 ? 16 : 20) : 15;
  });
  styleDataSheet(sheet);
}

function addInternalDetail(
  workbook: ExcelJS.Workbook,
  input: GenerateProgressWorkbookInput,
): void {
  const sheet = workbook.addWorksheet("状态明细");
  sheet.addRow([
    "客户代码",
    "批号",
    "PO号",
    "节点序号",
    "角色",
    "节点",
    "列号",
    "小状态",
    "类型",
    "当前值",
    "状态",
    "手动完成",
    "更新时间",
    "更新人",
  ]);
  const definitionByKey = new Map(V3_FIELDS.map((field) => [field.key, field]));
  const stageByKey = new Map<string, (typeof V3_STAGES)[number]>(
    V3_STAGES.map((stage) => [stage.key, stage]),
  );
  for (const purchaseOrder of input.purchaseOrders) {
    const values = fieldMap(purchaseOrder);
    for (const definition of V3_FIELDS) {
      const value = values.get(definition.key);
      const stage = stageByKey.get(definition.stageKey);
      sheet.addRow([
        purchaseOrder.customerCode,
        purchaseOrder.batchNumber,
        purchaseOrder.poNumber,
        stage?.sequence ?? "",
        stage?.roleKey ?? "",
        stage?.label ?? definition.stageKey,
        definition.column,
        definition.label,
        definition.type,
        valueForWorkbook(value?.value),
        value?.state ?? "未激活",
        value?.manuallyCompleted ? "是" : "否",
        value?.updatedAt ?? "",
        value?.updatedByName ?? "",
      ]);
    }
    for (const value of purchaseOrder.fields) {
      if (!definitionByKey.has(value.fieldKey)) {
        throw new Error(
          `Unknown workflow field in snapshot: ${value.fieldKey}`,
        );
      }
    }
  }
  sheet.columns.forEach((column, index) => {
    column.width = index === 9 ? 28 : 14;
  });
  styleDataSheet(sheet);
}

function addCustomerProgress(
  workbook: ExcelJS.Workbook,
  input: GenerateProgressWorkbookInput,
): void {
  const sheet = workbook.addWorksheet("客户进度");
  sheet.addRow([
    "Image",
    "Factory No.",
    "PO No.",
    "ITEM No.",
    "QTY",
    "Color",
    "SEA/AIR",
    "XF DATE",
    "Description",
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
  ]);
  for (const purchaseOrder of input.purchaseOrders) {
    const current = currentTask(purchaseOrder.tasks);
    sheet.addRow([
      valueForWorkbook(purchaseOrder.extraData.image),
      purchaseOrder.batchNumber,
      purchaseOrder.poNumber,
      purchaseOrder.customerStyle,
      purchaseOrder.orderedQuantity,
      purchaseOrder.colorZh,
      purchaseOrder.freightMethodZh ??
        purchaseOrder.freightMethodOriginal ??
        "",
      purchaseOrder.exFactoryDate,
      purchaseOrder.descriptionZh,
      progressDescription(purchaseOrder),
      current?.roleKey ?? "",
      current?.stageLabel ?? "未激活",
      current?.updatedAt ?? purchaseOrder.updatedAt,
      commentsSummary(purchaseOrder),
      "",
      input.batchId,
      purchaseOrder.customerId,
      purchaseOrder.id,
      purchaseOrder.currentVersion,
    ]);
  }
  const widths = [14, 14, 18, 16, 10, 14, 12, 13, 28, 32, 16, 20, 22, 36, 36];
  sheet.columns.forEach((column, index) => {
    column.width = widths[index] ?? 3;
    if (index >= 15) column.hidden = true;
  });
  styleDataSheet(sheet);
  sheet.getColumn(15).fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: COLORS.mint },
  };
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
    addInternalSummary(workbook, input);
    addInternalDetail(workbook, input);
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
