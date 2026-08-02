import type { ClaimedJob, DocumentRepository } from "@po-flow/database";
import type { SourceFileStorage } from "@po-flow/file-storage";
import { Readable } from "node:stream";
import { describe, expect, it, vi } from "vitest";

import { GenerateDocumentHandler } from "./generate-document.js";

const batchId = "60000000-0000-4000-8000-000000000001";
const job = {
  id: "80000000-0000-4000-8000-000000000001",
  payload: { generationBatchId: batchId },
} as unknown as ClaimedJob;

describe("GenerateDocumentHandler", () => {
  it("streams a source archive to storage and marks it completed", async () => {
    const documents = {
      findById: vi
        .fn()
        .mockResolvedValueOnce({ id: batchId, state: "queued" })
        .mockResolvedValueOnce({ fileId: "file-1", id: batchId }),
      loadGeneration: vi.fn().mockResolvedValue({
        dataCutoffAt: new Date("2026-08-02T04:00:00.000Z"),
        purchaseOrders: [{ customerId: "customer-1" }],
        sourceFiles: [
          {
            createdAt: "2026-08-02T01:00:00.000Z",
            customerCode: "WALLIS",
            customerId: "customer-1",
            customerName: "Wallis",
            id: "source-1",
            mappings: [
              {
                batchNumber: "K101",
                currentVersion: 1,
                poNumber: "PO-100",
                purchaseOrderId: "po-1",
                purchaseOrderState: "active",
                version: 1,
              },
            ],
            mediaType: "application/pdf",
            originalName: "wallis.pdf",
            sha256: "a".repeat(64),
            sizeBytes: 18,
            storageKey: "source-files/aa/source.pdf",
          },
        ],
        templateKey: "source-archive-v1",
      }),
      markCompleted: vi.fn().mockResolvedValue(undefined),
      markProcessing: vi.fn().mockResolvedValue(undefined),
    };
    const generatedBuffers: Buffer[] = [];
    const storage = {
      delete: vi.fn().mockResolvedValue(undefined),
      open: vi.fn(() => Readable.from(Buffer.from("%PDF-1.7\nsource"))),
      storeGeneratedStream: vi.fn(
        async (input: { stream: Readable; batchId: string }) => {
          for await (const chunk of input.stream) {
            generatedBuffers.push(Buffer.from(chunk));
          }
          const buffer = Buffer.concat(generatedBuffers);
          return {
            sha256: "b".repeat(64),
            sizeBytes: buffer.length,
            storageKey: `generated-files/${input.batchId}/archive.zip`,
          };
        },
      ),
    };
    const handler = new GenerateDocumentHandler(
      documents as unknown as DocumentRepository,
      storage as unknown as SourceFileStorage,
    );

    await expect(handler.execute(job)).resolves.toMatchObject({
      fileId: "file-1",
      purchaseOrderCount: 1,
      sourceFileCount: 1,
    });
    expect(Buffer.concat(generatedBuffers).subarray(0, 2).toString()).toBe(
      "PK",
    );
    expect(documents.markCompleted).toHaveBeenCalledWith(
      batchId,
      expect.objectContaining({
        customerId: null,
        mediaType: "application/zip",
      }),
    );
  });
});
