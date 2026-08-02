import type { ClaimedJob, DocumentRepository } from "@po-flow/database";
import {
  generateBusinessWorkbook,
  generateProgressWorkbook,
} from "@po-flow/document-engine";
import type { SourceFileStorage } from "@po-flow/file-storage";

import type { JobHandler } from "../queue/worker.js";

function generationBatchId(job: ClaimedJob): string {
  const value = job.payload.generationBatchId;
  if (typeof value !== "string" || value.length === 0) {
    throw new Error("Generate-document job has no generationBatchId");
  }
  return value;
}

export class GenerateDocumentHandler implements JobHandler {
  constructor(
    private readonly documents: DocumentRepository,
    private readonly storage: SourceFileStorage,
  ) {}

  async execute(job: ClaimedJob): Promise<Record<string, unknown>> {
    const id = generationBatchId(job);
    const existing = await this.documents.findById(id);
    if (!existing) throw new Error("Generation batch no longer exists");
    if (existing.state === "completed" && existing.fileId) {
      return { fileId: existing.fileId, generationBatchId: id, reused: true };
    }
    await this.documents.markProcessing(id);
    const generation = await this.documents.loadGeneration(id);
    if (generation.templateKey === "source-archive-v1") {
      throw new Error("Source archive generator is not enabled");
    }
    const common = {
      batchId: id,
      dataCutoffAt: generation.dataCutoffAt.toISOString(),
      purchaseOrders: generation.purchaseOrders,
    };
    const output =
      generation.templateKey === "internal-progress-v1" ||
      generation.templateKey === "customer-progress-v1"
        ? await generateProgressWorkbook({
            ...common,
            templateKey: generation.templateKey,
          })
        : await generateBusinessWorkbook({
            ...common,
            templateKey: generation.templateKey,
          });
    const stored = await this.storage.storeGeneratedFile({
      batchId: id,
      buffer: output.buffer,
      extension: ".xlsx",
    });
    try {
      await this.documents.markCompleted(id, {
        customerId:
          generation.templateKey === "internal-progress-v1"
            ? null
            : (generation.purchaseOrders[0]?.customerId ?? null),
        filename: output.filename,
        mediaType: output.mediaType,
        ...stored,
      });
    } catch (error) {
      await this.storage.delete(stored.storageKey);
      throw error;
    }
    const completed = await this.documents.findById(id);
    return {
      fileId: completed?.fileId,
      filename: output.filename,
      generationBatchId: id,
      purchaseOrderCount: generation.purchaseOrders.length,
    };
  }

  async onDeadLetter(job: ClaimedJob, error: string): Promise<void> {
    await this.documents.markFailed(generationBatchId(job), error);
  }
}
