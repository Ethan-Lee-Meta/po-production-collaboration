export type BusinessDocumentTemplateKey =
  | "commercial-invoice-v1"
  | "packing-list-v1"
  | "customs-invoice-v1"
  | "yarn-calculation-v1"
  | "source-archive-v1";

export interface BusinessPackingLine {
  cartonFrom: number;
  cartonTo: number;
  quantity: number;
}

export interface BusinessYarnLine {
  color: string;
  composition: string;
  consumptionPerUnit: string;
  count: string;
  name: string;
  unit: "kg" | "g" | "lb";
  wastagePercent: string;
}

export interface BusinessPurchaseOrderDocumentData {
  cartonCount?: number | null;
  companyProfileId?: string | null;
  consigneeProfileId?: string | null;
  countryOfOrigin?: string | null;
  currency?: string | null;
  customerProfileId?: string | null;
  customsCurrency?: string | null;
  customsDescription?: string | null;
  customsUnitPrice?: string | null;
  grossWeightKg?: string | null;
  hsCode?: string | null;
  incoterm?: string | null;
  netWeightKg?: string | null;
  notifyPartyProfileId?: string | null;
  packingLines?: readonly BusinessPackingLine[];
  packingVarianceReason?: string | null;
  unitPrice?: string | null;
  yarnLines?: readonly BusinessYarnLine[];
}

export interface CustomerProfileSelectionDefaults {
  consigneeProfileId?: string | null;
  customerProfileId?: string | null;
  notifyPartyProfileId?: string | null;
}

export function applyCustomerProfileSelectionDefaults<
  T extends CustomerProfileSelectionDefaults,
>(data: T, defaults: CustomerProfileSelectionDefaults): T {
  return {
    ...data,
    consigneeProfileId:
      data.consigneeProfileId ?? defaults.consigneeProfileId ?? null,
    customerProfileId:
      data.customerProfileId ?? defaults.customerProfileId ?? null,
    notifyPartyProfileId:
      data.notifyPartyProfileId ?? defaults.notifyPartyProfileId ?? null,
  };
}

export interface BusinessDocumentPurchaseOrder {
  customerId: string;
  destinationCountry: string;
  documentData: BusinessPurchaseOrderDocumentData;
  id: string;
  orderedQuantity: number;
  state: string;
}

export type BusinessDocumentPreflightIssueCode =
  | "NO_SELECTION"
  | "MIXED_CUSTOMERS"
  | "PO_STATE_NOT_ALLOWED"
  | "MISSING_REQUIRED_FIELD"
  | "GROUPING_FIELD_MISMATCH"
  | "PACKING_QUANTITY_MISMATCH"
  | "INVALID_WEIGHT"
  | "YARN_UNIT_MISMATCH"
  | "MISSING_SOURCE_FILE"
  | "ARCHIVE_SIZE_LIMIT";

export interface BusinessDocumentPreflightIssue {
  code: BusinessDocumentPreflightIssueCode;
  field?: string;
  message: string;
  poIds: readonly string[];
}

export interface BusinessDocumentPreflightResult {
  issues: readonly BusinessDocumentPreflightIssue[];
  ready: boolean;
}

const SCALE_DIGITS = 6;
const SCALE = 10n ** BigInt(SCALE_DIGITS);
const DECIMAL_PATTERN = /^(\d+)(?:\.(\d+))?$/;

function parseFixed(value: string): bigint {
  const match = DECIMAL_PATTERN.exec(value.trim());
  if (!match?.[1]) throw new Error(`Invalid decimal value: ${value}`);
  const fraction = (match[2] ?? "").padEnd(SCALE_DIGITS, "0");
  if (fraction.length > SCALE_DIGITS) {
    throw new Error(`Decimal value has more than ${SCALE_DIGITS} places`);
  }
  return BigInt(match[1]) * SCALE + BigInt(fraction || "0");
}

function formatFixed(value: bigint): string {
  const whole = value / SCALE;
  const fraction = (value % SCALE)
    .toString()
    .padStart(SCALE_DIGITS, "0")
    .replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole.toString();
}

function divideRounded(numerator: bigint, denominator: bigint): bigint {
  return (numerator + denominator / 2n) / denominator;
}

export function calculateLineAmount(
  quantity: number,
  unitPrice: string,
): string {
  if (!Number.isSafeInteger(quantity) || quantity < 0) {
    throw new Error("Quantity must be a nonnegative safe integer");
  }
  return formatFixed(BigInt(quantity) * parseFixed(unitPrice));
}

export function calculateYarnRequirement(
  quantity: number,
  consumptionPerUnit: string,
  wastagePercent: string,
): string {
  if (!Number.isSafeInteger(quantity) || quantity < 0) {
    throw new Error("Quantity must be a nonnegative safe integer");
  }
  const consumption = parseFixed(consumptionPerUnit);
  const wastage = parseFixed(wastagePercent);
  const hundred = 100n * SCALE;
  return formatFixed(
    divideRounded(
      BigInt(quantity) * consumption * (hundred + wastage),
      hundred,
    ),
  );
}

function missing(value: unknown): boolean {
  return (
    value === null ||
    value === undefined ||
    (typeof value === "string" && value.trim() === "") ||
    (Array.isArray(value) && value.length === 0)
  );
}

function addMissingIssues(
  issues: BusinessDocumentPreflightIssue[],
  purchaseOrders: readonly BusinessDocumentPurchaseOrder[],
  fields: readonly (keyof BusinessPurchaseOrderDocumentData)[],
): void {
  for (const field of fields) {
    const poIds = purchaseOrders
      .filter(({ documentData }) => missing(documentData[field]))
      .map(({ id }) => id);
    if (poIds.length > 0) {
      issues.push({
        code: "MISSING_REQUIRED_FIELD",
        field,
        message: `缺少 ${field}`,
        poIds,
      });
    }
  }
}

function addGroupingIssues(
  issues: BusinessDocumentPreflightIssue[],
  purchaseOrders: readonly BusinessDocumentPurchaseOrder[],
  fields: readonly (keyof BusinessPurchaseOrderDocumentData)[],
): void {
  for (const field of fields) {
    const values = purchaseOrders.map(
      ({ documentData }) => documentData[field],
    );
    if (values.some(missing)) continue;
    const first = JSON.stringify(values[0]);
    const mismatched = purchaseOrders
      .filter((_, index) => JSON.stringify(values[index]) !== first)
      .map(({ id }) => id);
    if (mismatched.length > 0) {
      issues.push({
        code: "GROUPING_FIELD_MISMATCH",
        field,
        message: `${field} 不一致，不能合并生成`,
        poIds: mismatched,
      });
    }
  }
}

function packingIssues(
  purchaseOrders: readonly BusinessDocumentPurchaseOrder[],
): BusinessDocumentPreflightIssue[] {
  const issues: BusinessDocumentPreflightIssue[] = [];
  for (const purchaseOrder of purchaseOrders) {
    const data = purchaseOrder.documentData;
    const packedQuantity = (data.packingLines ?? []).reduce(
      (total, line) => total + line.quantity,
      0,
    );
    if (
      packedQuantity !== purchaseOrder.orderedQuantity &&
      missing(data.packingVarianceReason)
    ) {
      issues.push({
        code: "PACKING_QUANTITY_MISMATCH",
        field: "packingLines",
        message: "装箱数量与 PO 数量不一致，必须填写差异原因",
        poIds: [purchaseOrder.id],
      });
    }
    if (
      data.netWeightKg &&
      data.grossWeightKg &&
      parseFixed(data.grossWeightKg) < parseFixed(data.netWeightKg)
    ) {
      issues.push({
        code: "INVALID_WEIGHT",
        field: "grossWeightKg",
        message: "毛重不能小于净重",
        poIds: [purchaseOrder.id],
      });
    }
  }
  return issues;
}

function yarnUnitIssues(
  purchaseOrders: readonly BusinessDocumentPurchaseOrder[],
): BusinessDocumentPreflightIssue[] {
  const unitsByYarn = new Map<
    string,
    { poIds: Set<string>; units: Set<string> }
  >();
  for (const purchaseOrder of purchaseOrders) {
    for (const yarn of purchaseOrder.documentData.yarnLines ?? []) {
      const key = [yarn.name, yarn.composition, yarn.color, yarn.count]
        .map((value) => value.trim().toLocaleLowerCase())
        .join("|");
      const record = unitsByYarn.get(key) ?? {
        poIds: new Set<string>(),
        units: new Set<string>(),
      };
      record.poIds.add(purchaseOrder.id);
      record.units.add(yarn.unit);
      unitsByYarn.set(key, record);
    }
  }
  return [...unitsByYarn.values()]
    .filter(({ units }) => units.size > 1)
    .map(({ poIds }) => ({
      code: "YARN_UNIT_MISMATCH" as const,
      field: "yarnLines",
      message: "相同纱线使用了不同单位，不能汇总",
      poIds: [...poIds],
    }));
}

export function preflightBusinessDocument(
  templateKey: BusinessDocumentTemplateKey,
  purchaseOrders: readonly BusinessDocumentPurchaseOrder[],
): BusinessDocumentPreflightResult {
  const issues: BusinessDocumentPreflightIssue[] = [];
  if (purchaseOrders.length === 0) {
    return {
      issues: [{ code: "NO_SELECTION", message: "至少选择一张 PO", poIds: [] }],
      ready: false,
    };
  }
  const disallowed = purchaseOrders
    .filter(({ state }) =>
      templateKey === "source-archive-v1"
        ? false
        : !["active", "completed"].includes(state),
    )
    .map(({ id }) => id);
  if (disallowed.length > 0) {
    issues.push({
      code: "PO_STATE_NOT_ALLOWED",
      message: "只有生产中或已完成的 PO 可以生成该文件",
      poIds: disallowed,
    });
  }
  const customerIds = new Set(
    purchaseOrders.map(({ customerId }) => customerId),
  );
  if (templateKey !== "source-archive-v1" && customerIds.size > 1) {
    issues.push({
      code: "MIXED_CUSTOMERS",
      message: "对外业务文件不能混合不同客户",
      poIds: purchaseOrders.map(({ id }) => id),
    });
  }

  if (templateKey === "commercial-invoice-v1") {
    addMissingIssues(issues, purchaseOrders, [
      "companyProfileId",
      "customerProfileId",
      "currency",
      "unitPrice",
      "incoterm",
      "countryOfOrigin",
      "hsCode",
    ]);
    addGroupingIssues(issues, purchaseOrders, ["currency", "incoterm"]);
  }
  if (templateKey === "packing-list-v1") {
    addMissingIssues(issues, purchaseOrders, [
      "companyProfileId",
      "customerProfileId",
      "cartonCount",
      "netWeightKg",
      "grossWeightKg",
      "packingLines",
    ]);
    issues.push(...packingIssues(purchaseOrders));
  }
  if (templateKey === "customs-invoice-v1") {
    addMissingIssues(issues, purchaseOrders, [
      "companyProfileId",
      "customerProfileId",
      "customsCurrency",
      "customsDescription",
      "customsUnitPrice",
      "countryOfOrigin",
      "hsCode",
    ]);
    addGroupingIssues(issues, purchaseOrders, ["customsCurrency"]);
  }
  if (templateKey === "yarn-calculation-v1") {
    addMissingIssues(issues, purchaseOrders, ["yarnLines"]);
    issues.push(...yarnUnitIssues(purchaseOrders));
  }
  return { issues, ready: issues.length === 0 };
}

export function preflightSourceArchiveFiles(
  purchaseOrderIds: readonly string[],
  mappedPurchaseOrderIds: ReadonlySet<string>,
  totalSizeBytes: number,
  maxSizeBytes: number,
): BusinessDocumentPreflightResult {
  const issues: BusinessDocumentPreflightIssue[] = [];
  const missingIds = purchaseOrderIds.filter(
    (purchaseOrderId) => !mappedPurchaseOrderIds.has(purchaseOrderId),
  );
  if (missingIds.length > 0) {
    issues.push({
      code: "MISSING_SOURCE_FILE",
      message: "部分 PO 没有关联可归档的原始文件",
      poIds: missingIds,
    });
  }
  if (totalSizeBytes > maxSizeBytes) {
    issues.push({
      code: "ARCHIVE_SIZE_LIMIT",
      message: `原始文件总大小超过 ${Math.floor(maxSizeBytes / 1024 / 1024)} MB 限制`,
      poIds: purchaseOrderIds,
    });
  }
  return { issues, ready: issues.length === 0 };
}

export function sanitizeArchiveFilename(value: string): string {
  const basename = value.replace(/\\/g, "/").split("/").pop() ?? "";
  const sanitized = [...basename]
    .map((character) => {
      const code = character.charCodeAt(0);
      return code < 32 || code === 127 || '<>:"|?*'.includes(character)
        ? "_"
        : character;
    })
    .join("")
    .replace(/^[. ]+|[. ]+$/g, "")
    .slice(0, 160);
  return sanitized || "file";
}

export function escapeSpreadsheetFormula(value: string): string {
  return /^[\s]*[=+\-@]/.test(value) ? `'${value}` : value;
}
