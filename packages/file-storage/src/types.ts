import type { Readable } from "node:stream";

export const SUPPORTED_SOURCE_EXTENSIONS = [".pdf", ".xlsx"] as const;

export interface StoreSourceFileInput {
  stream: Readable;
  originalName: string;
  declaredMediaType: string;
  maxBytes: number;
}

export interface StoredSourceFile {
  sha256: string;
  originalName: string;
  storedName: string;
  storageKey: string;
  mediaType: string;
  sizeBytes: number;
  created: boolean;
}

export interface StagedStorageDeletionEntry {
  originalKey: string;
  stagedKey: string;
}

export interface StagedStorageDeletion {
  operationId: string;
  entries: StagedStorageDeletionEntry[];
}

export interface SourceFileStorage {
  initialize(): Promise<void>;
  storeSourceFile(input: StoreSourceFileInput): Promise<StoredSourceFile>;
  open(storageKey: string): Readable;
  delete(storageKey: string): Promise<void>;
  stageDeletion(storageKeys: readonly string[]): Promise<StagedStorageDeletion>;
  rollbackDeletion(stage: StagedStorageDeletion): Promise<void>;
  commitDeletion(stage: StagedStorageDeletion): Promise<void>;
  cleanupTemporaryFiles(olderThan: Date): Promise<number>;
  cleanupOrphanedSourceFiles(
    knownStorageKeys: ReadonlySet<string>,
    olderThan: Date,
  ): Promise<number>;
  cleanupOrphanedFiles(
    knownStorageKeys: ReadonlySet<string>,
    olderThan: Date,
    maxFiles?: number,
  ): Promise<number>;
  storeGeneratedFile(
    input: StoreGeneratedFileInput,
  ): Promise<StoredGeneratedFile>;
  storeGeneratedStream(
    input: StoreGeneratedStreamInput,
  ): Promise<StoredGeneratedFile>;
  storeCommentImportFile(buffer: Buffer): Promise<StoredCommentImportFile>;
  storeStyleImage(input: StoreStyleImageInput): Promise<StoredStyleImage>;
}

export interface StoreStyleImageInput {
  stream: Readable;
  originalName: string;
  declaredMediaType: string;
  maxBytes: number;
}

export interface StoredStyleImage {
  created: boolean;
  mediaType: string;
  originalName: string;
  sha256: string;
  sizeBytes: number;
  storageKey: string;
}

export interface StoreGeneratedFileInput {
  batchId: string;
  buffer: Buffer;
  extension: ".xlsx" | ".zip";
}

export interface StoreGeneratedStreamInput {
  batchId: string;
  extension: ".xlsx" | ".zip";
  maxBytes: number;
  stream: Readable;
}

export interface StoredGeneratedFile {
  sha256: string;
  sizeBytes: number;
  storageKey: string;
}

export interface StoredCommentImportFile extends StoredGeneratedFile {
  created: boolean;
}

export class InvalidSourceFilenameError extends Error {
  constructor() {
    super("The source filename is invalid.");
    this.name = "InvalidSourceFilenameError";
  }
}

export class UnsupportedSourceFileError extends Error {
  constructor() {
    super("Only valid PDF and XLSX source files are supported.");
    this.name = "UnsupportedSourceFileError";
  }
}

export class FileSecurityScanUnavailableError extends Error {
  constructor() {
    super("File security scanning is temporarily unavailable.");
    this.name = "FileSecurityScanUnavailableError";
  }
}

export class SourceFileTooLargeError extends Error {
  readonly maxBytes: number;

  constructor(maxBytes: number) {
    super(`The source file exceeds the ${maxBytes} byte limit.`);
    this.name = "SourceFileTooLargeError";
    this.maxBytes = maxBytes;
  }
}

export class GeneratedFileTooLargeError extends Error {
  readonly maxBytes: number;

  constructor(maxBytes: number) {
    super(`The generated file exceeds the ${maxBytes} byte limit.`);
    this.name = "GeneratedFileTooLargeError";
    this.maxBytes = maxBytes;
  }
}

export class EmptySourceFileError extends Error {
  constructor() {
    super("The source file is empty.");
    this.name = "EmptySourceFileError";
  }
}

export class StorageKeyError extends Error {
  constructor() {
    super("The storage key is invalid.");
    this.name = "StorageKeyError";
  }
}

export class StorageCollisionError extends Error {
  constructor() {
    super("Stored content does not match the content-addressed key.");
    this.name = "StorageCollisionError";
  }
}

export class InvalidStyleImageFilenameError extends Error {
  constructor() {
    super("The style image filename is invalid.");
    this.name = "InvalidStyleImageFilenameError";
  }
}

export class UnsupportedStyleImageError extends Error {
  constructor() {
    super("Only valid JPEG, PNG, and WebP style images are supported.");
    this.name = "UnsupportedStyleImageError";
  }
}

export class StyleImageTooLargeError extends Error {
  readonly maxBytes: number;

  constructor(maxBytes: number) {
    super(`The style image exceeds the ${maxBytes} byte limit.`);
    this.name = "StyleImageTooLargeError";
    this.maxBytes = maxBytes;
  }
}
