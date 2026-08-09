import type {
  DetectionResult,
  ExtractedField,
  NormalizedPurchaseOrderDraft,
  ParserFile,
  ParserValidationIssue,
  PurchaseOrderParser,
} from "../contracts.js";
import { extractExplicitPdfMasterDataFields } from "../master-data-candidates.js";
import {
  extractedField,
  fieldValue,
  normalizeDate,
  normalizeDecimal,
  normalizeInteger,
  normalizeText,
  pdfField,
  pdfMatch,
  translateColor,
  translatedFieldValue,
  translateFreight,
  validateDrafts,
} from "../parser-utils.js";
import { type PdfContent, readPdf } from "../readers/pdf-reader.js";

const CUSTOMER_CODES: Record<string, string> = {
  burton: "BURTON",
  debenhams: "DEBENHAMS",
  wallis: "WALLIS",
};

function sourceField(
  content: PdfContent,
  key: string,
  pattern: RegExp,
  normalize?: (value: string) => unknown,
  translate?: (value: string) => string | undefined,
): ExtractedField | undefined {
  const matched = pdfMatch(content, pattern);
  if (!matched) {
    return undefined;
  }
  const translated = translate?.(matched.value);
  return extractedField({
    key,
    originalValue: matched.value,
    provenance: { page: matched.line.page, sourceText: matched.line.text },
    ...(normalize ? { normalizedValue: normalize(matched.value) } : {}),
    ...(translated ? { translatedValue: translated } : {}),
  });
}

function description(content: PdfContent, style: string): string | undefined {
  const lines = content.lines.map(({ text }) => text);
  const index = lines.findIndex((line) => line.includes(style));
  if (index < 0) {
    return undefined;
  }
  const selected: string[] = [];
  const previous = lines[index - 1];
  if (
    previous &&
    previous.length <= 80 &&
    !/Reference|Description/i.test(previous)
  ) {
    selected.push(previous);
  }
  const current = lines[index] ?? "";
  const afterStyle = current
    .replace(new RegExp(`.*?${style}-?`, "i"), "")
    .replace(/^\s*/, "");
  if (afterStyle && !/\bKnitted\b|\bEAN\b/i.test(afterStyle)) {
    selected.push(afterStyle);
  }
  for (const line of lines.slice(index + 1, index + 6)) {
    if (/^\d+\s+\S+/.test(line) || /\bKnitted\b/.test(line)) {
      continue;
    }
    const cleaned = line.replace(/^\d{2,3}-\d{2,3}\s+/, "");
    if (/^\d+$/.test(cleaned) || cleaned.length > 80) {
      continue;
    }
    selected.push(cleaned);
    if (selected.length >= 4) {
      break;
    }
  }
  return selected.length > 0 ? normalizeText(selected.join(" ")) : undefined;
}

export function extractBoohooFields(content: PdfContent) {
  const fields: ExtractedField[] = [
    ...extractExplicitPdfMasterDataFields(content),
  ];
  const customer = content.lines
    .map((line) => line.text.match(/^\s*(wallis|burton|debenhams)\b/i)?.[1])
    .find((value) => value !== undefined);
  if (customer) {
    fields.push(
      extractedField({
        key: "customerCode",
        normalizedValue: CUSTOMER_CODES[customer.toLowerCase()],
        originalValue: customer,
        provenance: { page: 1, sourceText: customer },
      }),
    );
  }
  const poNumber = pdfField({
    content,
    key: "poNumber",
    pattern: /Purchase Order No\s+([A-Z0-9-]+)/i,
  });
  if (poNumber) fields.push(poNumber);
  const freight = sourceField(
    content,
    "freightMethod",
    /Freight Method\s+([^\s]+)/i,
    normalizeText,
    translateFreight,
  );
  if (freight) fields.push(freight);
  const orderDate = sourceField(
    content,
    "orderDate",
    /Date Order Placed\s+(\d{1,2}[/-]\d{1,2}[/-]\d{4})/i,
    normalizeDate,
  );
  if (orderDate) fields.push(orderDate);
  const exFactoryDate = sourceField(
    content,
    "exFactoryDate",
    /Ex Factory Date\s+(\d{1,2}[/-]\d{1,2}[/-]\d{4})/i,
    normalizeDate,
  );
  if (exFactoryDate) fields.push(exFactoryDate);
  const country = sourceField(
    content,
    "destinationCountry",
    /Destination Country\s+([A-Z]{2})/i,
    (value) => value.toUpperCase(),
  );
  if (country) fields.push(country);
  const quantity = sourceField(
    content,
    "orderedQuantity",
    /TOTAL UNITS BY COLOUR\s+TOTAL UNITS\s+([\d,]+)/i,
    normalizeInteger,
  );
  if (quantity) fields.push(quantity);
  const currency = sourceField(
    content,
    "currency",
    /All Amounts in\s+([A-Z]{3})/i,
    (value) => value.toUpperCase(),
  );
  if (currency) fields.push(currency);
  const style = content.text.match(/\b([A-Z]{2,}\d{4,})-\s*/)?.[1];
  if (style) {
    fields.push(
      extractedField({
        key: "customerStyle",
        normalizedValue: style,
        originalValue: style,
        provenance: { page: 1, sourceText: style },
      }),
    );
    const parsedDescription = description(content, style);
    if (parsedDescription) {
      fields.push(
        extractedField({
          confidence: 0.85,
          key: "descriptionOriginal",
          normalizedValue: parsedDescription,
          originalValue: parsedDescription,
          provenance: { page: 1, sourceText: parsedDescription },
        }),
      );
    }
  }
  const color = content.text.match(
    /TOTAL UNITS BY COLOUR[\s\S]*?\n(?:TOTAL NET[^\n]*\n)?([A-Za-z][A-Za-z -]+)\s+[\d,]+/i,
  )?.[1];
  if (color) {
    const translated = translateColor(color);
    fields.push(
      extractedField({
        key: "color",
        normalizedValue: normalizeText(color),
        originalValue: normalizeText(color),
        provenance: { page: content.pageCount, sourceText: color },
        ...(translated ? { translatedValue: translated } : {}),
      }),
    );
  }
  const price = content.text.match(/\bEach\s+([\d,.]+)\s+[\d,.]+/i)?.[1];
  if (price) {
    fields.push(
      extractedField({
        confidence: 0.9,
        key: "unitPrice",
        normalizedValue: normalizeDecimal(price),
        originalValue: price,
        provenance: { page: 1, sourceText: price },
      }),
    );
  }
  return fields;
}

export class BoohooPurchaseOrderParser implements PurchaseOrderParser {
  readonly key = "arcadia-po-pdf";
  readonly version = "1.0.0";
  readonly priority = 20;

  async detect(file: ParserFile): Promise<DetectionResult> {
    if (!file.originalName.toLowerCase().endsWith(".pdf")) {
      return { confidence: 0, reasons: ["Not a PDF file."] };
    }
    const content = await readPdf(file);
    const labels = [
      /boohoo\.com UK Limited/i,
      /Purchase Order No/i,
      /Date Order Placed/i,
      /TOTAL UNITS BY COLOUR/i,
    ].filter((pattern) => pattern.test(content.text)).length;
    const customer = content.lines
      .map((line) => line.text.match(/^\s*(wallis|burton|debenhams)\b/i)?.[1])
      .find((value) => value !== undefined);
    return {
      confidence: labels === 4 ? 0.99 : labels / 5,
      ...(customer
        ? { customerCode: CUSTOMER_CODES[customer.toLowerCase()] }
        : {}),
      reasons: [`Matched ${labels} of 4 Boohoo-group labels.`],
    };
  }

  async extract(file: ParserFile) {
    return extractBoohooFields(await readPdf(file));
  }

  async normalize(fields: readonly ExtractedField[]) {
    const poNumber = fieldValue<string>(fields, "poNumber");
    const color = fieldValue<string>(fields, "color");
    return [
      {
        colorOriginal: color,
        colorZh: translatedFieldValue(fields, "color"),
        currency: fieldValue(fields, "currency"),
        customerCode: fieldValue(fields, "customerCode"),
        customerStyle: fieldValue(fields, "customerStyle"),
        descriptionOriginal: fieldValue(fields, "descriptionOriginal"),
        destinationCountry: fieldValue(fields, "destinationCountry"),
        draftKey: poNumber,
        exFactoryDate: fieldValue(fields, "exFactoryDate"),
        extraData: {},
        freightMethodOriginal: fieldValue(fields, "freightMethod"),
        freightMethodZh: translatedFieldValue(fields, "freightMethod"),
        orderDate: fieldValue(fields, "orderDate"),
        orderedQuantity: fieldValue<number>(fields, "orderedQuantity"),
        poNumber,
        unitPrice: fieldValue<number>(fields, "unitPrice"),
      },
    ];
  }

  validate(
    drafts: readonly NormalizedPurchaseOrderDraft[],
  ): readonly ParserValidationIssue[] {
    return validateDrafts(drafts);
  }
}
