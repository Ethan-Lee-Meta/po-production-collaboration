import {
  type ClaimedJob,
  type DocumentRepository,
  JobLeaseLostError,
  type StyleImageRepository,
} from "@po-flow/database";
import type { DocumentPurchaseOrderSnapshot } from "@po-flow/document-engine";
import type { SourceFileStorage } from "@po-flow/file-storage";
import { Readable } from "node:stream";
import { describe, expect, it, vi } from "vitest";

import {
  attachCurrentStyleImages,
  GenerateDocumentHandler,
} from "./generate-document.js";
import type { JobExecutionContext } from "../queue/worker.js";

const batchId = "60000000-0000-4000-8000-000000000001";
const job = {
  id: "80000000-0000-4000-8000-000000000001",
  payload: { generationBatchId: batchId },
} as unknown as ClaimedJob;
const executionContext: JobExecutionContext = {
  fence: {
    executionToken: "80000000-0000-4000-8000-000000000099",
    jobId: job.id,
    workerId: "test-worker",
  },
  signal: new AbortController().signal,
  throwIfCancelled() {
    this.signal.throwIfAborted();
  },
};

const onePixelPng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);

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
    const styleImages = {
      findCurrentFilesForPurchaseOrders: vi.fn().mockResolvedValue([]),
    };
    const handler = new GenerateDocumentHandler(
      documents as unknown as DocumentRepository,
      storage as unknown as SourceFileStorage,
      styleImages as unknown as StyleImageRepository,
    );

    await expect(handler.execute(job, executionContext)).resolves.toMatchObject(
      {
        fileId: "file-1",
        purchaseOrderCount: 1,
        sourceFileCount: 1,
      },
    );
    expect(Buffer.concat(generatedBuffers).subarray(0, 2).toString()).toBe(
      "PK",
    );
    expect(documents.markCompleted).toHaveBeenCalledWith(
      batchId,
      expect.objectContaining({
        customerId: null,
        mediaType: "application/zip",
      }),
      executionContext.fence,
    );
    expect(
      styleImages.findCurrentFilesForPurchaseOrders,
    ).not.toHaveBeenCalled();
  });

  it("attaches only readable current images without exposing storage keys", async () => {
    const purchaseOrders = [
      { id: "po-1" },
      { id: "po-2" },
    ] as unknown as readonly DocumentPurchaseOrderSnapshot[];
    const styleImages = {
      findCurrentFilesForPurchaseOrders: vi.fn().mockResolvedValue([
        {
          id: "image-1",
          mediaType: "image/png",
          originalName: "manual-style.png",
          purchaseOrderId: "po-1",
          sha256: "a".repeat(64),
          sizeBytes: onePixelPng.length,
          source: "manual",
          storageKey: "style-images/private/manual-style.png",
        },
        {
          id: "image-2",
          mediaType: "image/png",
          originalName: "missing-style.png",
          purchaseOrderId: "po-2",
          sha256: "b".repeat(64),
          sizeBytes: onePixelPng.length,
          source: "import",
          storageKey: "style-images/private/missing-style.png",
        },
      ]),
    };
    const storage = {
      open: vi.fn((storageKey: string) => {
        if (storageKey.includes("missing")) throw new Error("missing");
        return Readable.from(onePixelPng);
      }),
    };

    const attached = await attachCurrentStyleImages(
      purchaseOrders,
      styleImages as unknown as StyleImageRepository,
      storage as unknown as SourceFileStorage,
    );

    expect(styleImages.findCurrentFilesForPurchaseOrders).toHaveBeenCalledWith([
      "po-1",
      "po-2",
    ]);
    expect(attached[0]?.styleImage).toEqual({
      data: onePixelPng,
      mediaType: "image/png",
      originalName: "manual-style.png",
    });
    expect(attached[0]).not.toHaveProperty("storageKey");
    expect(attached[0]?.styleImage).not.toHaveProperty("storageKey");
    expect(attached[1]?.styleImage).toBeUndefined();
  });

  it("deletes a generated artifact when the fenced completion loses its lease", async () => {
    const documents = {
      findById: vi.fn().mockResolvedValue({ id: batchId, state: "queued" }),
      loadGeneration: vi.fn().mockResolvedValue({
        dataCutoffAt: new Date("2026-08-02T04:00:00.000Z"),
        purchaseOrders: [],
        sourceFiles: [
          {
            createdAt: "2026-08-02T01:00:00.000Z",
            customerCode: "WALLIS",
            customerId: "customer-1",
            customerName: "Wallis",
            id: "source-1",
            mappings: [],
            mediaType: "application/pdf",
            originalName: "wallis.pdf",
            sha256: "a".repeat(64),
            sizeBytes: 18,
            storageKey: "source-files/aa/source.pdf",
          },
        ],
        templateKey: "source-archive-v1",
      }),
      markCompleted: vi.fn().mockRejectedValue(new JobLeaseLostError()),
      markProcessing: vi.fn().mockResolvedValue(undefined),
    };
    const stored = {
      sha256: "c".repeat(64),
      sizeBytes: 100,
      storageKey: `generated-files/${batchId}/stale.zip`,
    };
    const storage = {
      delete: vi.fn().mockResolvedValue(undefined),
      open: vi.fn(() => Readable.from(Buffer.from("%PDF-1.7\nsource"))),
      storeGeneratedStream: vi.fn(async (input: { stream: Readable }) => {
        for await (const _chunk of input.stream) {
          // Drain the archive so its completion promise settles.
        }
        return stored;
      }),
    };
    const handler = new GenerateDocumentHandler(
      documents as unknown as DocumentRepository,
      storage as unknown as SourceFileStorage,
      {
        findCurrentFilesForPurchaseOrders: vi.fn().mockResolvedValue([]),
      } as unknown as StyleImageRepository,
    );

    await expect(handler.execute(job, executionContext)).rejects.toBeInstanceOf(
      JobLeaseLostError,
    );
    expect(storage.delete).toHaveBeenCalledWith(stored.storageKey);
  });
});
