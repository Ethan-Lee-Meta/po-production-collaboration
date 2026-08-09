import { Readable } from "node:stream";

import type {
  AsyncMutualExclusion,
  ClaimedJob,
  CustomerMasterDataRepository,
  ImportRepository,
  TranslationRepository,
} from "@po-flow/database";
import { immediateMutualExclusion } from "@po-flow/database";
import type { SourceFileStorage } from "@po-flow/file-storage";
import type { ParserRegistry } from "@po-flow/po-parsers";

import type { JobExecutionContext, JobHandler } from "../queue/worker.js";

const MAX_STYLE_IMAGE_BYTES = 8 * 1_024 * 1_024;

function sourceFileId(job: ClaimedJob): string {
  const value = job.payload.sourceFileId;
  if (typeof value !== "string" || value.length === 0) {
    throw new Error("Parse job payload does not contain a sourceFileId");
  }
  return value;
}

export class ParseSourceFileHandler implements JobHandler {
  constructor(
    private readonly imports: ImportRepository,
    private readonly storage: SourceFileStorage,
    private readonly parsers: ParserRegistry,
    private readonly translations: TranslationRepository,
    private readonly customerMasterData?: CustomerMasterDataRepository,
    private readonly styleImageMutationLock: AsyncMutualExclusion = immediateMutualExclusion,
  ) {}

  async execute(
    job: ClaimedJob,
    context: JobExecutionContext,
  ): Promise<Record<string, unknown>> {
    context.throwIfCancelled();
    const id = sourceFileId(job);
    const sourceFile = await this.imports.findById(id);
    if (!sourceFile) {
      throw new Error("Source file no longer exists");
    }
    await this.imports.markProcessing(id, context.fence);
    context.throwIfCancelled();
    const result = await this.parsers.parse({
      id,
      originalName: sourceFile.originalName,
      mediaType: sourceFile.mediaType,
      sizeBytes: sourceFile.sizeBytes,
      submittedAt: sourceFile.createdAt,
      signal: context.signal,
      open: () => this.storage.open(sourceFile.storageKey),
    });
    context.throwIfCancelled();
    const drafts = await this.translations.translateDrafts(result.drafts);
    context.throwIfCancelled();
    const masterDataCandidates = result.masterDataCandidates ?? [];
    const newlyStoredStyleImageKeys: string[] = [];
    const assertActive = async () => {
      try {
        context.throwIfCancelled();
      } catch (error) {
        await Promise.all(
          newlyStoredStyleImageKeys.map((storageKey) =>
            this.storage.delete(storageKey),
          ),
        );
        throw error;
      }
    };
    const { issues, styleImages } =
      await this.styleImageMutationLock.runExclusive(async () => {
        const styleImages: Array<Record<string, unknown>> = [];
        const issues = [...result.issues];
        for (const image of result.styleImages) {
          try {
            await assertActive();
            const stored = await this.storage.storeStyleImage({
              stream: Readable.from(image.data),
              originalName: image.originalName,
              declaredMediaType: image.mediaType,
              maxBytes: MAX_STYLE_IMAGE_BYTES,
            });
            if (stored.created) {
              newlyStoredStyleImageKeys.push(stored.storageKey);
            }
            await assertActive();
            styleImages.push({
              candidateKey: image.candidateKey,
              ...(image.draftKey ? { draftKey: image.draftKey } : {}),
              eligibleDraftKeys: image.eligibleDraftKeys,
              mediaType: stored.mediaType,
              originalName: stored.originalName,
              provenance: image.provenance,
              sha256: stored.sha256,
              sizeBytes: stored.sizeBytes,
              storageKey: stored.storageKey,
            });
          } catch (error) {
            if (context.signal.aborted) throw error;
            const affectedDrafts =
              image.eligibleDraftKeys.length > 0
                ? image.eligibleDraftKeys
                : image.draftKey
                  ? [image.draftKey]
                  : [];
            if (affectedDrafts.length === 0) {
              issues.push({
                code: "STYLE_IMAGE_STORE_FAILED",
                fieldKey: "image",
                message:
                  "已识别到款式图片，但图片内容未通过安全校验，请人工上传确认。",
                severity: "review",
              });
            } else {
              for (const draftKey of affectedDrafts) {
                issues.push({
                  code: "STYLE_IMAGE_STORE_FAILED",
                  draftKey,
                  fieldKey: "image",
                  message:
                    "已识别到款式图片，但图片内容未通过安全校验，请人工上传确认。",
                  severity: "review",
                });
              }
            }
          }
        }
        return { issues, styleImages };
      });
    let candidateCount = 0;
    if (this.customerMasterData && masterDataCandidates.length > 0) {
      for (const candidate of masterDataCandidates) {
        try {
          await assertActive();
          const match = await this.imports.resolveCustomerReferences(
            candidate.customerReferences,
          );
          await this.customerMasterData.recordCandidate({
            confidence: candidate.confidence,
            customerCode: candidate.customerCode ?? match?.code ?? null,
            customerId: match?.id ?? sourceFile.customerId ?? null,
            fieldSources: candidate.fieldSources,
            matchEvidence: {
              ...candidate.matchEvidence,
              matchedCustomerCode: match?.code ?? null,
              matchedCustomerId: match?.id ?? sourceFile.customerId ?? null,
            },
            parserKey: result.parserKey,
            parserVersion: result.parserVersion,
            proposedData: candidate.proposedData,
            role: candidate.role,
            sourceFileId: id,
            sourceOriginalName: sourceFile.originalName,
          });
          candidateCount += 1;
        } catch (error) {
          if (context.signal.aborted) throw error;
          issues.push({
            code: "CUSTOMER_MASTER_CANDIDATE_STORE_FAILED",
            fieldKey: "customerMasterData",
            message:
              "已识别到客户资料候选，但候选保存失败；PO 仍可继续审核，请稍后重新解析或人工维护客户资料。",
            severity: "review",
          });
        }
      }
    }
    const customerCodes = [
      ...new Set(
        drafts
          .map((draft) => draft.customerCode)
          .filter((value): value is string => Boolean(value)),
      ),
    ];
    try {
      await assertActive();
      await this.imports.markReview(
        id,
        {
          customerCode:
            customerCodes.length === 1 ? customerCodes[0] : undefined,
          customerReferences: [
            ...customerCodes,
            ...masterDataCandidates.flatMap(
              (candidate) => candidate.customerReferences,
            ),
          ],
          metadata: {
            detection: result.detection,
            drafts,
            fields: result.fields,
            issues,
            masterDataCandidates,
            styleImages,
          },
          parserKey: result.parserKey,
          parserVersion: result.parserVersion,
        },
        context.fence,
      );
    } catch (error) {
      await Promise.all(
        newlyStoredStyleImageKeys.map((storageKey) =>
          this.storage.delete(storageKey),
        ),
      );
      throw error;
    }
    return {
      candidateCount,
      issueCount: issues.length,
      purchaseOrderCount: drafts.length,
      parserKey: result.parserKey,
      parserVersion: result.parserVersion,
      sourceFileId: id,
      state: "review",
      styleImageCount: styleImages.length,
    };
  }

  async onDeadLetter(job: ClaimedJob, error: string): Promise<void> {
    await this.imports.markRejected(sourceFileId(job), error);
  }
}
