export type RouteKey =
  | "overview"
  | "purchase-orders"
  | "progress"
  | "imports"
  | "documents";

export interface AuthenticatedUser {
  id: string;
  username: string;
  displayName: string;
  roles: string[];
  permissions: string[];
}

export interface AuthSession {
  user: AuthenticatedUser;
  expiresAt: string;
}

export interface Customer {
  id: string;
  code: string;
  name: string;
  aliases: string[];
  defaultCurrency: string | null;
  active: boolean;
}

export type PurchaseOrderState =
  | "draft"
  | "review"
  | "active"
  | "completed"
  | "cancelled";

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
  orderDate: string;
  exFactoryDate: string;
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
  exFactoryDate: string;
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
  fields: WorkflowField[];
}

export interface PurchaseOrderProgress {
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
    exFactoryDate: string;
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
}

export interface GenerationBatch {
  id: string;
  templateKey: "internal-progress-v1" | "customer-progress-v1";
  templateTitle: string;
  templateVersion: number;
  customerId: string | null;
  customerScope: string[];
  validationResult: {
    customerCount?: number;
    purchaseOrderCount?: number;
    valid?: boolean;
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
