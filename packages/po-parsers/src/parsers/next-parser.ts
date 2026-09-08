import type {
  DetectionResult,
  ExtractedField,
  NormalizedPurchaseOrderDraft,
  ParserFile,
  ParserValidationIssue,
  PurchaseOrderParser,
} from "../contracts.js";
import { extractExplicitXlsxMasterDataFields } from "../master-data-candidates.js";
import {
  extractedField,
  fieldValue,
  isoDate,
  normalizeInteger,
  translatedFieldValue,
  translateFreight,
  validateDrafts,
} from "../parser-utils.js";
import {
  readXlsx,
  type XlsxCell,
  type XlsxContent,
  type XlsxSheet,
} from "../readers/xlsx-reader.js";

function rowCells(sheet: XlsxSheet, row: number): readonly XlsxCell[] {
  return sheet.cells
    .filter((cell) => cell.row === row)
    .sort((left, right) => left.column - right.column);
}

function rightValue(sheet: XlsxSheet, label: XlsxCell): XlsxCell | undefined {
  return rowCells(sheet, label.row).find(
    (cell) => cell.column > label.column && cell.text.length > 0,
  );
}

function fieldFromCell(
  key: string,
  groupKey: string,
  cell: XlsxCell | undefined,
  normalizedValue?: unknown,
  translatedValue?: string,
): ExtractedField | undefined {
  if (!cell) return undefined;
  return extractedField({
    groupKey,
    key,
    originalValue: cell.text,
    provenance: { cell: cell.address, sheet: "Contract Confirmation" },
    ...(normalizedValue !== undefined ? { normalizedValue } : {}),
    ...(translatedValue ? { translatedValue } : {}),
  });
}

function shanghaiYearAndMonth(value: Date): { month: number; year: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    month: "numeric",
    timeZone: "Asia/Shanghai",
    year: "numeric",
  }).formatToParts(value);
  const numberPart = (type: "month" | "year") =>
    Number(parts.find((part) => part.type === type)?.value);
  return { month: numberPart("month"), year: numberPart("year") };
}

export function inferNextExFactoryDate(
  value: string,
  submittedAt: Date,
): string | undefined {
  const match = value.trim().match(/^(\d{1,2})[/-](\d{1,2})$/);
  if (!match) return undefined;
  const day = Number(match[1]);
  const month = Number(match[2]);
  const submitted = shanghaiYearAndMonth(submittedAt);
  const year =
    submitted.month >= 9 && month <= 2 ? submitted.year + 1 : submitted.year;
  return isoDate(year, month, day);
}

export function extractNextFields(
  content: XlsxContent,
  submittedAt = new Date(),
) {
  const fields: ExtractedField[] = [];
  for (const sheet of content.sheets) {
    const itemLabels = sheet.cells.filter(
      (cell) => cell.text.trim().toLowerCase() === "item number",
    );
    for (const label of itemLabels) {
      const itemCell = rightValue(sheet, label);
      const groupKey = itemCell?.text;
      if (!groupKey) continue;
      const nextItemRow =
        itemLabels.find((candidate) => candidate.row > label.row)?.row ??
        Number.POSITIVE_INFINITY;
      const block = sheet.cells.filter(
        (cell) => cell.row >= label.row && cell.row < nextItemRow,
      );
      const descriptionLabel = block.find(
        (cell) => cell.text.trim().toLowerCase() === "item description",
      );
      const descriptionCell = descriptionLabel
        ? rightValue(sheet, descriptionLabel)
        : undefined;
      const contractHeader = block.find(
        (cell) => cell.text.trim().toLowerCase() === "contract no",
      );
      const dataRow = contractHeader
        ? rowCells(sheet, contractHeader.row + 1)
        : [];
      const headerRow = contractHeader
        ? rowCells(sheet, contractHeader.row)
        : [];
      const dataFor = (header: string) => {
        const heading = headerRow.find(
          (cell) => cell.text.trim().toLowerCase() === header.toLowerCase(),
        );
        return heading
          ? dataRow.find((cell) => cell.column === heading.column)
          : undefined;
      };
      const destination = dataFor("Destination");
      const freight = dataFor("Transport Mode");
      const quantity = dataFor("Total");
      const exFactoryDate = dataFor("Ex-Factory Date");
      const extracted = [
        fieldFromCell("customerStyle", groupKey, itemCell, groupKey),
        fieldFromCell(
          "descriptionOriginal",
          groupKey,
          descriptionCell,
          descriptionCell?.text,
        ),
        fieldFromCell("customerCode", groupKey, destination, "NEXT_UK"),
        fieldFromCell("destinationCountry", groupKey, destination, "GB"),
        fieldFromCell("poNumber", groupKey, dataFor("Contract No")),
        fieldFromCell(
          "freightMethod",
          groupKey,
          freight,
          freight?.text,
          freight ? translateFreight(freight.text) : undefined,
        ),
        fieldFromCell("exFactoryDatePartial", groupKey, exFactoryDate),
        fieldFromCell(
          "exFactoryDate",
          groupKey,
          exFactoryDate,
          exFactoryDate
            ? inferNextExFactoryDate(exFactoryDate.text, submittedAt)
            : undefined,
        ),
        fieldFromCell(
          "orderedQuantity",
          groupKey,
          quantity,
          quantity ? normalizeInteger(quantity.text) : undefined,
        ),
      ].filter((field): field is ExtractedField => field !== undefined);
      fields.push(
        ...extracted.map((field) => ({
          ...field,
          provenance: { ...field.provenance, sheet: sheet.name },
        })),
      );
    }
  }
  fields.push(...extractExplicitXlsxMasterDataFields(content));
  return fields;
}

export class NextPurchaseOrderParser implements PurchaseOrderParser {
  readonly key = "next-po-xlsx";
  readonly version = "1.0.1";
  readonly priority = 30;

  async detect(file: ParserFile): Promise<DetectionResult> {
    if (!file.originalName.toLowerCase().endsWith(".xlsx")) {
      return { confidence: 0, reasons: ["Not an XLSX file."] };
    }
    const content = await readXlsx(file);
    const text = content.sheets
      .flatMap((sheet) => sheet.cells.map((cell) => cell.text))
      .join("\n");
    const labels = [
      /Contract Confirmation Report/i,
      /Item Number/i,
      /Transport Mode/i,
      /Ex-Factory Date/i,
      /NEXT UK/i,
    ].filter((pattern) => pattern.test(text)).length;
    return {
      confidence: labels === 5 ? 0.99 : labels / 6,
      ...(labels >= 4 ? { customerCode: "NEXT_UK" } : {}),
      reasons: [`Matched ${labels} of 5 NEXT labels.`],
    };
  }

  async extract(file: ParserFile) {
    return extractNextFields(
      await readXlsx(file),
      file.submittedAt ?? new Date(),
    );
  }

  async normalize(fields: readonly ExtractedField[]) {
    const groupKeys = [
      ...new Set(
        fields.flatMap((field) =>
          field.key === "customerStyle" ? (field.groupKey ?? []) : [],
        ),
      ),
    ];
    return groupKeys.map((groupKey): NormalizedPurchaseOrderDraft => {
      const group = fields.filter((field) => field.groupKey === groupKey);
      return {
        currency: "GBP",
        customerCode: "NEXT_UK",
        customerStyle: fieldValue(group, "customerStyle"),
        descriptionOriginal: fieldValue(group, "descriptionOriginal"),
        destinationCountry: "GB",
        draftKey: groupKey,
        exFactoryDate: fieldValue(group, "exFactoryDate"),
        extraData: {
          exFactoryDatePartial: fieldValue(group, "exFactoryDatePartial"),
        },
        freightMethodOriginal: fieldValue(group, "freightMethod"),
        freightMethodZh: translatedFieldValue(group, "freightMethod"),
        orderedQuantity: fieldValue<number>(group, "orderedQuantity"),
        poNumber: fieldValue(group, "poNumber"),
      };
    });
  }

  validate(
    drafts: readonly NormalizedPurchaseOrderDraft[],
  ): readonly ParserValidationIssue[] {
    return [
      ...validateDrafts(drafts),
      ...drafts
        .filter(
          (draft) =>
            Boolean(draft.extraData.exFactoryDatePartial) &&
            !draft.exFactoryDate,
        )
        .map(
          (draft): ParserValidationIssue => ({
            code: "NEXT_DATE_INVALID",
            draftKey: draft.draftKey,
            fieldKey: "exFactoryDate",
            message: `NEXT 出厂日期 ${String(draft.extraData.exFactoryDatePartial ?? "")} 无法识别，可导入后补充。`,
            severity: "warning",
          }),
        ),
    ];
  }
}
