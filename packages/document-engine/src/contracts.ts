export type DocumentTemplateKey =
  | "internal-progress-v1"
  | "customer-progress-v1";

export interface DocumentTaskSnapshot {
  completedAt: string | null;
  releasedQuantity: number;
  roleKey: string;
  sequence: number;
  stageKey: string;
  stageLabel: string;
  state: string;
  updatedAt: string;
}

export interface DocumentFieldSnapshot {
  fieldKey: string;
  manuallyCompleted: boolean;
  numericValue: number | null;
  stageKey: string;
  state: string;
  updatedAt: string | null;
  updatedByName: string | null;
  value: unknown;
}

export interface DocumentCommentSnapshot {
  content: string;
  createdAt: string;
  round: number;
}

export interface DocumentPurchaseOrderSnapshot {
  batchNumber: string;
  colorOriginal: string | null;
  colorZh: string;
  comments: readonly DocumentCommentSnapshot[];
  currentVersion: number;
  customerCode: string;
  customerId: string;
  customerName: string;
  customerStyle: string;
  descriptionOriginal: string | null;
  descriptionZh: string;
  destinationCountry: string;
  exFactoryDate: string;
  extraData: Record<string, unknown>;
  fields: readonly DocumentFieldSnapshot[];
  freightMethodOriginal: string | null;
  freightMethodZh: string | null;
  id: string;
  orderDate: string;
  orderedQuantity: number;
  poNumber: string;
  state: string;
  tasks: readonly DocumentTaskSnapshot[];
  updatedAt: string;
}

export interface GenerateProgressWorkbookInput {
  batchId: string;
  dataCutoffAt: string;
  purchaseOrders: readonly DocumentPurchaseOrderSnapshot[];
  templateKey: DocumentTemplateKey;
}

export interface GeneratedWorkbook {
  buffer: Buffer;
  filename: string;
  mediaType: string;
}

export interface ImportedCustomerComment {
  batchId: string;
  customerId: string;
  purchaseOrderId: string;
  purchaseOrderVersion: number;
  content: string;
}
