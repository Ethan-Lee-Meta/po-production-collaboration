import type {
  DetectionResult,
  ExtractedField,
  NormalizedPurchaseOrderDraft,
  ParserFile,
  ParserValidationIssue,
  PurchaseOrderParser,
} from "../contracts.js";
import {
  extractedField,
  fieldValue,
  normalizeDate,
  normalizeDecimal,
  normalizeInteger,
  normalizeText,
  translateColor,
  translatedFieldValue,
  translateFreight,
  validateDrafts,
} from "../parser-utils.js";
import { type PdfContent, readPdf } from "../readers/pdf-reader.js";

function add(
  fields: ExtractedField[],
  key: string,
  value: string | undefined,
  options: {
    normalized?: unknown;
    page?: number;
    translated?: string | undefined;
  } = {},
) {
  if (!value) return;
  fields.push(
    extractedField({
      key,
      originalValue: value,
      provenance: { page: options.page ?? 1, sourceText: value },
      ...(options.normalized !== undefined
        ? { normalizedValue: options.normalized }
        : {}),
      ...(options.translated ? { translatedValue: options.translated } : {}),
    }),
  );
}

export function extractJadedFields(content: PdfContent) {
  const fields: ExtractedField[] = [];
  add(fields, "customerCode", "Jaded London", { normalized: "JADED_LONDON" });
  const header = content.text.match(
    /Created Date\s+Ex Factory Date\s+Ref[^\n]*\n(\d{1,2}[/-]\d{1,2}[/-]\d{4})\s+(\d{1,2}[/-]\d{1,2}[/-]\d{4})\s+([A-Z0-9-]+)/i,
  );
  add(fields, "orderDate", header?.[1], {
    normalized: header?.[1] ? normalizeDate(header[1]) : undefined,
  });
  add(fields, "exFactoryDate", header?.[2], {
    normalized: header?.[2] ? normalizeDate(header[2]) : undefined,
  });
  add(fields, "poNumber", header?.[3]);
  const freight = content.text.match(/Transport Method:\s*([^\n]+)/i)?.[1];
  add(fields, "freightMethod", freight, {
    normalized: freight ? normalizeText(freight) : undefined,
    translated: freight ? translateFreight(freight) : undefined,
  });
  const item = content.text.match(
    /\b([A-Z0-9]+)_[A-Z0-9]+\s+\d{10,14}\s+(.+?)(?:\s+-)?\s+(?:XXS|XS|S|M|L|XL|XXL|XXXL|OS)\s+\d+\s+([\d,.]+)\s+[\d,.]+/i,
  );
  const itemDescription = item?.[2]
    ? normalizeText(item[2]).replace(
        /\s*-\s*(?:XXS|XS|S|M|L|XL|XXL|XXXL|OS)$/i,
        "",
      )
    : undefined;
  add(fields, "customerStyle", item?.[1]);
  add(fields, "descriptionOriginal", itemDescription, {
    normalized: itemDescription,
  });
  const quantity = content.text.match(/Total Unit Qty:\s*([\d,]+)/i)?.[1];
  add(fields, "orderedQuantity", quantity, {
    normalized: quantity ? normalizeInteger(quantity) : undefined,
  });
  const currency = content.text.match(/Tax Invoice Total \(([A-Z]{3})\)/i)?.[1];
  add(fields, "currency", currency, { normalized: currency?.toUpperCase() });
  add(fields, "unitPrice", item?.[3], {
    normalized: item?.[3] ? normalizeDecimal(item[3]) : undefined,
  });
  const color = itemDescription
    ?.split(/\s+/)
    .find((token) => translateColor(token) !== undefined);
  add(fields, "color", color, {
    normalized: color,
    translated: color ? translateColor(color) : undefined,
  });
  add(fields, "destinationCountry", "United Kingdom", { normalized: "GB" });
  return fields;
}

export class JadedLondonPurchaseOrderParser implements PurchaseOrderParser {
  readonly key = "jaded-london-po-pdf";
  readonly version = "1.0.0";
  readonly priority = 20;

  async detect(file: ParserFile): Promise<DetectionResult> {
    if (!file.originalName.toLowerCase().endsWith(".pdf")) {
      return { confidence: 0, reasons: ["Not a PDF file."] };
    }
    const content = await readPdf(file);
    const labels = [
      /Jaded London/i,
      /Created Date\s+Ex Factory Date\s+Ref/i,
      /Total Unit Qty/i,
      /\bSKUs\b.*Product Description/i,
    ].filter((pattern) => pattern.test(content.text)).length;
    return {
      confidence: labels === 4 ? 0.99 : labels / 5,
      reasons: [`Matched ${labels} of 4 Jaded London labels.`],
    };
  }

  async extract(file: ParserFile) {
    return extractJadedFields(await readPdf(file));
  }

  async normalize(fields: readonly ExtractedField[]) {
    const poNumber = fieldValue<string>(fields, "poNumber");
    return [
      {
        colorOriginal: fieldValue(fields, "color"),
        colorZh: translatedFieldValue(fields, "color"),
        currency: fieldValue(fields, "currency"),
        customerCode: "JADED_LONDON",
        customerStyle: fieldValue(fields, "customerStyle"),
        descriptionOriginal: fieldValue(fields, "descriptionOriginal"),
        destinationCountry: "GB",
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
