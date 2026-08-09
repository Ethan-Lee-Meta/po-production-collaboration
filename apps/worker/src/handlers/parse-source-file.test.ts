import { Readable } from "node:stream";

import type {
  ClaimedJob,
  CustomerMasterDataRepository,
  ImportRepository,
  TranslationRepository,
} from "@po-flow/database";
import type { SourceFileStorage } from "@po-flow/file-storage";
import type { ParserRegistry } from "@po-flow/po-parsers";
import { describe, expect, it, vi } from "vitest";

import { ParseSourceFileHandler } from "./parse-source-file.js";
import type { JobExecutionContext } from "../queue/worker.js";

const sourceFileId = "70000000-0000-4000-8000-000000000001";
const job = {
  id: "80000000-0000-4000-8000-000000000001",
  payload: { sourceFileId },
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

describe("ParseSourceFileHandler", () => {
  it("validates and persists extracted style image metadata for review", async () => {
    const imports = {
      findById: vi.fn().mockResolvedValue({
        createdAt: new Date("2026-08-06T10:00:00.000Z"),
        id: sourceFileId,
        mediaType:
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        originalName: "contract.xlsx",
        sizeBytes: 2_048,
        storageKey: "source-files/contract.xlsx",
      }),
      markProcessing: vi.fn().mockResolvedValue(undefined),
      markReview: vi.fn().mockResolvedValue(undefined),
    };
    const storedInputs: Array<Record<string, unknown>> = [];
    const storage = {
      open: vi.fn(() => Readable.from(Buffer.from("xlsx-source"))),
      storeStyleImage: vi.fn(async (input: Record<string, unknown>) => {
        storedInputs.push(input);
        return {
          created: true,
          mediaType: "image/png",
          originalName: "contract-style.png",
          sha256: "b".repeat(64),
          sizeBytes: 1_024,
          storageKey: "style-images/bb/contract-style.png",
        };
      }),
    };
    const parsers = {
      parse: vi.fn().mockResolvedValue({
        detection: { confidence: 0.99, reasons: ["fixture"] },
        drafts: [
          {
            customerCode: "WALLIS",
            draftKey: "PO-100",
            extraData: {},
          },
        ],
        fields: [],
        issues: [],
        parserKey: "next-contract-xlsx",
        parserVersion: "1.0.0",
        styleImages: [
          {
            candidateKey: "xlsx:contract-a5:abc123",
            data: Buffer.concat([
              Buffer.from([0x89, 0x50, 0x4e, 0x47]),
              Buffer.alloc(1_020, 1),
            ]),
            draftKey: "PO-100",
            eligibleDraftKeys: ["PO-100"],
            mediaType: "image/png",
            originalName: "contract-style.png",
            provenance: { cell: "A5", sheet: "Contract" },
          },
        ],
      }),
    };
    const translations = {
      translateDrafts: vi.fn(async (drafts: readonly unknown[]) => drafts),
    };
    const handler = new ParseSourceFileHandler(
      imports as unknown as ImportRepository,
      storage as unknown as SourceFileStorage,
      parsers as unknown as ParserRegistry,
      translations as unknown as TranslationRepository,
    );

    await expect(handler.execute(job, executionContext)).resolves.toMatchObject(
      {
        sourceFileId,
        state: "review",
        styleImageCount: 1,
      },
    );
    expect(storage.storeStyleImage).toHaveBeenCalledTimes(1);
    expect(storedInputs[0]).toMatchObject({
      declaredMediaType: "image/png",
      maxBytes: 8 * 1_024 * 1_024,
      originalName: "contract-style.png",
    });
    expect(imports.markReview).toHaveBeenCalledWith(
      sourceFileId,
      expect.objectContaining({
        customerCode: "WALLIS",
        metadata: expect.objectContaining({
          styleImages: [
            expect.objectContaining({
              candidateKey: "xlsx:contract-a5:abc123",
              draftKey: "PO-100",
              eligibleDraftKeys: ["PO-100"],
              provenance: { cell: "A5", sheet: "Contract" },
              sha256: "b".repeat(64),
              storageKey: "style-images/bb/contract-style.png",
            }),
          ],
        }),
      }),
      executionContext.fence,
    );
  });

  it("keeps PO review available when an extracted image fails storage validation", async () => {
    const imports = {
      findById: vi.fn().mockResolvedValue({
        createdAt: new Date("2026-08-06T10:00:00.000Z"),
        id: sourceFileId,
        mediaType: "application/pdf",
        originalName: "contract.pdf",
        sizeBytes: 2_048,
        storageKey: "source-files/contract.pdf",
      }),
      markProcessing: vi.fn().mockResolvedValue(undefined),
      markReview: vi.fn().mockResolvedValue(undefined),
    };
    const storage = {
      open: vi.fn(() => Readable.from(Buffer.from("%PDF-1.7"))),
      storeStyleImage: vi.fn().mockRejectedValue(new Error("invalid image")),
    };
    const parsers = {
      parse: vi.fn().mockResolvedValue({
        detection: { confidence: 0.99, reasons: ["fixture"] },
        drafts: [
          {
            customerCode: "WALLIS",
            draftKey: "PO-100",
            extraData: {},
          },
        ],
        fields: [],
        issues: [],
        parserKey: "arcadia-po-pdf",
        parserVersion: "1.0.0",
        styleImages: [
          {
            candidateKey: "pdf:p1-image:abc123",
            data: Buffer.alloc(1_024, 1),
            eligibleDraftKeys: ["PO-100"],
            mediaType: "image/png",
            originalName: "contract-style.png",
            provenance: { page: 1 },
          },
        ],
      }),
    };
    const translations = {
      translateDrafts: vi.fn(async (drafts: readonly unknown[]) => drafts),
    };
    const handler = new ParseSourceFileHandler(
      imports as unknown as ImportRepository,
      storage as unknown as SourceFileStorage,
      parsers as unknown as ParserRegistry,
      translations as unknown as TranslationRepository,
    );

    await expect(handler.execute(job, executionContext)).resolves.toMatchObject(
      {
        state: "review",
        styleImageCount: 0,
      },
    );
    expect(imports.markReview).toHaveBeenCalledWith(
      sourceFileId,
      expect.objectContaining({
        metadata: expect.objectContaining({
          issues: [
            expect.objectContaining({
              code: "STYLE_IMAGE_STORE_FAILED",
              draftKey: "PO-100",
            }),
          ],
          styleImages: [],
        }),
      }),
      executionContext.fence,
    );
  });

  it("records source-backed customer candidates without changing approved profiles", async () => {
    const imports = {
      findById: vi
        .fn()
        .mockResolvedValueOnce({
          createdAt: new Date("2026-08-06T10:00:00.000Z"),
          id: sourceFileId,
          mediaType: "application/pdf",
          originalName: "customer-po.pdf",
          sizeBytes: 2_048,
          storageKey: "source-files/customer-po.pdf",
        })
        .mockResolvedValue({
          customerId: "60000000-0000-4000-8000-000000000001",
          id: sourceFileId,
        }),
      markProcessing: vi.fn().mockResolvedValue(undefined),
      markReview: vi.fn().mockResolvedValue(undefined),
      resolveCustomerReferences: vi.fn().mockResolvedValue({
        code: "WALLIS",
        id: "60000000-0000-4000-8000-000000000001",
      }),
    };
    const storage = {
      open: vi.fn(() => Readable.from(Buffer.from("%PDF-1.7"))),
      storeStyleImage: vi.fn(),
    };
    const candidate = {
      confidence: 0.96,
      customerCode: "WALLIS",
      customerReferences: ["WALLIS", "Wallis Retail Limited"],
      fieldSources: [
        {
          confidence: 0.96,
          key: "legalName",
          page: 1,
          sourceText: "Bill To: Wallis Retail Limited",
        },
      ],
      matchEvidence: { groupKey: "master:page-1" },
      proposedData: { legalName: "Wallis Retail Limited" },
      role: "customer",
    };
    const parsers = {
      parse: vi.fn().mockResolvedValue({
        detection: {
          confidence: 0.99,
          customerCode: "WALLIS",
          reasons: ["fixture"],
        },
        drafts: [{ customerCode: "WALLIS", extraData: {} }],
        fields: [],
        issues: [],
        masterDataCandidates: [candidate],
        parserKey: "wallis-pdf",
        parserVersion: "1.0.0",
        styleImages: [],
      }),
    };
    const translations = {
      translateDrafts: vi.fn(async (drafts: readonly unknown[]) => drafts),
    };
    const customerMasterData = {
      recordCandidate: vi.fn().mockResolvedValue({ id: "candidate-1" }),
    };
    const handler = new ParseSourceFileHandler(
      imports as unknown as ImportRepository,
      storage as unknown as SourceFileStorage,
      parsers as unknown as ParserRegistry,
      translations as unknown as TranslationRepository,
      customerMasterData as unknown as CustomerMasterDataRepository,
    );

    await expect(handler.execute(job, executionContext)).resolves.toMatchObject(
      {
        candidateCount: 1,
        state: "review",
      },
    );
    expect(customerMasterData.recordCandidate).toHaveBeenCalledWith(
      expect.objectContaining({
        customerCode: "WALLIS",
        customerId: "60000000-0000-4000-8000-000000000001",
        proposedData: { legalName: "Wallis Retail Limited" },
        sourceFileId,
      }),
    );
    expect(imports.markReview).toHaveBeenCalledWith(
      sourceFileId,
      expect.objectContaining({
        metadata: expect.objectContaining({
          masterDataCandidates: [candidate],
        }),
      }),
      executionContext.fence,
    );
  });

  it("keeps PO review available and records an issue when candidate storage fails", async () => {
    const imports = {
      findById: vi.fn().mockResolvedValue({
        createdAt: new Date("2026-08-06T10:00:00.000Z"),
        id: sourceFileId,
        mediaType: "application/pdf",
        originalName: "customer-po.pdf",
        sizeBytes: 2_048,
        storageKey: "source-files/customer-po.pdf",
      }),
      markProcessing: vi.fn().mockResolvedValue(undefined),
      markReview: vi.fn().mockResolvedValue(undefined),
      resolveCustomerReferences: vi.fn().mockResolvedValue(null),
    };
    const storage = {
      open: vi.fn(() => Readable.from(Buffer.from("%PDF-1.7"))),
      storeStyleImage: vi.fn(),
    };
    const parsers = {
      parse: vi.fn().mockResolvedValue({
        detection: { confidence: 0.9, reasons: ["fixture"] },
        drafts: [{ extraData: {} }],
        fields: [],
        issues: [],
        masterDataCandidates: [
          {
            confidence: 0.9,
            customerReferences: ["Unknown Retail"],
            fieldSources: [],
            matchEvidence: {},
            proposedData: { legalName: "Unknown Retail" },
            role: "customer",
          },
        ],
        parserKey: "unknown-pdf",
        parserVersion: "1.0.0",
        styleImages: [],
      }),
    };
    const translations = {
      translateDrafts: vi.fn(async (drafts: readonly unknown[]) => drafts),
    };
    const customerMasterData = {
      recordCandidate: vi.fn().mockRejectedValue(new Error("database down")),
    };
    const handler = new ParseSourceFileHandler(
      imports as unknown as ImportRepository,
      storage as unknown as SourceFileStorage,
      parsers as unknown as ParserRegistry,
      translations as unknown as TranslationRepository,
      customerMasterData as unknown as CustomerMasterDataRepository,
    );

    await expect(handler.execute(job, executionContext)).resolves.toMatchObject(
      {
        candidateCount: 0,
        state: "review",
      },
    );
    expect(imports.markReview).toHaveBeenCalledTimes(1);
    expect(imports.markReview).toHaveBeenLastCalledWith(
      sourceFileId,
      expect.objectContaining({
        metadata: expect.objectContaining({
          issues: [
            expect.objectContaining({
              code: "CUSTOMER_MASTER_CANDIDATE_STORE_FAILED",
            }),
          ],
        }),
      }),
      executionContext.fence,
    );
  });
});
