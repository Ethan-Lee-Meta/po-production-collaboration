import type {
  DocumentTemplateKey as ContractDocumentTemplateKey,
  PurchaseOrderDocumentData,
  TradeProfileData,
} from "@po-flow/contracts";
import type ExcelJS from "exceljs";
import type { Readable } from "node:stream";

export type DocumentTemplateKey = ContractDocumentTemplateKey;

type WorkbookImageInput = Parameters<ExcelJS.Workbook["addImage"]>[0];
type WorkbookImageBuffer = Extract<
  WorkbookImageInput,
  { buffer: unknown }
>["buffer"];

export interface DocumentTradeProfileSnapshot {
  data: TradeProfileData;
  id: string;
  kind: "company" | "customer" | "consignee";
  version: number;
}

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

export interface DocumentStyleImageSnapshot {
  data: WorkbookImageBuffer;
  mediaType: "image/jpeg" | "image/png" | "image/webp";
  originalName: string;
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
  destinationAddress?: string | null;
  documentData?: PurchaseOrderDocumentData;
  documentDataVersion?: number;
  exFactoryDate: string | null;
  extraData: Record<string, unknown>;
  fields: readonly DocumentFieldSnapshot[];
  freightMethodOriginal: string | null;
  freightMethodZh: string | null;
  id: string;
  orderDate: string | null;
  orderedQuantity: number;
  poNumber: string;
  state: string;
  styleImage?: DocumentStyleImageSnapshot;
  tasks: readonly DocumentTaskSnapshot[];
  tradeProfiles?: readonly DocumentTradeProfileSnapshot[];
  updatedAt: string;
}

export interface GenerateProgressWorkbookInput {
  batchId: string;
  dataCutoffAt: string;
  purchaseOrders: readonly DocumentPurchaseOrderSnapshot[];
  templateKey: "internal-progress-v1" | "customer-progress-v1";
}

export interface GenerateBusinessWorkbookInput {
  batchId: string;
  dataCutoffAt: string;
  purchaseOrders: readonly DocumentPurchaseOrderSnapshot[];
  templateKey:
    | "commercial-invoice-v1"
    | "packing-list-v1"
    | "customs-invoice-v1"
    | "yarn-calculation-v1";
}

export interface DocumentSourceMappingSnapshot {
  batchNumber: string;
  currentVersion: number;
  poNumber: string;
  purchaseOrderId: string;
  purchaseOrderState: string;
  version: number;
}

export interface DocumentSourceFileSnapshot {
  createdAt: string;
  customerCode: string;
  customerId: string;
  customerName: string;
  id: string;
  mappings: readonly DocumentSourceMappingSnapshot[];
  mediaType: string;
  originalName: string;
  sha256: string;
  sizeBytes: number;
  storageKey: string;
}

export interface GenerateSourceArchiveInput {
  batchId: string;
  dataCutoffAt: string;
  sourceFiles: readonly DocumentSourceFileSnapshot[];
}

export interface GeneratedWorkbook {
  buffer: Buffer;
  filename: string;
  mediaType: string;
}

export interface GeneratedSourceArchive {
  completion: Promise<void>;
  filename: string;
  mediaType: "application/zip";
  stream: Readable;
}

export interface ImportedCustomerComment {
  batchId: string;
  customerId: string;
  purchaseOrderId: string;
  purchaseOrderVersion: number;
  content: string;
}
