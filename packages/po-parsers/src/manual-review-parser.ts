import type {
  DetectionResult,
  ExtractedField,
  NormalizedPurchaseOrderDraft,
  ParserFile,
  ParserValidationIssue,
  PurchaseOrderParser,
} from "./contracts.js";

export class ManualReviewParser implements PurchaseOrderParser {
  readonly key = "manual_review";
  readonly version = "1.0.0";
  readonly priority = -1;

  async detect(_file: ParserFile): Promise<DetectionResult> {
    return {
      confidence: 0,
      reasons: ["No verified customer parser matched this file."],
    };
  }

  async extract(_file: ParserFile): Promise<readonly ExtractedField[]> {
    return [];
  }

  async normalize(
    _fields: readonly ExtractedField[],
  ): Promise<readonly NormalizedPurchaseOrderDraft[]> {
    return [{ draftKey: "manual-1", extraData: {} }];
  }

  validate(
    _purchaseOrders: readonly NormalizedPurchaseOrderDraft[],
  ): readonly ParserValidationIssue[] {
    return [
      {
        code: "MANUAL_REVIEW_REQUIRED",
        message: "The file requires customer detection and field review.",
        severity: "review",
      },
    ];
  }
}
