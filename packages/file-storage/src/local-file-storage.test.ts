import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { LocalFileStorage } from "./local-file-storage.js";
import {
  GeneratedFileTooLargeError,
  InvalidSourceFilenameError,
  SourceFileTooLargeError,
  StorageKeyError,
  UnsupportedSourceFileError,
} from "./types.js";

const pdf = Buffer.from("%PDF-1.7\nPO fixture");
const xlsx = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x01, 0x02, 0x03]);

describe("LocalFileStorage", () => {
  let root: string;
  let storage: LocalFileStorage;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "po-flow-storage-"));
    storage = new LocalFileStorage(root);
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("streams a PDF to a content-addressed path", async () => {
    const stored = await storage.storeSourceFile({
      stream: Readable.from([pdf.subarray(0, 4), pdf.subarray(4)]),
      originalName: "wallis.pdf",
      declaredMediaType: "application/pdf",
      maxBytes: 1_024,
    });

    expect(stored).toMatchObject({
      created: true,
      originalName: "wallis.pdf",
      mediaType: "application/pdf",
      sizeBytes: pdf.byteLength,
    });
    expect(stored.storageKey).toBe(
      `source-files/${stored.sha256.slice(0, 2)}/${stored.sha256}.pdf`,
    );

    const chunks: Buffer[] = [];
    for await (const chunk of storage.open(stored.storageKey)) {
      chunks.push(Buffer.from(chunk));
    }
    expect(Buffer.concat(chunks)).toEqual(pdf);
  });

  it("reuses an existing content path without overwriting it", async () => {
    const first = await storage.storeSourceFile({
      stream: Readable.from(pdf),
      originalName: "first.pdf",
      declaredMediaType: "application/pdf",
      maxBytes: 1_024,
    });
    const duplicate = await storage.storeSourceFile({
      stream: Readable.from(pdf),
      originalName: "renamed.pdf",
      declaredMediaType: "application/octet-stream",
      maxBytes: 1_024,
    });

    expect(duplicate).toMatchObject({
      created: false,
      sha256: first.sha256,
      storageKey: first.storageKey,
    });
  });

  it("stores comment workbooks idempotently outside source-file cleanup", async () => {
    const first = await storage.storeCommentImportFile(xlsx);
    const repeated = await storage.storeCommentImportFile(xlsx);

    expect(first).toMatchObject({ created: true, sizeBytes: xlsx.length });
    expect(repeated).toMatchObject({
      created: false,
      sha256: first.sha256,
      storageKey: first.storageKey,
    });
    expect(first.storageKey).toContain("comment-imports/");
  });

  it("stores generated output from a bounded stream", async () => {
    const batchId = "60000000-0000-4000-8000-000000000001";
    const stored = await storage.storeGeneratedStream({
      batchId,
      extension: ".zip",
      maxBytes: 1_024,
      stream: Readable.from([Buffer.from("PK"), Buffer.from(" archive")]),
    });

    expect(stored).toMatchObject({ sizeBytes: 10 });
    const chunks: Buffer[] = [];
    for await (const chunk of storage.open(stored.storageKey)) {
      chunks.push(Buffer.from(chunk));
    }
    expect(Buffer.concat(chunks).toString()).toBe("PK archive");
  });

  it("removes partial generated streams that exceed their limit", async () => {
    await expect(
      storage.storeGeneratedStream({
        batchId: "60000000-0000-4000-8000-000000000001",
        extension: ".zip",
        maxBytes: 4,
        stream: Readable.from(Buffer.from("too large")),
      }),
    ).rejects.toBeInstanceOf(GeneratedFileTooLargeError);
  });

  it("rejects traversal and unsafe original filenames", async () => {
    await expect(
      storage.storeSourceFile({
        stream: Readable.from(pdf),
        originalName: "../wallis.pdf",
        declaredMediaType: "application/pdf",
        maxBytes: 1_024,
      }),
    ).rejects.toBeInstanceOf(InvalidSourceFilenameError);
    expect(() => storage.open("../outside.pdf")).toThrow(StorageKeyError);
  });

  it("rejects extension, declared MIME, and signature mismatches", async () => {
    await expect(
      storage.storeSourceFile({
        stream: Readable.from(pdf),
        originalName: "wallis.pdf",
        declaredMediaType:
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        maxBytes: 1_024,
      }),
    ).rejects.toBeInstanceOf(UnsupportedSourceFileError);
    await expect(
      storage.storeSourceFile({
        stream: Readable.from(xlsx),
        originalName: "fake.pdf",
        declaredMediaType: "application/pdf",
        maxBytes: 1_024,
      }),
    ).rejects.toBeInstanceOf(UnsupportedSourceFileError);
  });

  it("stops streaming when the configured limit is exceeded", async () => {
    await expect(
      storage.storeSourceFile({
        stream: Readable.from(pdf),
        originalName: "large.pdf",
        declaredMediaType: "application/pdf",
        maxBytes: 8,
      }),
    ).rejects.toBeInstanceOf(SourceFileTooLargeError);
  });

  it("stages destructive deletion so it can be rolled back or committed", async () => {
    const first = await storage.storeSourceFile({
      stream: Readable.from(pdf),
      originalName: "stage.pdf",
      declaredMediaType: "application/pdf",
      maxBytes: 1_024,
    });
    const rollback = await storage.stageDeletion([first.storageKey]);
    await expect(async () => {
      for await (const _chunk of storage.open(first.storageKey)) {
        // staged files are no longer available at their original key
      }
    }).rejects.toMatchObject({ code: "ENOENT" });
    await storage.rollbackDeletion(rollback);
    const restored: Buffer[] = [];
    for await (const chunk of storage.open(first.storageKey)) {
      restored.push(Buffer.from(chunk));
    }
    expect(Buffer.concat(restored)).toEqual(pdf);

    const commit = await storage.stageDeletion([first.storageKey]);
    await storage.commitDeletion(commit);
    await expect(async () => {
      for await (const _chunk of storage.open(first.storageKey)) {
        // committed files remain deleted
      }
    }).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("removes old source files that have no database owner", async () => {
    const known = await storage.storeSourceFile({
      stream: Readable.from(pdf),
      originalName: "known.pdf",
      declaredMediaType: "application/pdf",
      maxBytes: 1_024,
    });
    const orphaned = await storage.storeSourceFile({
      stream: Readable.from(Buffer.from("%PDF-1.7\norphaned")),
      originalName: "orphaned.pdf",
      declaredMediaType: "application/pdf",
      maxBytes: 1_024,
    });

    await expect(
      storage.cleanupOrphanedSourceFiles(
        new Set([known.storageKey]),
        new Date(Date.now() + 1_000),
      ),
    ).resolves.toBe(1);
    const knownChunks: Buffer[] = [];
    for await (const chunk of storage.open(known.storageKey)) {
      knownChunks.push(Buffer.from(chunk));
    }
    expect(Buffer.concat(knownChunks)).toEqual(pdf);
    await expect(async () => {
      for await (const _chunk of storage.open(orphaned.storageKey)) {
        // Consume the stream so a missing file surfaces as a rejected promise.
      }
    }).rejects.toMatchObject({ code: "ENOENT" });
  });
});
