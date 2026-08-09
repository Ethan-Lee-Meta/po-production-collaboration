import type {
  ClaimedJob,
  CurrentStyleImageFile,
  DocumentRepository,
  StyleImageRepository,
} from "@po-flow/database";
import {
  type DocumentPurchaseOrderSnapshot,
  generateBusinessWorkbook,
  generateProgressWorkbook,
  generateSourceArchive,
} from "@po-flow/document-engine";
import type { SourceFileStorage } from "@po-flow/file-storage";

import type { JobExecutionContext, JobHandler } from "../queue/worker.js";

const MAX_EXPORT_STYLE_IMAGE_BYTES = 8 * 1_024 * 1_024;
const EXPORT_STYLE_IMAGE_MEDIA_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
]);

function generationBatchId(job: ClaimedJob): string {
  const value = job.payload.generationBatchId;
  if (typeof value !== "string" || value.length === 0) {
    throw new Error("Generate-document job has no generationBatchId");
  }
  return value;
}

async function readStyleImage(
  storage: SourceFileStorage,
  image: CurrentStyleImageFile,
): Promise<Buffer | null> {
  if (
    image.sizeBytes <= 0 ||
    image.sizeBytes > MAX_EXPORT_STYLE_IMAGE_BYTES ||
    !EXPORT_STYLE_IMAGE_MEDIA_TYPES.has(image.mediaType)
  ) {
    return null;
  }
  try {
    const stream = storage.open(image.storageKey);
    const chunks: Buffer[] = [];
    let sizeBytes = 0;
    for await (const chunk of stream) {
      const buffer = Buffer.from(chunk);
      sizeBytes += buffer.length;
      if (sizeBytes > MAX_EXPORT_STYLE_IMAGE_BYTES) {
        stream.destroy();
        return null;
      }
      chunks.push(buffer);
    }
    const data = Buffer.concat(chunks);
    return data.length > 0 ? data : null;
  } catch {
    return null;
  }
}

export async function attachCurrentStyleImages(
  purchaseOrders: readonly DocumentPurchaseOrderSnapshot[],
  images: Pick<StyleImageRepository, "findCurrentFilesForPurchaseOrders">,
  storage: SourceFileStorage,
): Promise<readonly DocumentPurchaseOrderSnapshot[]> {
  const current = await images.findCurrentFilesForPurchaseOrders(
    purchaseOrders.map(({ id }) => id),
  );
  const attachments = new Map<
    string,
    DocumentPurchaseOrderSnapshot["styleImage"]
  >();
  await Promise.all(
    current.map(async (image) => {
      const data = await readStyleImage(storage, image);
      if (!data) return;
      attachments.set(image.purchaseOrderId, {
        data,
        mediaType: image.mediaType as "image/jpeg" | "image/png" | "image/webp",
        originalName: image.originalName,
      });
    }),
  );
  return purchaseOrders.map((purchaseOrder) => {
    const styleImage = attachments.get(purchaseOrder.id);
    return styleImage ? { ...purchaseOrder, styleImage } : purchaseOrder;
  });
}

export class GenerateDocumentHandler implements JobHandler {
  constructor(
    private readonly documents: DocumentRepository,
    private readonly storage: SourceFileStorage,
    private readonly styleImages: StyleImageRepository,
  ) {}

  async execute(
    job: ClaimedJob,
    context: JobExecutionContext,
  ): Promise<Record<string, unknown>> {
    context.throwIfCancelled();
    const id = generationBatchId(job);
    const existing = await this.documents.findById(id);
    if (!existing) throw new Error("Generation batch no longer exists");
    if (existing.state === "completed" && existing.fileId) {
      return { fileId: existing.fileId, generationBatchId: id, reused: true };
    }
    await this.documents.markProcessing(id, context.fence);
    context.throwIfCancelled();
    const generation = await this.documents.loadGeneration(id);
    context.throwIfCancelled();
    const common = {
      batchId: id,
      dataCutoffAt: generation.dataCutoffAt.toISOString(),
      purchaseOrders: generation.purchaseOrders,
    };
    if (generation.templateKey === "source-archive-v1") {
      const output = await generateSourceArchive(
        {
          batchId: id,
          dataCutoffAt: generation.dataCutoffAt.toISOString(),
          sourceFiles: generation.sourceFiles,
        },
        (storageKey) => this.storage.open(storageKey),
      );
      const storePromise = this.storage.storeGeneratedStream({
        batchId: id,
        extension: ".zip",
        maxBytes: 1_100 * 1024 * 1024,
        stream: output.stream,
      });
      let stored: Awaited<typeof storePromise>;
      try {
        [stored] = await Promise.all([storePromise, output.completion]);
        context.throwIfCancelled();
      } catch (error) {
        const partial = await storePromise.catch(() => null);
        if (partial) await this.storage.delete(partial.storageKey);
        throw error;
      }
      try {
        await this.documents.markCompleted(
          id,
          {
            customerId: null,
            filename: output.filename,
            mediaType: output.mediaType,
            ...stored,
          },
          context.fence,
        );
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
        sourceFileCount: generation.sourceFiles.length,
      };
    }
    const output =
      generation.templateKey === "internal-progress-v1" ||
      generation.templateKey === "customer-progress-v1"
        ? await generateProgressWorkbook({
            ...common,
            purchaseOrders: await attachCurrentStyleImages(
              generation.purchaseOrders,
              this.styleImages,
              this.storage,
            ),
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
      context.throwIfCancelled();
      await this.documents.markCompleted(
        id,
        {
          customerId:
            generation.templateKey === "internal-progress-v1"
              ? null
              : (generation.purchaseOrders[0]?.customerId ?? null),
          filename: output.filename,
          mediaType: output.mediaType,
          ...stored,
        },
        context.fence,
      );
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
