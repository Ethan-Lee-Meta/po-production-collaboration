import type {
  DetectionResult,
  ExtractedField,
  MasterDataCandidateDraft,
  MasterDataCandidateRole,
} from "./contracts.js";
import { extractedField, normalizeText } from "./parser-utils.js";
import type { PdfContent } from "./readers/pdf-reader.js";
import type {
  XlsxCell,
  XlsxContent,
  XlsxSheet,
} from "./readers/xlsx-reader.js";

const MINIMUM_FIELD_CONFIDENCE = 0.75;

type CandidateField =
  | "legalName"
  | "address"
  | "countryCode"
  | "contactName"
  | "contactEmail"
  | "contactPhone"
  | "registrationNumber"
  | "taxNumber"
  | "defaultCurrency"
  | "defaultIncoterm"
  | "defaultPaymentTerms";

interface SemanticField {
  field: CandidateField;
  role: MasterDataCandidateRole;
}

const SEMANTIC_FIELDS: Readonly<Record<string, SemanticField>> = {
  billToAddress: { field: "address", role: "customer" },
  billToContactEmail: { field: "contactEmail", role: "customer" },
  billToContactName: { field: "contactName", role: "customer" },
  billToContactPhone: { field: "contactPhone", role: "customer" },
  billToCountryCode: { field: "countryCode", role: "customer" },
  billToDefaultCurrency: { field: "defaultCurrency", role: "customer" },
  billToDefaultIncoterm: { field: "defaultIncoterm", role: "customer" },
  billToDefaultPaymentTerms: {
    field: "defaultPaymentTerms",
    role: "customer",
  },
  billToLegalName: { field: "legalName", role: "customer" },
  billToRegistrationNumber: {
    field: "registrationNumber",
    role: "customer",
  },
  billToTaxNumber: { field: "taxNumber", role: "customer" },
  customerAddress: { field: "address", role: "customer" },
  customerContactEmail: { field: "contactEmail", role: "customer" },
  customerContactName: { field: "contactName", role: "customer" },
  customerContactPhone: { field: "contactPhone", role: "customer" },
  customerCountryCode: { field: "countryCode", role: "customer" },
  customerLegalName: { field: "legalName", role: "customer" },
  customerRegistrationNumber: {
    field: "registrationNumber",
    role: "customer",
  },
  customerTaxNumber: { field: "taxNumber", role: "customer" },
  consigneeAddress: { field: "address", role: "consignee" },
  consigneeContactEmail: { field: "contactEmail", role: "consignee" },
  consigneeContactName: { field: "contactName", role: "consignee" },
  consigneeContactPhone: { field: "contactPhone", role: "consignee" },
  consigneeCountryCode: { field: "countryCode", role: "consignee" },
  consigneeLegalName: { field: "legalName", role: "consignee" },
  consigneeRegistrationNumber: {
    field: "registrationNumber",
    role: "consignee",
  },
  consigneeTaxNumber: { field: "taxNumber", role: "consignee" },
  notifyPartyAddress: { field: "address", role: "notify_party" },
  notifyPartyContactEmail: {
    field: "contactEmail",
    role: "notify_party",
  },
  notifyPartyContactName: { field: "contactName", role: "notify_party" },
  notifyPartyContactPhone: {
    field: "contactPhone",
    role: "notify_party",
  },
  notifyPartyCountryCode: { field: "countryCode", role: "notify_party" },
  notifyPartyLegalName: { field: "legalName", role: "notify_party" },
  notifyPartyRegistrationNumber: {
    field: "registrationNumber",
    role: "notify_party",
  },
  notifyPartyTaxNumber: { field: "taxNumber", role: "notify_party" },
};

const EXPLICIT_LABELS: ReadonlyArray<{
  key: keyof typeof SEMANTIC_FIELDS;
  labels: readonly string[];
}> = [
  {
    key: "billToLegalName",
    labels: ["bill to", "bill to legal name", "invoice to", "invoice name"],
  },
  {
    key: "billToAddress",
    labels: ["bill to address", "billing address", "invoice address"],
  },
  {
    key: "billToCountryCode",
    labels: ["bill to country", "bill to country code", "invoice country"],
  },
  {
    key: "billToTaxNumber",
    labels: ["bill to tax number", "bill to vat number", "invoice vat number"],
  },
  {
    key: "billToRegistrationNumber",
    labels: ["bill to registration number", "invoice company number"],
  },
  {
    key: "billToContactName",
    labels: ["bill to contact", "invoice contact"],
  },
  {
    key: "billToContactEmail",
    labels: ["bill to email", "invoice email"],
  },
  {
    key: "billToContactPhone",
    labels: ["bill to phone", "invoice phone"],
  },
  {
    key: "consigneeLegalName",
    labels: ["consignee", "consignee name", "ship to", "ship to name"],
  },
  {
    key: "consigneeAddress",
    labels: ["consignee address", "ship to address", "delivery address"],
  },
  {
    key: "consigneeCountryCode",
    labels: ["consignee country", "consignee country code", "ship to country"],
  },
  {
    key: "consigneeTaxNumber",
    labels: ["consignee tax number", "consignee vat number"],
  },
  {
    key: "consigneeContactName",
    labels: ["consignee contact", "ship to contact"],
  },
  {
    key: "consigneeContactEmail",
    labels: ["consignee email", "ship to email"],
  },
  {
    key: "consigneeContactPhone",
    labels: ["consignee phone", "ship to phone"],
  },
  {
    key: "notifyPartyLegalName",
    labels: ["notify party", "notify party name"],
  },
  { key: "notifyPartyAddress", labels: ["notify party address"] },
  {
    key: "notifyPartyCountryCode",
    labels: ["notify party country", "notify party country code"],
  },
  {
    key: "notifyPartyContactName",
    labels: ["notify party contact"],
  },
  {
    key: "notifyPartyContactEmail",
    labels: ["notify party email"],
  },
  {
    key: "notifyPartyContactPhone",
    labels: ["notify party phone"],
  },
];

function normalizedLabel(value: string): string {
  return normalizeText(value)
    .replace(/[：:]$/, "")
    .trim()
    .toLowerCase();
}

function normalizedMasterValue(key: string, value: string): string {
  const text = normalizeText(value);
  return /CountryCode$|DefaultCurrency$|DefaultIncoterm$/.test(key)
    ? text.toUpperCase()
    : text;
}

function beginsWithNestedLabel(value: string): boolean {
  const nested = normalizeText(value).match(/^([^：:]{1,48})[：:]\s*\S/);
  if (!nested?.[1]) return false;
  const label = nested[1].trim();
  return (
    label.split(/\s+/).length <= 6 &&
    /^[\p{L}\p{N}][\p{L}\p{N}\s#&/().-]*$/u.test(label)
  );
}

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

export function extractExplicitXlsxMasterDataFields(
  content: XlsxContent,
): readonly ExtractedField[] {
  const fields: ExtractedField[] = [];
  for (const sheet of content.sheets) {
    const groupKey = `master:${sheet.name}`;
    for (const definition of EXPLICIT_LABELS) {
      const label = sheet.cells.find((cell) =>
        definition.labels.includes(normalizedLabel(cell.text)),
      );
      const value = label ? rightValue(sheet, label) : undefined;
      if (!label || !value) continue;
      fields.push(
        extractedField({
          groupKey,
          key: definition.key,
          normalizedValue: normalizedMasterValue(definition.key, value.text),
          originalValue: value.text,
          provenance: {
            cell: value.address,
            sheet: sheet.name,
            sourceText: `${label.text}: ${value.text}`,
          },
        }),
      );
    }
  }
  return fields;
}

export function extractExplicitPdfMasterDataFields(
  content: PdfContent,
): readonly ExtractedField[] {
  const fields: ExtractedField[] = [];
  for (const line of content.lines) {
    const separator = line.text.match(/^(.+?)[：:]\s*(.+)$/);
    if (!separator?.[1] || !separator[2]) continue;
    const label = normalizedLabel(separator[1]);
    const definition = EXPLICIT_LABELS.find(({ labels }) =>
      labels.includes(label),
    );
    if (!definition || beginsWithNestedLabel(separator[2])) continue;
    fields.push(
      extractedField({
        groupKey: `master:page-${line.page}`,
        key: definition.key,
        normalizedValue: normalizedMasterValue(definition.key, separator[2]),
        originalValue: separator[2],
        provenance: { page: line.page, sourceText: line.text },
      }),
    );
  }
  return fields;
}

function hasProvenance(field: ExtractedField): boolean {
  const { provenance } = field;
  return Boolean(
    provenance.page ||
      provenance.sheet ||
      provenance.cell ||
      provenance.sourceText,
  );
}

function normalizedText(value: unknown): string | null | undefined {
  if (value === null) return null;
  if (typeof value !== "string") return undefined;
  const text = value.trim().replace(/\s+/g, " ");
  return text || undefined;
}

function candidateValue(field: ExtractedField): string | null | undefined {
  return normalizedText(field.normalizedValue ?? field.originalValue);
}

function normalizedReference(value: unknown): string | undefined {
  return typeof value === "string"
    ? normalizedText(value)?.toUpperCase()
    : undefined;
}

export function extractMasterDataCandidates(
  fields: readonly ExtractedField[],
  detection: DetectionResult,
): readonly MasterDataCandidateDraft[] {
  const eligible = fields.flatMap((field) => {
    const semantic = SEMANTIC_FIELDS[field.key];
    if (
      !semantic ||
      field.confidence < MINIMUM_FIELD_CONFIDENCE ||
      !hasProvenance(field)
    ) {
      return [];
    }
    const value = candidateValue(field);
    return value === undefined ? [] : [{ field, semantic, value }];
  });
  const groupKeys = [
    ...new Set(
      eligible.map(
        ({ field, semantic }) =>
          `${semantic.role}\u0000${field.groupKey ?? "master"}`,
      ),
    ),
  ];

  return groupKeys.flatMap((candidateGroup): MasterDataCandidateDraft[] => {
    const [role, groupKey] = candidateGroup.split("\u0000") as [
      MasterDataCandidateRole,
      string,
    ];
    const selected = eligible.filter(
      ({ field, semantic }) =>
        semantic.role === role && (field.groupKey ?? "master") === groupKey,
    );
    const proposedData = Object.fromEntries(
      selected.map(({ semantic, value }) => [semantic.field, value]),
    );
    if (Object.keys(proposedData).length === 0) return [];
    const groupCustomerCode = fields.find(
      (field) =>
        field.key === "customerCode" &&
        (field.groupKey ?? "master") === groupKey,
    );
    const customerCode =
      normalizedReference(
        groupCustomerCode?.normalizedValue ?? groupCustomerCode?.originalValue,
      ) ?? normalizedReference(detection.customerCode);
    const legalName = proposedData.legalName;
    const customerReferences = [customerCode, legalName]
      .filter((value): value is string => typeof value === "string")
      .filter((value, index, values) => values.indexOf(value) === index);
    return [
      {
        ...(customerCode ? { customerCode } : {}),
        confidence: Math.min(...selected.map(({ field }) => field.confidence)),
        customerReferences,
        fieldSources: selected.map(({ field, semantic }) => ({
          confidence: field.confidence,
          key: semantic.field,
          ...field.provenance,
        })),
        matchEvidence: {
          detectionCustomerCode: detection.customerCode ?? null,
          detectionConfidence: detection.confidence,
          groupKey,
          semanticKeys: selected.map(({ field }) => field.key),
        },
        proposedData,
        role,
      },
    ];
  });
}
