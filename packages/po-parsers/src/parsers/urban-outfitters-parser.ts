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
  translateColor,
  translatedFieldValue,
  translateFreight,
  validateDrafts,
} from "../parser-utils.js";
import { type PdfContent, readPdf } from "../readers/pdf-reader.js";

function capture(content: PdfContent, pattern: RegExp): string | undefined {
  return content.text.match(pattern)?.[1];
}

function add(
  fields: ExtractedField[],
  key: string,
  value: string | undefined,
  normalized?: unknown,
  translated?: string,
) {
  if (!value) return;
  fields.push(
    extractedField({
      key,
      originalValue: normalizeText(value),
      provenance: { page: 1, sourceText: normalizeText(value) },
      ...(normalized !== undefined ? { normalizedValue: normalized } : {}),
      ...(translated ? { translatedValue: translated } : {}),
    }),
  );
}

const URBAN_CONSIGNEE_CONFIDENCE = 0.9;

function stripAdjacentMetadata(value: string): string {
  return normalizeText(
    value.split(
      /\s+(?:Season|Booking\s+PO#?|Channel|Pre-Ticket|VAT\s+Code)\s*:/i,
    )[0] ?? "",
  );
}

function extractUrbanConsigneeFields(
  content: PdfContent,
): readonly ExtractedField[] {
  const shipToIndex = content.lines.findIndex((line) =>
    /\bShip To\s*:/i.test(line.text),
  );
  if (shipToIndex < 0) return [];
  const shipTo = content.lines[shipToIndex];
  if (!shipTo) return [];
  const block = content.lines
    .slice(shipToIndex + 1)
    .filter((line) => line.page === shipTo.page)
    .slice(0, 10);
  const nameIndex = block.findIndex((line) =>
    /\bURBN\b.+?\bFULFIL(?:L)?MENT CENTER\b/i.test(line.text),
  );
  if (nameIndex < 0) return [];
  const nameLine = block[nameIndex];
  if (!nameLine) return [];
  const legalName = stripAdjacentMetadata(
    nameLine.text.match(/\b(URBN\b.+?\bFULFIL(?:L)?MENT CENTER)\b/i)?.[1] ?? "",
  );
  const followingLines = block.slice(nameIndex + 1);
  const addressLines: typeof followingLines = [];
  for (const line of followingLines) {
    if (
      /^(?:Row\s+Vendor\s+Ticket\s+Extended|Pack Type\s+Vendor Style\s+Item Number)/i.test(
        line.text,
      )
    ) {
      break;
    }
    const cleaned = stripAdjacentMetadata(line.text);
    if (!cleaned || /^URBN REVISION$/i.test(cleaned)) continue;
    addressLines.push({ ...line, text: cleaned });
  }
  if (!legalName || addressLines.length === 0) return [];
  const address = addressLines.map((line) => line.text).join("\n");
  const countryCode = addressLines
    .at(-1)
    ?.text.match(/(?:,|\s)([A-Z]{2})$/)?.[1];
  const groupKey = `master:urban-ship-to:page-${shipTo.page}`;
  const fields: ExtractedField[] = [
    extractedField({
      confidence: URBAN_CONSIGNEE_CONFIDENCE,
      groupKey,
      key: "consigneeLegalName",
      normalizedValue: legalName,
      originalValue: legalName,
      provenance: { page: nameLine.page, sourceText: nameLine.text },
    }),
    extractedField({
      confidence: URBAN_CONSIGNEE_CONFIDENCE,
      groupKey,
      key: "consigneeAddress",
      normalizedValue: address,
      originalValue: address,
      provenance: {
        page: shipTo.page,
        sourceText: addressLines.map((line) => line.text).join(" | "),
      },
    }),
  ];
  if (countryCode) {
    fields.push(
      extractedField({
        confidence: URBAN_CONSIGNEE_CONFIDENCE,
        groupKey,
        key: "consigneeCountryCode",
        normalizedValue: countryCode,
        originalValue: countryCode,
        provenance: {
          page: addressLines.at(-1)?.page,
          sourceText: addressLines.at(-1)?.text,
        },
      }),
    );
  }
  return fields;
}

export function extractUrbanOutfittersFields(content: PdfContent) {
  const fields: ExtractedField[] = [
    ...extractExplicitPdfMasterDataFields(content),
    ...extractUrbanConsigneeFields(content),
  ];
  add(fields, "customerCode", "Urban Outfitters", "URBAN_OUTFITTERS");
  add(
    fields,
    "poNumber",
    capture(content, /Purchase Order #:\s*([A-Z0-9-]+)/i),
  );
  const orderDate = capture(
    content,
    /Order date\s*:\s*([A-Za-z]+\s+\d{1,2},\s+\d{4})/i,
  );
  add(fields, "orderDate", orderDate, orderDate && normalizeDate(orderDate));
  const exFactoryDate = capture(
    content,
    /Ship date\s*:\s*([A-Za-z]+\s+\d{1,2},\s+\d{4})/i,
  );
  add(
    fields,
    "exFactoryDate",
    exFactoryDate,
    exFactoryDate && normalizeDate(exFactoryDate),
  );
  const freight = capture(content, /Ship via\s*:\s*([A-Z]+)/i);
  add(
    fields,
    "freightMethod",
    freight,
    freight && normalizeText(freight),
    freight ? translateFreight(freight) : undefined,
  );
  add(fields, "destinationCountry", "GB", "GB");
  const tableLine = content.lines.find((line) =>
    /^\s*1\s+\S+\s+\S+\s+\S+/.test(line.text),
  )?.text;
  const parts = tableLine?.split(/\s+/) ?? [];
  add(fields, "customerStyle", parts[2]);
  add(
    fields,
    "color",
    parts[4],
    parts[4],
    parts[4] ? translateColor(parts[4]) : undefined,
  );
  const headerIndex = content.lines.findIndex((line) =>
    /Pack Type\s+Vendor Style\s+Item Number/i.test(line.text),
  );
  const description = content.lines
    .slice(headerIndex + 1)
    .find(
      (line) =>
        !/^\s*\d+\s+/.test(line.text) &&
        !/^No\s+Color\s+Color\s+Cost$/i.test(line.text) &&
        line.text.length > 3,
    )?.text;
  add(fields, "descriptionOriginal", description, description);
  const quantity = capture(content, /Totals\s*:\s*([\d,]+)/i);
  add(
    fields,
    "orderedQuantity",
    quantity,
    quantity && normalizeInteger(quantity),
  );
  const currency = capture(content, /Currency\s*:\s*([A-Z]{3})/i);
  add(fields, "currency", currency, currency?.toUpperCase());
  const price = tableLine?.match(/\s([\d,.]+)\s+[\d,.]+$/)?.[1];
  add(fields, "unitPrice", price, price && normalizeDecimal(price));
  const address = content.lines
    .filter((line) =>
      /URBN PETERBOROUGH|UNIT 3, FORLI|ALWALTON HILL|PETERBOROUGH/.test(
        line.text,
      ),
    )
    .map((line) => line.text)
    .join("\n");
  add(fields, "destinationAddress", address || undefined, address || undefined);
  return fields;
}

export class UrbanOutfittersPurchaseOrderParser implements PurchaseOrderParser {
  readonly key = "urban-outfitters-po-pdf";
  readonly version = "1.0.1";
  readonly priority = 20;

  async detect(file: ParserFile): Promise<DetectionResult> {
    if (!file.originalName.toLowerCase().endsWith(".pdf")) {
      return { confidence: 0, reasons: ["Not a PDF file."] };
    }
    const content = await readPdf(file);
    const labels = [
      /Purchase Order #:/i,
      /URBAN EU|URBAN OUTFITTERS/i,
      /Vendor Style\s+Item Number/i,
      /Ship via\s*:/i,
    ].filter((pattern) => pattern.test(content.text)).length;
    return {
      confidence: labels === 4 ? 0.99 : labels / 5,
      ...(labels >= 3 ? { customerCode: "URBAN_OUTFITTERS" } : {}),
      reasons: [`Matched ${labels} of 4 Urban Outfitters labels.`],
    };
  }

  async extract(file: ParserFile) {
    return extractUrbanOutfittersFields(await readPdf(file));
  }

  async normalize(fields: readonly ExtractedField[]) {
    const poNumber = fieldValue<string>(fields, "poNumber");
    return [
      {
        colorOriginal: fieldValue(fields, "color"),
        colorZh: translatedFieldValue(fields, "color"),
        currency: fieldValue(fields, "currency"),
        customerCode: "URBAN_OUTFITTERS",
        customerStyle: fieldValue(fields, "customerStyle"),
        descriptionOriginal: fieldValue(fields, "descriptionOriginal"),
        destinationAddress: fieldValue(fields, "destinationAddress"),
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
