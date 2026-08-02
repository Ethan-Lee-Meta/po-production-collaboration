import { Readable } from "node:stream";

import { describe, expect, it } from "vitest";

import type {
  DetectionResult,
  ExtractedField,
  NormalizedPurchaseOrderDraft,
  ParserFile,
  PurchaseOrderParser,
} from "./contracts.js";
import { ManualReviewParser } from "./manual-review-parser.js";
import { ParserRegistry } from "./registry.js";

const file: ParserFile = {
  id: "source-1",
  originalName: "po.pdf",
  mediaType: "application/pdf",
  sizeBytes: 10,
  open: () => Readable.from("%PDF-1.7"),
};

function parser(options: {
  confidence: number;
  key: string;
  priority?: number | undefined;
  throws?: boolean | undefined;
}): PurchaseOrderParser {
  return {
    key: options.key,
    version: "1.0.0",
    priority: options.priority,
    detect: async (): Promise<DetectionResult> => {
      if (options.throws) {
        throw new Error("broken detector");
      }
      return { confidence: options.confidence, reasons: [options.key] };
    },
    extract: async (): Promise<readonly ExtractedField[]> => [],
    normalize: async (): Promise<readonly NormalizedPurchaseOrderDraft[]> => [
      {
        customerCode: options.key,
        extraData: {},
      },
    ],
    validate: () => [],
  };
}

describe("ParserRegistry", () => {
  it("selects the highest-confidence verified parser", async () => {
    const registry = new ParserRegistry(
      [
        parser({ confidence: 0.75, key: "wallis" }),
        parser({ confidence: 0.95, key: "next_uk" }),
      ],
      new ManualReviewParser(),
    );

    await expect(registry.select(file)).resolves.toMatchObject({
      parser: { key: "next_uk" },
    });
  });

  it("uses priority and parser key as deterministic tie-breakers", async () => {
    const registry = new ParserRegistry(
      [
        parser({ confidence: 0.9, key: "wallis", priority: 1 }),
        parser({ confidence: 0.9, key: "urban", priority: 2 }),
      ],
      new ManualReviewParser(),
    );

    await expect(registry.select(file)).resolves.toMatchObject({
      parser: { key: "urban" },
    });
  });

  it("isolates a failed detector from the remaining parsers", async () => {
    const registry = new ParserRegistry(
      [
        parser({ confidence: 1, key: "broken", throws: true }),
        parser({ confidence: 0.8, key: "jaded" }),
      ],
      new ManualReviewParser(),
    );

    await expect(registry.select(file)).resolves.toMatchObject({
      parser: { key: "jaded" },
    });
  });

  it("routes low-confidence files to manual review", async () => {
    const registry = new ParserRegistry(
      [parser({ confidence: 0.4, key: "uncertain" })],
      new ManualReviewParser(),
    );

    await expect(registry.parse(file)).resolves.toMatchObject({
      parserKey: "manual_review",
      drafts: [{ draftKey: "manual-1", extraData: {} }],
      issues: [{ code: "MANUAL_REVIEW_REQUIRED", severity: "review" }],
    });
  });
});
