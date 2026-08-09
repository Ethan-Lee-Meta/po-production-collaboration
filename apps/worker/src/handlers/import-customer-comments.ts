import type { ClaimedJob, DocumentRepository } from "@po-flow/database";
import { parseCustomerCommentsWorkbook } from "@po-flow/document-engine";
import type { SourceFileStorage } from "@po-flow/file-storage";

import type { JobExecutionContext, JobHandler } from "../queue/worker.js";

const MAX_COMMENT_IMPORT_BYTES = 25 * 1_024 * 1_024;

function commentImportBatchId(job: ClaimedJob): string {
  const value = job.payload.commentImportBatchId;
  if (typeof value !== "string" || value.length === 0) {
    throw new Error("Comment-import job has no commentImportBatchId");
  }
  return value;
}

async function readBounded(
  storage: SourceFileStorage,
  storageKey: string,
): Promise<Buffer> {
  const stream = storage.open(storageKey);
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of stream) {
    const buffer = Buffer.from(chunk);
    total += buffer.length;
    if (total > MAX_COMMENT_IMPORT_BYTES) {
      stream.destroy();
      throw new Error("Comment workbook exceeds the parser size limit");
    }
    chunks.push(buffer);
  }
  if (total === 0) throw new Error("Comment workbook is empty");
  return Buffer.concat(chunks, total);
}

export class ImportCustomerCommentsHandler implements JobHandler {
  constructor(
    private readonly documents: DocumentRepository,
    private readonly storage: SourceFileStorage,
  ) {}

  async execute(
    job: ClaimedJob,
    context: JobExecutionContext,
  ): Promise<Record<string, unknown>> {
    context.throwIfCancelled();
    const id = commentImportBatchId(job);
    const record = await this.documents.findCommentImport(id);
    if (!record) throw new Error("Comment import batch no longer exists");
    if (record.state === "completed") {
      return {
        commentImportBatchId: id,
        importedCount:
          typeof record.result.importedCount === "number"
            ? record.result.importedCount
            : 0,
        reused: true,
      };
    }
    await this.documents.markCommentImportProcessing(id, context.fence);
    context.throwIfCancelled();
    const parsed = await parseCustomerCommentsWorkbook(
      await readBounded(this.storage, record.storageKey),
      context.signal,
    );
    context.throwIfCancelled();
    const result = await this.documents.importComments(
      {
        comments: parsed,
        originalName: record.originalName,
        sha256: record.sha256,
        sizeBytes: record.sizeBytes,
        storageKey: record.storageKey,
      },
      {
        id: record.importedBy,
        requestId: `comment-import:${id}`,
        sourceClient: "worker",
      },
      id,
      context.fence,
    );
    return { commentImportBatchId: id, importedCount: result.importedCount };
  }

  async onDeadLetter(job: ClaimedJob, error: string): Promise<void> {
    await this.documents.markCommentImportFailed(
      commentImportBatchId(job),
      error,
    );
  }
}
