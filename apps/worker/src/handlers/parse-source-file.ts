import { Readable } from "node:stream";

import type {
  AsyncMutualExclusion,
  ClaimedJob,
  ImportRepository,
  TranslationRepository,
} from "@po-flow/database";
import { immediateMutualExclusion } from "@po-flow/database";
import type { SourceFileStorage } from "@po-flow/file-storage";
import type { ParserRegistry } from "@po-flow/po-parsers";

import type { JobHandler } from "../queue/worker.js";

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
    private readonly styleImageMutationLock: AsyncMutualExclusion = immediateMutualExclusion,
  ) {}

  async execute(job: ClaimedJob): Promise<Record<string, unknown>> {
    const id = sourceFileId(job);
    const sourceFile = await this.imports.findById(id);
    if (!sourceFile) {
      throw new Error("Source file no longer exists");
    }
    await this.imports.markProcessing(id);
    const result = await this.parsers.parse({
      id,
      originalName: sourceFile.originalName,
      mediaType: sourceFile.mediaType,
      sizeBytes: sourceFile.sizeBytes,
      submittedAt: sourceFile.createdAt,
      open: () => this.storage.open(sourceFile.storageKey),
    });
    const drafts = await this.translations.translateDrafts(result.drafts);
    const { issues, styleImages } =
      await this.styleImageMutationLock.runExclusive(async () => {
        const styleImages: Array<Record<string, unknown>> = [];
        const issues = [...result.issues];
        for (const image of result.styleImages) {
          try {
            const stored = await this.storage.storeStyleImage({
              stream: Readable.from(image.data),
              originalName: image.originalName,
              declaredMediaType: image.mediaType,
              maxBytes: MAX_STYLE_IMAGE_BYTES,
            });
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
          } catch {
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
        const customerCodes = [
          ...new Set(drafts.map((draft) => draft.customerCode)),
        ];
        const customerCode =
          customerCodes.length === 1 ? customerCodes[0] : undefined;
        await this.imports.markReview(id, {
          parserKey: result.parserKey,
          parserVersion: result.parserVersion,
          customerCode,
          metadata: {
            detection: result.detection,
            fields: result.fields,
            issues,
            drafts,
            styleImages,
          },
        });
        return { issues, styleImages };
      });
    return {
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
