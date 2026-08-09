import type { Readable } from "node:stream";

export interface ParserFile {
  id: string;
  originalName: string;
  mediaType: string;
  sizeBytes: number;
  submittedAt?: Date | undefined;
  signal?: AbortSignal | undefined;
  open(): Readable;
}

export interface DetectionResult {
  confidence: number;
  customerCode?: string | undefined;
  reasons: readonly string[];
}

export interface FieldProvenance {
  page?: number | undefined;
  sheet?: string | undefined;
  cell?: string | undefined;
  sourceText?: string | undefined;
}

export interface ExtractedField {
  key: string;
  groupKey?: string | undefined;
  originalValue: unknown;
  normalizedValue?: unknown;
  translatedValue?: string | undefined;
  confidence: number;
  provenance: FieldProvenance;
}

export interface ExtractedStyleImage {
  candidateKey: string;
  data: Buffer;
  draftKey?: string | undefined;
  eligibleDraftKeys: readonly string[];
  mediaType: "image/jpeg" | "image/png" | "image/webp";
  originalName: string;
  pixelHeight?: number | undefined;
  pixelWidth?: number | undefined;
  provenance: FieldProvenance;
}

export interface NormalizedPurchaseOrderDraft {
  draftKey?: string | undefined;
  customerCode?: string | undefined;
  poNumber?: string | undefined;
  customerStyle?: string | undefined;
  descriptionOriginal?: string | undefined;
  descriptionZh?: string | undefined;
  colorOriginal?: string | undefined;
  colorZh?: string | undefined;
  destinationCountry?: string | undefined;
  destinationAddress?: string | undefined;
  freightMethodOriginal?: string | undefined;
  freightMethodZh?: string | undefined;
  currency?: string | undefined;
  unitPrice?: number | undefined;
  orderedQuantity?: number | undefined;
  orderDate?: string | undefined;
  exFactoryDate?: string | undefined;
  extraData: Record<string, unknown>;
}

export interface ParserValidationIssue {
  code: string;
  draftKey?: string | undefined;
  fieldKey?: string | undefined;
  message: string;
  severity: "error" | "warning" | "review";
}

export type MasterDataCandidateRole = "customer" | "consignee" | "notify_party";

export interface MasterDataCandidateFieldSource extends FieldProvenance {
  key: string;
  confidence: number;
}

export interface MasterDataCandidateDraft {
  customerCode?: string | undefined;
  customerReferences: readonly string[];
  role: MasterDataCandidateRole;
  proposedData: Record<string, string | null>;
  confidence: number;
  fieldSources: readonly MasterDataCandidateFieldSource[];
  matchEvidence: Record<string, unknown>;
}

export interface PurchaseOrderParser {
  key: string;
  version: string;
  priority?: number | undefined;
  detect(file: ParserFile): Promise<DetectionResult>;
  extract(file: ParserFile): Promise<readonly ExtractedField[]>;
  normalize(
    fields: readonly ExtractedField[],
  ): Promise<readonly NormalizedPurchaseOrderDraft[]>;
  validate(
    purchaseOrders: readonly NormalizedPurchaseOrderDraft[],
  ): readonly ParserValidationIssue[];
}

export interface ParserRunResult {
  parserKey: string;
  parserVersion: string;
  detection: DetectionResult;
  fields: readonly ExtractedField[];
  drafts: readonly NormalizedPurchaseOrderDraft[];
  issues: readonly ParserValidationIssue[];
  masterDataCandidates: readonly MasterDataCandidateDraft[];
  styleImages: readonly ExtractedStyleImage[];
}
