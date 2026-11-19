export type RouteKey =
  | "overview"
  | "purchase-orders"
  | "progress"
  | "imports"
  | "documents"
  | "admin";

export interface AuthenticatedUser {
  id: string;
  username: string;
  displayName: string;
  mustChangePassword: boolean;
  roles: string[];
  permissions: string[];
}

export interface AuthSession {
  user: AuthenticatedUser;
  expiresAt: string;
}

export interface AccountUser {
  id: string;
  username: string;
  displayName: string;
  state: "active" | "disabled";
  mustChangePassword: boolean;
  passwordChangedAt: string | null;
  roles: string[];
  activeSessionCount: number;
}

export interface CommentImportStatus {
  id: string;
  state: "queued" | "processing" | "completed" | "failed";
  importedCount: number | null;
  failureMessage: string | null;
  createdAt: string;
  completedAt: string | null;
}

export interface Customer {
  id: string;
  code: string;
  name: string;
  aliases: string[];
  defaultCurrency: string | null;
  active: boolean;
  version: number;
  profileCount?: number;
  pendingCandidateCount?: number;
  completeness?: CustomerMasterCompleteness;
}

export interface CustomerMasterCompleteness {
  score: number;
  missing: string[];
}

export interface CustomerMasterSummary extends Customer {
  profileCount: number;
  pendingCandidateCount: number;
  completeness: CustomerMasterCompleteness;
}

export interface MissingTranslation {
  kind: "color" | "description";
  sourceText: string;
  customerCode: string | null;
  occurrenceCount: number;
  lastSeenAt: string;
  examplePoNumber: string | null;
}

export interface WorkflowEligibleUser {
  id: string;
  username: string;
  displayName: string;
  roleKeys: string[];
}

export interface SpecialProcessDelegate {
  userId: string;
  username: string;
  displayName: string;
  updatedAt: string;
}

export interface SpecialProcessDelegateResponse {
  delegate: SpecialProcessDelegate | null;
  eligibleUsers: WorkflowEligibleUser[];
}

export type PurchaseOrderState =
  | "draft"
  | "review"
  | "active"
  | "completed"
  | "cancelled";

export type WorkflowTaskBucket = "ready" | "waiting" | "completed" | "all";

export interface ProgressExportFilters {
  bucket: WorkflowTaskBucket;
  customerId?: string;
  purchaseOrderState?: PurchaseOrderState | undefined;
  exFactoryDateFrom?: string;
  exFactoryDateTo?: string;
  keyword?: string;
}

export interface PurchaseOrder {
  id: string;
  customerId: string;
  customerCode: string;
  customerName: string;
  poNumber: string;
  batchNumber: string;
  customerStyle: string;
  descriptionOriginal: string | null;
  descriptionZh: string;
  colorOriginal: string | null;
  colorZh: string;
  destinationCountry: string;
  destinationAddress: string | null;
  freightMethodOriginal: string | null;
  freightMethodZh: string | null;
  currency: string | null;
  unitPrice: number | null;
  orderedQuantity: number;
  orderDate: string | null;
  exFactoryDate: string | null;
  extraData: Record<string, unknown>;
  state: PurchaseOrderState;
  rowVersion: number;
  currentVersion: number;
  cancellationReason: string | null;
  cancelledAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type ProgressState =
  | "locked"
  | "ready"
  | "partial"
  | "complete"
  | "closed"
  | "skipped";

export interface WorkflowTask {
  id: string;
  purchaseOrderId: string;
  workflowSnapshotId: string;
  stageKey: string;
  stageLabel: string;
  sequence: number;
  roleKey: string;
  roleLabel?: string | null;
  responsibilityKey: string | null;
  assignmentVariant: string;
  assigneeUserId: string | null;
  assigneeName: string | null;
  state: ProgressState;
  releasedQuantity: number;
  version: number;
  readyAt: string | null;
  completedAt: string | null;
  updatedAt: string;
  customerId: string;
  customerCode: string;
  customerName: string;
  poNumber: string;
  batchNumber: string;
  customerStyle: string;
  descriptionZh: string;
  colorZh: string;
  destinationCountry: string;
  orderedQuantity: number;
  exFactoryDate: string | null;
  purchaseOrderState: PurchaseOrderState;
}

export interface StatusValue {
  value: unknown;
  numericValue: number | null;
  state: ProgressState;
  manuallyCompleted: boolean;
  version: number;
  updatedAt: string | null;
}

export interface WorkflowField {
  key: string;
  stageKey: string;
  column: string;
  label: string;
  type: "text" | "number" | "boolean" | "date" | "datetime" | "image";
  required: boolean;
  unit?: string;
  applicable?: boolean;
  status: StatusValue | null;
}

export interface WorkflowTaskDetail extends WorkflowTask {
  canEdit: boolean;
  editBlockReason: string | null;
  fields: WorkflowField[];
}

export interface PurchaseOrderProgress {
  corrections?: import("@po-flow/contracts").ProgressCorrectionView[];
  canReviewCorrections?: boolean;
  purchaseOrder: {
    id: string;
    customerId: string;
    customerCode: string;
    customerName: string;
    poNumber: string;
    batchNumber: string;
    customerStyle: string;
    descriptionZh: string;
    colorZh: string;
    destinationCountry: string;
    orderedQuantity: number;
    exFactoryDate: string | null;
    state: PurchaseOrderState;
  };
  specialProcessDecision: {
    frontRequired: boolean;
    backRequired: boolean;
    reason: string | null;
    version: number;
    decidedAt: string;
  } | null;
  tasks: WorkflowTaskDetail[];
}

export interface OverviewSummary {
  asOfDate: string;
  metrics: {
    activePurchaseOrders: number;
    overduePurchaseOrders: number;
    readyTasks: number;
    urgentPurchaseOrders: number;
    waitingTasks: number;
  };
  customerDistribution: Array<{
    customerId: string;
    customerCode: string;
    customerName: string;
    purchaseOrderCount: number;
  }>;
  upcomingPurchaseOrders: Array<{
    id: string;
    customerId: string;
    customerCode: string;
    customerName: string;
    poNumber: string;
    batchNumber: string;
    customerStyle: string;
    orderedQuantity: number;
    exFactoryDate: string | null;
  }>;
}

export interface SourceFileRecord {
  id: string;
  customerId: string | null;
  customerCode: string | null;
  customerName: string | null;
  purchaseOrderId: string | null;
  sha256: string;
  originalName: string;
  mediaType: string;
  sizeBytes: number;
  state:
    | "uploaded"
    | "queued"
    | "processing"
    | "review"
    | "accepted"
    | "rejected";
  parserKey: string | null;
  parserVersion: string | null;
  metadata: ImportReviewMetadata;
  createdAt: string;
  updatedAt: string;
}

export interface ParsedImportDraft {
  batchNumber?: string;
  batchNumberManual?: boolean;
  existingBatchNumber?: string;
  draftKey?: string;
  customerCode?: string;
  poNumber?: string;
  customerStyle?: string;
  descriptionOriginal?: string;
  descriptionZh?: string;
  colorOriginal?: string;
  colorZh?: string;
  destinationCountry?: string;
  destinationAddress?: string;
  freightMethodOriginal?: string;
  freightMethodZh?: string;
  currency?: string;
  unitPrice?: number;
  orderedQuantity?: number;
  orderDate?: string;
  exFactoryDate?: string;
  extraData: Record<string, unknown>;
}

export interface ImportReviewIssue {
  code: string;
  draftKey?: string;
  fieldKey?: string;
  message: string;
  severity: "error" | "warning" | "review";
}

export interface ImportReviewMetadata extends Record<string, unknown> {
  drafts?: ParsedImportDraft[];
  fields?: Array<Record<string, unknown>>;
  issues?: ImportReviewIssue[];
}

export interface ListResponse<T> {
  items: T[];
  nextCursor?: string | null;
  total?: number;
}

export interface GenerationBatch {
  id: string;
  templateKey: DocumentTemplateKey;
  templateTitle: string;
  templateVersion: number;
  customerId: string | null;
  customerScope: string[];
  validationResult: {
    customerCount?: number;
    purchaseOrderCount?: number;
    valid?: boolean;
    issues?: DocumentPreflightIssue[];
  };
  dataCutoffAt: string;
  state:
    | "validating"
    | "queued"
    | "processing"
    | "completed"
    | "failed"
    | "cancelled";
  failureMessage: string | null;
  createdAt: string;
  completedAt: string | null;
  fileId: string | null;
  filename: string | null;
  mediaType: string | null;
  sizeBytes: number | null;
  filters: Record<string, unknown>;
}

export type DocumentTemplateKey =
  | "internal-progress-v1"
  | "customer-progress-v1"
  | "commercial-invoice-v1"
  | "packing-list-v1"
  | "customs-invoice-v1"
  | "yarn-calculation-v1"
  | "source-archive-v1";

export type BusinessDocumentTemplateKey = Exclude<
  DocumentTemplateKey,
  "internal-progress-v1" | "customer-progress-v1"
>;

export interface PackingLine {
  cartonFrom: number;
  cartonTo: number;
  quantity: number;
  size: string | null;
  lengthCm: string | null;
  widthCm: string | null;
  heightCm: string | null;
  netWeightKg: string | null;
  grossWeightKg: string | null;
}

export interface YarnLine {
  name: string;
  composition: string;
  color: string;
  count: string;
  consumptionPerUnit: string;
  wastagePercent: string;
  unit: "kg" | "g" | "lb";
  supplier: string | null;
}

export interface PurchaseOrderDocumentData {
  companyProfileId: string | null;
  customerProfileId: string | null;
  consigneeProfileId: string | null;
  notifyPartyProfileId: string | null;
  currency: string | null;
  unitPrice: string | null;
  incoterm: string | null;
  paymentTerms: string | null;
  countryOfOrigin: string | null;
  hsCode: string | null;
  materialComposition: string | null;
  invoiceDescription: string | null;
  cartonCount: number | null;
  netWeightKg: string | null;
  grossWeightKg: string | null;
  volumeCbm: string | null;
  sizeLines: Array<{ size: string; quantity: number }>;
  packingLines: PackingLine[];
  packingVarianceReason: string | null;
  yarnLines: YarnLine[];
  customsDescription: string | null;
  customsUnitPrice: string | null;
  customsCurrency: string | null;
  customsNotes: string | null;
  extra: Record<string, unknown>;
}

export interface PurchaseOrderDocumentDataRecord {
  customerId: string;
  data: PurchaseOrderDocumentData;
  purchaseOrderId: string;
  updatedAt: string | null;
  version: number;
}

export interface TradeProfileData {
  legalName: string;
  address: string;
  countryCode: string;
  contactName: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  registrationNumber: string | null;
  taxNumber: string | null;
  defaultCurrency: string | null;
  defaultIncoterm: string | null;
  defaultPaymentTerms: string | null;
  bankName: string | null;
  bankAccountName: string | null;
  bankAccountNumber: string | null;
  swiftCode: string | null;
}

export interface TradeProfile {
  id: string;
  kind: "company" | "customer" | "consignee" | "notify_party";
  customerId: string | null;
  version: number;
  active: boolean;
  isDefault: boolean;
  data: TradeProfileData;
  updatedAt: string;
}

export type CustomerProfileRole = Exclude<TradeProfile["kind"], "company">;

export type CustomerCandidateData = Partial<
  Pick<
    TradeProfileData,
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
    | "defaultPaymentTerms"
  >
>;

export interface CustomerProfileCandidate {
  id: string;
  customerId: string | null;
  customerCode: string | null;
  role: CustomerProfileRole;
  proposedData: CustomerCandidateData;
  deduplicationKey: string;
  confidence: number;
  status: "pending" | "accepted" | "merged" | "rejected";
  sourceFileId: string | null;
  sourceOriginalName: string | null;
  parserKey: string | null;
  parserVersion: string | null;
  fieldSources: Array<{
    key: string;
    confidence: number;
    page?: number;
    sheet?: string;
    cell?: string;
    sourceText?: string;
  }>;
  matchEvidence: Record<string, unknown>;
  targetProfileId: string | null;
  decisionReason: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface CustomerAuditEntry {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  actorName: string | null;
  oldValue: unknown;
  newValue: unknown;
  reason: string | null;
  createdAt: string;
}

export interface CustomerMasterWorkspace {
  customer: CustomerMasterSummary;
  profiles: TradeProfile[];
  candidates: CustomerProfileCandidate[];
  history: CustomerAuditEntry[];
}

export type CustomerProfileCandidateDecision =
  | {
      action: "assign";
      customerId: string;
      expectedCandidateVersion: number;
      reason: string;
    }
  | {
      action: "accept";
      customerId: string;
      expectedCandidateVersion: number;
      isDefault: boolean;
      reason: string;
    }
  | {
      action: "merge";
      customerId: string;
      targetProfileId: string;
      expectedProfileVersion: number;
      expectedCandidateVersion: number;
      isDefault?: boolean;
      reason: string;
    }
  | {
      action: "reject";
      expectedCandidateVersion: number;
      reason: string;
    };

export interface DocumentPreflightIssue {
  code: string;
  field?: string;
  message: string;
  poIds: string[];
}

export interface DocumentPreflightResult {
  issues: DocumentPreflightIssue[];
  ready: boolean;
}

export interface AuditLogItem {
  action: string;
  actorId: string | null;
  actorName: string | null;
  actorUsername: string | null;
  createdAt: string;
  customerCode: string | null;
  customerId: string | null;
  customerName: string | null;
  cumulativeQuantity: number | null;
  entityId: string | null;
  entityType: string;
  eventSource: "audit" | "status";
  fieldKey: string | null;
  fieldLabel: string | null;
  id: string;
  poNumber: string | null;
  purchaseOrderId: string | null;
  quantityDelta: number | null;
  reason: string | null;
  releasedQuantity: number | null;
  requestId: string | null;
  sourceClient: string;
  stageKey: string | null;
  stageLabel: string | null;
}

export interface AuditLogPage {
  items: AuditLogItem[];
  nextCursor: string | null;
  total: number;
}

export interface BackupStatus {
  checkedAt: string;
  environment: string;
  issues: Array<{
    code: string;
    message: string;
    severity: "warning" | "blocked";
  }>;
  lastGate: {
    completedAt: string | null;
    operation:
      | "backup"
      | "deploy"
      | "export"
      | "import"
      | "restore-rehearsal"
      | "rollback";
    status: "in-progress" | "succeeded" | "failed" | "blocked";
  } | null;
  latestBackup: {
    archivedFileCount: number;
    backupId: string;
    consistent: boolean;
    createdAt: string;
    durableAuditCount: number;
    publicTableCount: number;
    referencedFileCount: number;
    release: string;
    schemaHead: string;
    userCount: number;
    verifiedAt: string;
  } | null;
  latestRehearsal: {
    backupId: string;
    completedAt: string;
    current: boolean;
    expiresAt: string;
    status: "passed";
  } | null;
  maintenance: {
    active: boolean;
    state: "inactive" | "invalid" | "read-only";
  };
  status: "ready" | "warning" | "blocked" | "unavailable";
  version: 1;
}
