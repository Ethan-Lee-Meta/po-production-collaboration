import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { deflateRawSync } from "node:zlib";

import {
  type FileScanner,
  FileScanUnavailableError,
} from "@po-flow/file-security";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { LocalFileStorage } from "./local-file-storage.js";
import {
  FileSecurityScanUnavailableError,
  GeneratedFileTooLargeError,
  InvalidSourceFilenameError,
  SourceFileTooLargeError,
  StorageKeyError,
  UnsupportedSourceFileError,
} from "./types.js";

const pdf = Buffer.from("%PDF-1.7\nPO fixture");

function zip(entries: readonly { name: string; contents: string }[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let localOffset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name);
    const contents = Buffer.from(entry.contents);
    const compressed = deflateRawSync(contents);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(contents.length, 22);
    local.writeUInt16LE(name.length, 26);
    localParts.push(local, name, compressed);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(contents.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(localOffset, 42);
    centralParts.push(central, name);
    localOffset += local.length + name.length + compressed.length;
  }
  const centralDirectory = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirectory.length, 12);
  eocd.writeUInt32LE(localOffset, 16);
  return Buffer.concat([...localParts, centralDirectory, eocd]);
}

const coreWorkbookEntries = [
  { name: "[Content_Types].xml", contents: "<Types />" },
  { name: "_rels/.rels", contents: "<Relationships />" },
  { name: "xl/workbook.xml", contents: "<workbook />" },
] as const;
const xlsx = zip(coreWorkbookEntries);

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

  it("inspects and scans an XLSX before promoting it", async () => {
    const scanner: FileScanner = { scan: vi.fn().mockResolvedValue(undefined) };
    storage = new LocalFileStorage(root, { scanner });
    const stored = await storage.storeSourceFile({
      stream: Readable.from(xlsx),
      originalName: "safe.xlsx",
      declaredMediaType:
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      maxBytes: 1_024 * 1_024,
    });

    expect(scanner.scan).toHaveBeenCalledTimes(1);
    expect(stored.storageKey).toContain("source-files/");
    expect(await readdir(path.join(root, ".quarantine"))).toEqual([]);
  });

  it("rejects active OOXML content and scanner outages without leaving quarantine files", async () => {
    const activeWorkbook = zip([
      ...coreWorkbookEntries,
      { name: "xl/vbaProject.bin", contents: "macro" },
    ]);
    await expect(
      storage.storeSourceFile({
        stream: Readable.from(activeWorkbook),
        originalName: "macro.xlsx",
        declaredMediaType:
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        maxBytes: 1_024 * 1_024,
      }),
    ).rejects.toBeInstanceOf(UnsupportedSourceFileError);
    expect(await readdir(path.join(root, ".quarantine"))).toEqual([]);

    storage = new LocalFileStorage(root, {
      scanner: {
        scan: async () => {
          throw new FileScanUnavailableError();
        },
      },
    });
    await expect(
      storage.storeSourceFile({
        stream: Readable.from(pdf),
        originalName: "unscanned.pdf",
        declaredMediaType: "application/pdf",
        maxBytes: 1_024,
      }),
    ).rejects.toBeInstanceOf(FileSecurityScanUnavailableError);
    expect(await readdir(path.join(root, ".quarantine"))).toEqual([]);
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

  it("removes bounded orphans from every formal storage namespace", async () => {
    const known = await storage.storeSourceFile({
      declaredMediaType: "application/pdf",
      maxBytes: 1_024,
      originalName: "known.pdf",
      stream: Readable.from(pdf),
    });
    const generated = await storage.storeGeneratedFile({
      batchId: "60000000-0000-4000-8000-000000000001",
      buffer: Buffer.from("generated"),
      extension: ".xlsx",
    });
    const comments = await storage.storeCommentImportFile(xlsx);
    const image = await storage.storeStyleImage({
      declaredMediaType: "image/png",
      maxBytes: 1_024,
      originalName: "style.png",
      stream: Readable.from(
        Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
          "base64",
        ),
      ),
    });

    await expect(
      storage.cleanupOrphanedFiles(
        new Set([known.storageKey]),
        new Date(Date.now() + 1_000),
        2,
      ),
    ).resolves.toBe(2);
    await expect(
      storage.cleanupOrphanedFiles(
        new Set([known.storageKey]),
        new Date(Date.now() + 1_000),
        10,
      ),
    ).resolves.toBe(1);
    for (const storageKey of [
      generated.storageKey,
      comments.storageKey,
      image.storageKey,
    ]) {
      await expect(async () => {
        for await (const _chunk of storage.open(storageKey)) {
          // Consume the stream so ENOENT reaches the promise.
        }
      }).rejects.toMatchObject({ code: "ENOENT" });
    }
  });
});
