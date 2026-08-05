import type {
  ClaimedJob,
  ImportRepository,
  TranslationRepository,
} from "@po-flow/database";
import type { SourceFileStorage } from "@po-flow/file-storage";
import type { ParserRegistry } from "@po-flow/po-parsers";

import type { JobHandler } from "../queue/worker.js";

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
        issues: result.issues,
        drafts,
      },
    });
    return {
      issueCount: result.issues.length,
      purchaseOrderCount: drafts.length,
      parserKey: result.parserKey,
      parserVersion: result.parserVersion,
      sourceFileId: id,
      state: "review",
    };
  }

  async onDeadLetter(job: ClaimedJob, error: string): Promise<void> {
    await this.imports.markRejected(sourceFileId(job), error);
  }
}
