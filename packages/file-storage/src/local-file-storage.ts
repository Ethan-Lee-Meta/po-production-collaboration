import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream, type ReadStream } from "node:fs";
import {
  link,
  mkdir,
  readdir,
  rename,
  rm,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { Transform, type TransformCallback } from "node:stream";
import { pipeline } from "node:stream/promises";

import {
  type FileScanner,
  FileScanUnavailableError,
  inspectOoxmlFile,
  MalwareDetectedError,
  OoxmlPolicyError,
  StructureOnlyFileScanner,
} from "@po-flow/file-security";

import {
  EmptySourceFileError,
  FileSecurityScanUnavailableError,
  GeneratedFileTooLargeError,
  InvalidSourceFilenameError,
  InvalidStyleImageFilenameError,
  type SourceFileStorage,
  SourceFileTooLargeError,
  type StagedStorageDeletion,
  StorageCollisionError,
  StorageKeyError,
  type StoredCommentImportFile,
  type StoredGeneratedFile,
  type StoredSourceFile,
  type StoredStyleImage,
  type StoreGeneratedFileInput,
  type StoreGeneratedStreamInput,
  type StoreSourceFileInput,
  type StoreStyleImageInput,
  StyleImageTooLargeError,
  UnsupportedSourceFileError,
  UnsupportedStyleImageError,
} from "./types.js";

interface SourceType {
  extension: ".pdf" | ".xlsx";
  mediaType: string;
  acceptedDeclaredMediaTypes: ReadonlySet<string>;
  signatureMatches(prefix: Buffer): boolean;
}

interface StyleImageType {
  extension: ".jpg" | ".png" | ".webp";
  mediaType: string;
  acceptedExtensions: ReadonlySet<string>;
  acceptedDeclaredMediaTypes: ReadonlySet<string>;
  signatureMatches(prefix: Buffer): boolean;
}

const styleImageTypes: readonly StyleImageType[] = [
  {
    extension: ".jpg",
    mediaType: "image/jpeg",
    acceptedExtensions: new Set([".jpg", ".jpeg"]),
    acceptedDeclaredMediaTypes: new Set(["image/jpeg", "image/pjpeg"]),
    signatureMatches: (prefix) =>
      prefix.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])),
  },
  {
    extension: ".png",
    mediaType: "image/png",
    acceptedExtensions: new Set([".png"]),
    acceptedDeclaredMediaTypes: new Set(["image/png"]),
    signatureMatches: (prefix) =>
      prefix
        .subarray(0, 8)
        .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  },
  {
    extension: ".webp",
    mediaType: "image/webp",
    acceptedExtensions: new Set([".webp"]),
    acceptedDeclaredMediaTypes: new Set(["image/webp"]),
    signatureMatches: (prefix) =>
      prefix.subarray(0, 4).equals(Buffer.from("RIFF")) &&
      prefix.subarray(8, 12).equals(Buffer.from("WEBP")),
  },
];

const sourceTypes: readonly SourceType[] = [
  {
    extension: ".pdf",
    mediaType: "application/pdf",
    acceptedDeclaredMediaTypes: new Set([
      "application/pdf",
      "application/x-pdf",
      "application/octet-stream",
    ]),
    signatureMatches: (prefix) =>
      prefix.subarray(0, 5).equals(Buffer.from("%PDF-")),
  },
  {
    extension: ".xlsx",
    mediaType:
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    acceptedDeclaredMediaTypes: new Set([
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "application/zip",
      "application/octet-stream",
    ]),
    signatureMatches: (prefix) =>
      prefix.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04])) ||
      prefix.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x05, 0x06])) ||
      prefix.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x07, 0x08])),
  },
];

class InspectingTransform extends Transform {
  readonly hash = createHash("sha256");
  sizeBytes = 0;
  prefix = Buffer.alloc(0);

  constructor(
    private readonly maxBytes: number,
    private readonly tooLargeError: (maxBytes: number) => Error = (maxBytes) =>
      new SourceFileTooLargeError(maxBytes),
  ) {
    super();
  }

  override _transform(
    chunk: Buffer | string,
    encoding: BufferEncoding,
    callback: TransformCallback,
  ): void {
    const buffer = Buffer.isBuffer(chunk)
      ? chunk
      : Buffer.from(chunk, encoding);
    this.sizeBytes += buffer.byteLength;
    if (this.sizeBytes > this.maxBytes) {
      callback(this.tooLargeError(this.maxBytes));
      return;
    }

    this.hash.update(buffer);
    if (this.prefix.byteLength < 12) {
      const needed = 12 - this.prefix.byteLength;
      this.prefix = Buffer.concat([this.prefix, buffer.subarray(0, needed)]);
    }
    callback(null, buffer);
  }
}

class GeneratedFileTransform extends Transform {
  readonly hash = createHash("sha256");
  sizeBytes = 0;

  constructor(private readonly maxBytes: number) {
    super();
  }

  override _transform(
    chunk: Buffer | string,
    encoding: BufferEncoding,
    callback: TransformCallback,
  ): void {
    const buffer = Buffer.isBuffer(chunk)
      ? chunk
      : Buffer.from(chunk, encoding);
    this.sizeBytes += buffer.byteLength;
    if (this.sizeBytes > this.maxBytes) {
      callback(new GeneratedFileTooLargeError(this.maxBytes));
      return;
    }
    this.hash.update(buffer);
    callback(null, buffer);
  }
}

function isAlreadyExistsError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "EEXIST"
  );
}

function isNotFoundError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "ENOENT"
  );
}

function hasControlCharacters(value: string): boolean {
  return [...value].some((character) => {
    const code = character.charCodeAt(0);
    return code < 32 || code === 127;
  });
}

function validateFilename(originalName: string, error: Error): void {
  if (
    originalName.length === 0 ||
    Buffer.byteLength(originalName, "utf8") > 255 ||
    originalName !== path.basename(originalName) ||
    originalName.includes("\\") ||
    hasControlCharacters(originalName)
  ) {
    throw error;
  }
}

function sourceTypeFor(
  originalName: string,
  declaredMediaType: string,
): SourceType {
  validateFilename(originalName, new InvalidSourceFilenameError());
  const extension = path.extname(originalName).toLowerCase();
  const sourceType = sourceTypes.find(
    (candidate) => candidate.extension === extension,
  );
  const normalizedMediaType = declaredMediaType
    .split(";", 1)[0]
    ?.trim()
    .toLowerCase();
  if (
    !sourceType ||
    !normalizedMediaType ||
    !sourceType.acceptedDeclaredMediaTypes.has(normalizedMediaType)
  ) {
    throw new UnsupportedSourceFileError();
  }
  return sourceType;
}

function styleImageTypeFor(
  originalName: string,
  declaredMediaType: string,
): StyleImageType {
  validateFilename(originalName, new InvalidStyleImageFilenameError());
  const extension = path.extname(originalName).toLowerCase();
  const normalizedMediaType = declaredMediaType
    .split(";", 1)[0]
    ?.trim()
    .toLowerCase();
  const imageType = styleImageTypes.find(
    (candidate) =>
      candidate.acceptedExtensions.has(extension) &&
      normalizedMediaType &&
      candidate.acceptedDeclaredMediaTypes.has(normalizedMediaType),
  );
  if (!imageType) throw new UnsupportedStyleImageError();
  return imageType;
}

export class LocalFileStorage implements SourceFileStorage {
  readonly root: string;
  private readonly sourceRoot: string;
  private readonly generatedRoot: string;
  private readonly styleImageRoot: string;
  private readonly commentImportRoot: string;
  private readonly quarantineRoot: string;
  private readonly temporaryRoot: string;
  private readonly trashRoot: string;

  private readonly scanner: FileScanner;

  constructor(root: string, options: { scanner?: FileScanner } = {}) {
    this.root = path.resolve(root);
    this.sourceRoot = path.join(this.root, "source-files");
    this.generatedRoot = path.join(this.root, "generated-files");
    this.styleImageRoot = path.join(this.root, "style-images");
    this.commentImportRoot = path.join(this.root, "comment-imports");
    this.quarantineRoot = path.join(this.root, ".quarantine");
    this.temporaryRoot = path.join(this.root, ".tmp");
    this.trashRoot = path.join(this.root, ".trash");
    this.scanner = options.scanner ?? new StructureOnlyFileScanner();
  }

  async initialize(): Promise<void> {
    await Promise.all([
      mkdir(this.sourceRoot, { recursive: true, mode: 0o750 }),
      mkdir(this.generatedRoot, { recursive: true, mode: 0o750 }),
      mkdir(this.styleImageRoot, { recursive: true, mode: 0o750 }),
      mkdir(this.commentImportRoot, { recursive: true, mode: 0o750 }),
      mkdir(this.quarantineRoot, { recursive: true, mode: 0o750 }),
      mkdir(this.temporaryRoot, { recursive: true, mode: 0o750 }),
      mkdir(this.trashRoot, { recursive: true, mode: 0o750 }),
    ]);
  }

  private async inspectQuarantinedFile(
    filePath: string,
    kind: "source-pdf" | "source-xlsx" | "style-image",
  ): Promise<void> {
    try {
      if (kind === "source-xlsx") await inspectOoxmlFile(filePath);
      await this.scanner.scan(filePath);
    } catch (error) {
      if (error instanceof FileScanUnavailableError) {
        throw new FileSecurityScanUnavailableError();
      }
      if (kind === "style-image") throw new UnsupportedStyleImageError();
      if (
        error instanceof OoxmlPolicyError ||
        error instanceof MalwareDetectedError
      ) {
        throw new UnsupportedSourceFileError();
      }
      throw new FileSecurityScanUnavailableError();
    }
  }

  async storeSourceFile(
    input: StoreSourceFileInput,
  ): Promise<StoredSourceFile> {
    if (!Number.isSafeInteger(input.maxBytes) || input.maxBytes <= 0) {
      throw new RangeError("maxBytes must be a positive safe integer");
    }
    const sourceType = sourceTypeFor(
      input.originalName,
      input.declaredMediaType,
    );
    await this.initialize();

    const temporaryPath = path.join(this.quarantineRoot, randomUUID());
    const inspector = new InspectingTransform(input.maxBytes);
    try {
      await pipeline(
        input.stream,
        inspector,
        createWriteStream(temporaryPath, { flags: "wx", mode: 0o640 }),
      );
    } catch (error) {
      await unlink(temporaryPath).catch(() => undefined);
      throw error;
    }

    if (inspector.sizeBytes === 0) {
      await unlink(temporaryPath).catch(() => undefined);
      throw new EmptySourceFileError();
    }
    if (!sourceType.signatureMatches(inspector.prefix)) {
      await unlink(temporaryPath).catch(() => undefined);
      throw new UnsupportedSourceFileError();
    }
    try {
      await this.inspectQuarantinedFile(
        temporaryPath,
        sourceType.extension === ".xlsx" ? "source-xlsx" : "source-pdf",
      );
    } catch (error) {
      await unlink(temporaryPath).catch(() => undefined);
      throw error;
    }

    const sha256 = inspector.hash.digest("hex");
    const storedName = `${sha256}${sourceType.extension}`;
    const directoryKey = `source-files/${sha256.slice(0, 2)}`;
    const storageKey = `${directoryKey}/${storedName}`;
    const destinationDirectory = this.resolveStorageKey(directoryKey);
    const destinationPath = this.resolveStorageKey(storageKey);
    await mkdir(destinationDirectory, { recursive: true, mode: 0o750 });

    let created = true;
    try {
      await link(temporaryPath, destinationPath);
    } catch (error) {
      if (!isAlreadyExistsError(error)) {
        await unlink(temporaryPath).catch(() => undefined);
        throw error;
      }
      created = false;
      const existing = await stat(destinationPath);
      if (existing.size !== inspector.sizeBytes) {
        await unlink(temporaryPath).catch(() => undefined);
        throw new StorageCollisionError();
      }
    }
    await unlink(temporaryPath);

    return {
      sha256,
      originalName: input.originalName,
      storedName,
      storageKey,
      mediaType: sourceType.mediaType,
      sizeBytes: inspector.sizeBytes,
      created,
    };
  }

  async storeStyleImage(
    input: StoreStyleImageInput,
  ): Promise<StoredStyleImage> {
    if (!Number.isSafeInteger(input.maxBytes) || input.maxBytes <= 0) {
      throw new RangeError("maxBytes must be a positive safe integer");
    }
    const imageType = styleImageTypeFor(
      input.originalName,
      input.declaredMediaType,
    );
    await this.initialize();
    const temporaryPath = path.join(this.quarantineRoot, randomUUID());
    const inspector = new InspectingTransform(
      input.maxBytes,
      (maxBytes) => new StyleImageTooLargeError(maxBytes),
    );
    try {
      await pipeline(
        input.stream,
        inspector,
        createWriteStream(temporaryPath, { flags: "wx", mode: 0o640 }),
      );
    } catch (error) {
      await unlink(temporaryPath).catch(() => undefined);
      throw error;
    }
    if (inspector.sizeBytes === 0) {
      await unlink(temporaryPath).catch(() => undefined);
      throw new EmptySourceFileError();
    }
    if (!imageType.signatureMatches(inspector.prefix)) {
      await unlink(temporaryPath).catch(() => undefined);
      throw new UnsupportedStyleImageError();
    }
    try {
      await this.inspectQuarantinedFile(temporaryPath, "style-image");
    } catch (error) {
      await unlink(temporaryPath).catch(() => undefined);
      throw error;
    }

    const sha256 = inspector.hash.digest("hex");
    const directoryKey = `style-images/${sha256.slice(0, 2)}`;
    const storageKey = `${directoryKey}/${sha256}${imageType.extension}`;
    const destinationDirectory = this.resolveStorageKey(directoryKey);
    const destinationPath = this.resolveStorageKey(storageKey);
    await mkdir(destinationDirectory, { recursive: true, mode: 0o750 });
    let created = true;
    try {
      await link(temporaryPath, destinationPath);
    } catch (error) {
      if (!isAlreadyExistsError(error)) {
        await unlink(temporaryPath).catch(() => undefined);
        throw error;
      }
      created = false;
      const existing = await stat(destinationPath);
      if (existing.size !== inspector.sizeBytes) {
        await unlink(temporaryPath).catch(() => undefined);
        throw new StorageCollisionError();
      }
    }
    await unlink(temporaryPath);
    return {
      created,
      mediaType: imageType.mediaType,
      originalName: input.originalName,
      sha256,
      sizeBytes: inspector.sizeBytes,
      storageKey,
    };
  }

  open(storageKey: string): ReadStream {
    return createReadStream(this.resolveStorageKey(storageKey));
  }

  async delete(storageKey: string): Promise<void> {
    try {
      await unlink(this.resolveStorageKey(storageKey));
    } catch (error) {
      if (!isNotFoundError(error)) {
        throw error;
      }
    }
  }

  async stageDeletion(
    storageKeys: readonly string[],
  ): Promise<StagedStorageDeletion> {
    await this.initialize();
    const operationId = randomUUID();
    const entries: StagedStorageDeletion["entries"] = [];
    const uniqueKeys = [...new Set(storageKeys)];
    const operationRoot = path.join(this.trashRoot, operationId);
    await mkdir(operationRoot, { recursive: true, mode: 0o750 });
    try {
      for (const [index, originalKey] of uniqueKeys.entries()) {
        const originalPath = this.resolveStorageKey(originalKey);
        try {
          await stat(originalPath);
        } catch (error) {
          if (isNotFoundError(error)) continue;
          throw error;
        }
        const stagedKey = `.trash/${operationId}/${String(index).padStart(4, "0")}`;
        await rename(originalPath, this.resolveStorageKey(stagedKey));
        entries.push({ originalKey, stagedKey });
      }
      return { entries, operationId };
    } catch (error) {
      await this.rollbackDeletion({ entries, operationId }).catch(
        () => undefined,
      );
      throw error;
    }
  }

  async rollbackDeletion(stage: StagedStorageDeletion): Promise<void> {
    for (const entry of [...stage.entries].reverse()) {
      const stagedPath = this.resolveStorageKey(entry.stagedKey);
      try {
        await stat(stagedPath);
      } catch (error) {
        if (isNotFoundError(error)) continue;
        throw error;
      }
      const originalPath = this.resolveStorageKey(entry.originalKey);
      await mkdir(path.dirname(originalPath), {
        recursive: true,
        mode: 0o750,
      });
      await rename(stagedPath, originalPath);
    }
    await rm(path.join(this.trashRoot, stage.operationId), {
      recursive: true,
      force: true,
    });
  }

  async commitDeletion(stage: StagedStorageDeletion): Promise<void> {
    await rm(path.join(this.trashRoot, stage.operationId), {
      recursive: true,
      force: true,
    });
  }

  async cleanupTemporaryFiles(olderThan: Date): Promise<number> {
    await this.initialize();
    let removed = 0;
    for (const directory of [this.temporaryRoot, this.quarantineRoot]) {
      const entries = await readdir(directory, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isFile()) continue;
        const temporaryPath = path.join(directory, entry.name);
        const details = await stat(temporaryPath);
        if (details.mtime < olderThan) {
          await unlink(temporaryPath);
          removed += 1;
        }
      }
    }
    return removed;
  }

  async cleanupOrphanedSourceFiles(
    knownStorageKeys: ReadonlySet<string>,
    olderThan: Date,
  ): Promise<number> {
    return this.cleanupNamespace(
      this.sourceRoot,
      "source-files",
      knownStorageKeys,
      olderThan,
      Number.MAX_SAFE_INTEGER,
    );
  }

  async cleanupOrphanedFiles(
    knownStorageKeys: ReadonlySet<string>,
    olderThan: Date,
    maxFiles = 1_000,
  ): Promise<number> {
    if (!Number.isSafeInteger(maxFiles) || maxFiles < 1 || maxFiles > 10_000) {
      throw new RangeError("maxFiles must be between 1 and 10000");
    }
    await this.initialize();
    let removed = 0;
    for (const [root, prefix] of [
      [this.sourceRoot, "source-files"],
      [this.generatedRoot, "generated-files"],
      [this.styleImageRoot, "style-images"],
      [this.commentImportRoot, "comment-imports"],
    ] as const) {
      if (removed >= maxFiles) break;
      removed += await this.cleanupNamespace(
        root,
        prefix,
        knownStorageKeys,
        olderThan,
        maxFiles - removed,
      );
    }
    return removed;
  }

  private async cleanupNamespace(
    root: string,
    prefix: string,
    knownStorageKeys: ReadonlySet<string>,
    olderThan: Date,
    maxFiles: number,
  ): Promise<number> {
    await this.initialize();
    const directories = await readdir(root, { withFileTypes: true });
    let removed = 0;
    for (const directory of directories) {
      if (!directory.isDirectory() || removed >= maxFiles) continue;
      const directoryPath = path.join(root, directory.name);
      const files = await readdir(directoryPath, { withFileTypes: true });
      for (const file of files) {
        if (!file.isFile() || removed >= maxFiles) continue;
        const storageKey = `${prefix}/${directory.name}/${file.name}`;
        if (knownStorageKeys.has(storageKey)) continue;
        const filePath = path.join(directoryPath, file.name);
        const details = await stat(filePath);
        if (details.mtime < olderThan) {
          await unlink(filePath);
          removed += 1;
        }
      }
    }
    return removed;
  }

  async storeGeneratedFile(
    input: StoreGeneratedFileInput,
  ): Promise<StoredGeneratedFile> {
    if (!/^[0-9a-f-]{36}$/i.test(input.batchId) || input.buffer.length === 0) {
      throw new StorageKeyError();
    }
    await this.initialize();
    const filename = `${randomUUID()}${input.extension}`;
    const directoryKey = `generated-files/${input.batchId}`;
    const storageKey = `${directoryKey}/${filename}`;
    const destinationDirectory = this.resolveStorageKey(directoryKey);
    const destinationPath = this.resolveStorageKey(storageKey);
    const temporaryPath = path.join(this.temporaryRoot, randomUUID());
    await mkdir(destinationDirectory, { recursive: true, mode: 0o750 });
    try {
      await writeFile(temporaryPath, input.buffer, { flag: "wx", mode: 0o640 });
      await rename(temporaryPath, destinationPath);
    } catch (error) {
      await unlink(temporaryPath).catch(() => undefined);
      throw error;
    }
    return {
      sha256: createHash("sha256").update(input.buffer).digest("hex"),
      sizeBytes: input.buffer.length,
      storageKey,
    };
  }

  async storeGeneratedStream(
    input: StoreGeneratedStreamInput,
  ): Promise<StoredGeneratedFile> {
    if (
      !/^[0-9a-f-]{36}$/i.test(input.batchId) ||
      !Number.isSafeInteger(input.maxBytes) ||
      input.maxBytes <= 0
    ) {
      throw new StorageKeyError();
    }
    await this.initialize();
    const filename = `${randomUUID()}${input.extension}`;
    const directoryKey = `generated-files/${input.batchId}`;
    const storageKey = `${directoryKey}/${filename}`;
    const destinationDirectory = this.resolveStorageKey(directoryKey);
    const destinationPath = this.resolveStorageKey(storageKey);
    const temporaryPath = path.join(this.temporaryRoot, randomUUID());
    const inspector = new GeneratedFileTransform(input.maxBytes);
    await mkdir(destinationDirectory, { recursive: true, mode: 0o750 });
    try {
      await pipeline(
        input.stream,
        inspector,
        createWriteStream(temporaryPath, { flags: "wx", mode: 0o640 }),
      );
      if (inspector.sizeBytes === 0) throw new EmptySourceFileError();
      await rename(temporaryPath, destinationPath);
    } catch (error) {
      await unlink(temporaryPath).catch(() => undefined);
      throw error;
    }
    return {
      sha256: inspector.hash.digest("hex"),
      sizeBytes: inspector.sizeBytes,
      storageKey,
    };
  }

  async storeCommentImportFile(
    buffer: Buffer,
  ): Promise<StoredCommentImportFile> {
    const signature = buffer.subarray(0, 4);
    if (
      buffer.length === 0 ||
      (!signature.equals(Buffer.from([0x50, 0x4b, 0x03, 0x04])) &&
        !signature.equals(Buffer.from([0x50, 0x4b, 0x05, 0x06])) &&
        !signature.equals(Buffer.from([0x50, 0x4b, 0x07, 0x08])))
    ) {
      throw new UnsupportedSourceFileError();
    }
    await this.initialize();
    const sha256 = createHash("sha256").update(buffer).digest("hex");
    const directoryKey = `comment-imports/${sha256.slice(0, 2)}`;
    const storageKey = `${directoryKey}/${sha256}.xlsx`;
    const destinationDirectory = this.resolveStorageKey(directoryKey);
    const destinationPath = this.resolveStorageKey(storageKey);
    const temporaryPath = path.join(this.quarantineRoot, randomUUID());
    await mkdir(destinationDirectory, { recursive: true, mode: 0o750 });
    try {
      await writeFile(temporaryPath, buffer, { flag: "wx", mode: 0o640 });
      await this.inspectQuarantinedFile(temporaryPath, "source-xlsx");
    } catch (error) {
      await unlink(temporaryPath).catch(() => undefined);
      throw error;
    }
    let created = true;
    try {
      await link(temporaryPath, destinationPath);
    } catch (error) {
      if (!isAlreadyExistsError(error)) {
        await unlink(temporaryPath).catch(() => undefined);
        throw error;
      }
      created = false;
      const existing = await stat(destinationPath);
      if (existing.size !== buffer.length) {
        await unlink(temporaryPath).catch(() => undefined);
        throw new StorageCollisionError();
      }
    }
    await unlink(temporaryPath);
    return { created, sha256, sizeBytes: buffer.length, storageKey };
  }

  private resolveStorageKey(storageKey: string): string {
    if (
      storageKey.length === 0 ||
      path.isAbsolute(storageKey) ||
      storageKey.includes("\\")
    ) {
      throw new StorageKeyError();
    }
    const resolved = path.resolve(this.root, storageKey);
    const relative = path.relative(this.root, resolved);
    if (relative.startsWith("..") || path.isAbsolute(relative)) {
      throw new StorageKeyError();
    }
    return resolved;
  }
}
