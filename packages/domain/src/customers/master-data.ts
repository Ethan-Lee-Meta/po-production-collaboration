import { createHash } from "node:crypto";

export const CUSTOMER_CANDIDATE_FIELDS = [
  "legalName",
  "address",
  "countryCode",
  "contactName",
  "contactEmail",
  "contactPhone",
  "registrationNumber",
  "taxNumber",
  "defaultCurrency",
  "defaultIncoterm",
  "defaultPaymentTerms",
] as const;

export type CustomerCandidateField = (typeof CUSTOMER_CANDIDATE_FIELDS)[number];

export type CustomerCandidateData = Partial<
  Record<CustomerCandidateField, string | null | undefined>
>;

export interface CustomerMasterCompletenessInput {
  customerName: string;
  defaultCurrency: string | null;
  billTo?: CustomerCandidateData | null;
  consignee?: CustomerCandidateData | null;
}

function normalizedText(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

function normalizedValue(
  key: CustomerCandidateField,
  value: string | null,
): string | null {
  if (value === null) return null;
  const text = normalizedText(value);
  if (!text) return null;
  if (["countryCode", "defaultCurrency", "defaultIncoterm"].includes(key)) {
    return text.toUpperCase();
  }
  if (key === "contactEmail") return text.toLowerCase();
  return text;
}

export function sanitizeCustomerCandidateData(
  input: Record<string, unknown>,
): CustomerCandidateData {
  const result: CustomerCandidateData = {};
  for (const key of CUSTOMER_CANDIDATE_FIELDS) {
    const value = input[key];
    if (value !== null && typeof value !== "string") continue;
    if (value === undefined) continue;
    result[key] = normalizedValue(key, value);
  }
  return result;
}

function canonicalCandidateData(data: CustomerCandidateData): string {
  return JSON.stringify(
    Object.fromEntries(
      CUSTOMER_CANDIDATE_FIELDS.flatMap((key) => {
        if (!(key in data)) return [];
        const value = data[key];
        return [[key, typeof value === "string" ? value.toLowerCase() : value]];
      }),
    ),
  );
}

export function customerCandidateDeduplicationKey(input: {
  customerId: string | null;
  customerCode: string | null;
  role: "customer" | "consignee" | "notify_party";
  data: CustomerCandidateData;
}): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        customer: input.customerId ?? input.customerCode?.toUpperCase() ?? null,
        data: canonicalCandidateData(input.data),
        role: input.role,
      }),
    )
    .digest("hex");
}

export function customerCandidateDiff(
  current: CustomerCandidateData,
  proposed: CustomerCandidateData,
): Partial<
  Record<
    CustomerCandidateField,
    { current: string | null; proposed: string | null }
  >
> {
  const result: Partial<
    Record<
      CustomerCandidateField,
      { current: string | null; proposed: string | null }
    >
  > = {};
  const normalizedCurrent = sanitizeCustomerCandidateData(current);
  const normalizedProposed = sanitizeCustomerCandidateData(proposed);
  for (const key of CUSTOMER_CANDIDATE_FIELDS) {
    if (!(key in normalizedProposed)) continue;
    const currentValue = normalizedCurrent[key] ?? null;
    const proposedValue = normalizedProposed[key] ?? null;
    const comparableCurrent = currentValue?.toLocaleLowerCase() ?? null;
    const comparableProposed = proposedValue?.toLocaleLowerCase() ?? null;
    if (comparableCurrent !== comparableProposed) {
      result[key] = { current: currentValue, proposed: proposedValue };
    }
  }
  return result;
}

export function customerMasterCompleteness(
  input: CustomerMasterCompletenessInput,
): { missing: string[]; score: number } {
  const checks = [
    ["customer.name", input.customerName],
    ["customer.defaultCurrency", input.defaultCurrency],
    ["billTo.legalName", input.billTo?.legalName],
    ["billTo.address", input.billTo?.address],
    ["billTo.countryCode", input.billTo?.countryCode],
    ["consignee.legalName", input.consignee?.legalName],
    ["consignee.address", input.consignee?.address],
    ["consignee.countryCode", input.consignee?.countryCode],
  ] as const;
  const missing = checks
    .filter(([, value]) => !value || !String(value).trim())
    .map(([key]) => key);
  return {
    missing,
    score: Math.round(((checks.length - missing.length) / checks.length) * 100),
  };
}
