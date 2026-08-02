import type {
  ExtractedField,
  FieldProvenance,
  NormalizedPurchaseOrderDraft,
  ParserValidationIssue,
} from "./contracts.js";
import type { PdfContent, PdfTextLine } from "./readers/pdf-reader.js";

const FREIGHT_TRANSLATIONS: Record<string, string> = {
  air: "空运",
  ocean: "海运",
  sea: "海运",
};

const COLOR_TRANSLATIONS: Record<string, string> = {
  beige: "米色",
  black: "黑色",
  blue: "蓝色",
  brown: "棕色",
  cream: "奶油色",
  green: "绿色",
  grey: "灰色",
  gray: "灰色",
  navy: "藏青色",
  orange: "橙色",
  pink: "粉色",
  purple: "紫色",
  red: "红色",
  white: "白色",
  yellow: "黄色",
};

const MONTHS: Record<string, number> = {
  april: 4,
  august: 8,
  december: 12,
  february: 2,
  january: 1,
  july: 7,
  june: 6,
  march: 3,
  may: 5,
  november: 11,
  october: 10,
  september: 9,
};

function isoDate(year: number, month: number, day: number): string | undefined {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return undefined;
  }
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function normalizeDate(value: string): string | undefined {
  const numeric = value.trim().match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (numeric) {
    return isoDate(Number(numeric[3]), Number(numeric[2]), Number(numeric[1]));
  }
  const named = value.trim().match(/^([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})$/);
  if (!named) {
    return undefined;
  }
  const month = MONTHS[named[1]?.toLowerCase() ?? ""];
  return month ? isoDate(Number(named[3]), month, Number(named[2])) : undefined;
}

export function normalizeText(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

export function normalizeInteger(value: string): number | undefined {
  const parsed = Number.parseInt(value.replaceAll(",", ""), 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
}

export function normalizeDecimal(value: string): number | undefined {
  const parsed = Number(value.replaceAll(",", ""));
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
}

export function translateFreight(value: string): string | undefined {
  return FREIGHT_TRANSLATIONS[normalizeText(value).toLowerCase()];
}

export function translateColor(value: string): string | undefined {
  return COLOR_TRANSLATIONS[normalizeText(value).toLowerCase()];
}

export function pdfMatch(
  content: PdfContent,
  pattern: RegExp,
): { line: PdfTextLine; value: string } | undefined {
  for (const line of content.lines) {
    const match = line.text.match(pattern);
    if (match?.[1]) {
      return { line, value: normalizeText(match[1]) };
    }
  }
  return undefined;
}

export function pdfField(options: {
  confidence?: number | undefined;
  content: PdfContent;
  key: string;
  normalizedValue?: unknown;
  pattern: RegExp;
  translatedValue?: string | undefined;
}): ExtractedField | undefined {
  const matched = pdfMatch(options.content, options.pattern);
  if (!matched) {
    return undefined;
  }
  return extractedField({
    confidence: options.confidence,
    key: options.key,
    normalizedValue: options.normalizedValue,
    originalValue: matched.value,
    provenance: { page: matched.line.page, sourceText: matched.line.text },
    translatedValue: options.translatedValue,
  });
}

export function extractedField(options: {
  confidence?: number | undefined;
  groupKey?: string | undefined;
  key: string;
  normalizedValue?: unknown;
  originalValue: unknown;
  provenance: FieldProvenance;
  translatedValue?: string | undefined;
}): ExtractedField {
  return {
    confidence: options.confidence ?? 0.98,
    key: options.key,
    originalValue: options.originalValue,
    provenance: options.provenance,
    ...(options.groupKey ? { groupKey: options.groupKey } : {}),
    ...(options.normalizedValue !== undefined
      ? { normalizedValue: options.normalizedValue }
      : {}),
    ...(options.translatedValue !== undefined
      ? { translatedValue: options.translatedValue }
      : {}),
  };
}

export function fieldValue<T = string>(
  fields: readonly ExtractedField[],
  key: string,
): T | undefined {
  const field = fields.find((candidate) => candidate.key === key);
  const value = field?.normalizedValue ?? field?.originalValue;
  return value as T | undefined;
}

export function translatedFieldValue(
  fields: readonly ExtractedField[],
  key: string,
): string | undefined {
  return fields.find((candidate) => candidate.key === key)?.translatedValue;
}

const REQUIRED_FIELDS: ReadonlyArray<keyof NormalizedPurchaseOrderDraft> = [
  "customerCode",
  "poNumber",
  "customerStyle",
  "descriptionOriginal",
  "destinationCountry",
  "orderedQuantity",
  "orderDate",
  "exFactoryDate",
];

export function validateDrafts(
  drafts: readonly NormalizedPurchaseOrderDraft[],
): readonly ParserValidationIssue[] {
  if (drafts.length === 0) {
    return [
      {
        code: "NO_PURCHASE_ORDERS_FOUND",
        message: "文件中没有识别到 PO 数据。",
        severity: "error",
      },
    ];
  }
  const issues: ParserValidationIssue[] = [];
  for (const draft of drafts) {
    for (const key of REQUIRED_FIELDS) {
      if (draft[key] === undefined || draft[key] === "") {
        issues.push({
          code: "REQUIRED_FIELD_MISSING",
          draftKey: draft.draftKey,
          fieldKey: key,
          message: `必填字段 ${key} 未能可靠识别，请人工补充。`,
          severity: "error",
        });
      }
    }
    if (!draft.descriptionZh) {
      issues.push({
        code: "CHINESE_DESCRIPTION_REQUIRED",
        draftKey: draft.draftKey,
        fieldKey: "descriptionZh",
        message: "请确认或补充中文款式描述。",
        severity: "review",
      });
    }
    if (!draft.colorZh) {
      issues.push({
        code: "CHINESE_COLOR_REQUIRED",
        draftKey: draft.draftKey,
        fieldKey: "colorZh",
        message: "请确认或补充中文颜色。",
        severity: "review",
      });
    }
  }
  return issues;
}
