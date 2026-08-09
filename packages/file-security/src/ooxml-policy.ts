import { readFile } from "node:fs/promises";
import path from "node:path";
import { inflateRawSync } from "node:zlib";

export interface OoxmlPolicy {
  maxCompressionRatio: number;
  maxEntries: number;
  maxEntryUncompressedBytes: number;
  maxInspectionXmlBytes: number;
  maxTotalUncompressedBytes: number;
}

export const DEFAULT_OOXML_POLICY: OoxmlPolicy = {
  maxCompressionRatio: 100,
  maxEntries: 2_000,
  maxEntryUncompressedBytes: 50 * 1_024 * 1_024,
  maxInspectionXmlBytes: 2 * 1_024 * 1_024,
  maxTotalUncompressedBytes: 200 * 1_024 * 1_024,
};

export type OoxmlRejectionCode =
  | "ACTIVE_CONTENT"
  | "ENCRYPTED"
  | "EXTERNAL_RELATIONSHIP"
  | "INVALID_ARCHIVE"
  | "LIMIT_EXCEEDED"
  | "MISSING_CORE_PART";

export class OoxmlPolicyError extends Error {
  constructor(readonly code: OoxmlRejectionCode) {
    super(`OOXML package rejected: ${code}`);
    this.name = "OoxmlPolicyError";
  }
}

interface ZipEntry {
  compressedSize: number;
  compressionMethod: number;
  flags: number;
  localHeaderOffset: number;
  name: string;
  uncompressedSize: number;
}

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const MIN_EOCD_BYTES = 22;
const MAX_COMMENT_BYTES = 65_535;

function reject(code: OoxmlRejectionCode): never {
  throw new OoxmlPolicyError(code);
}

function findEndOfCentralDirectory(buffer: Buffer): number {
  const minimum = Math.max(
    0,
    buffer.length - MIN_EOCD_BYTES - MAX_COMMENT_BYTES,
  );
  for (
    let offset = buffer.length - MIN_EOCD_BYTES;
    offset >= minimum;
    offset -= 1
  ) {
    if (buffer.readUInt32LE(offset) === EOCD_SIGNATURE) return offset;
  }
  return reject("INVALID_ARCHIVE");
}

function safeEntryName(name: string): boolean {
  const normalized = name.replaceAll("\\", "/");
  return (
    name.length > 0 &&
    !name.includes("\0") &&
    !path.posix.isAbsolute(normalized) &&
    !normalized.split("/").includes("..")
  );
}

function readEntries(buffer: Buffer, policy: OoxmlPolicy): ZipEntry[] {
  if (buffer.length < MIN_EOCD_BYTES) return reject("INVALID_ARCHIVE");
  const eocd = findEndOfCentralDirectory(buffer);
  const disk = buffer.readUInt16LE(eocd + 4);
  const centralDisk = buffer.readUInt16LE(eocd + 6);
  const diskEntries = buffer.readUInt16LE(eocd + 8);
  const totalEntries = buffer.readUInt16LE(eocd + 10);
  const centralSize = buffer.readUInt32LE(eocd + 12);
  const centralOffset = buffer.readUInt32LE(eocd + 16);
  const commentLength = buffer.readUInt16LE(eocd + 20);
  if (
    disk !== 0 ||
    centralDisk !== 0 ||
    diskEntries !== totalEntries ||
    totalEntries === 0xffff ||
    centralSize === 0xffffffff ||
    centralOffset === 0xffffffff ||
    eocd + MIN_EOCD_BYTES + commentLength !== buffer.length ||
    centralOffset + centralSize > eocd
  ) {
    return reject("INVALID_ARCHIVE");
  }
  if (totalEntries > policy.maxEntries) return reject("LIMIT_EXCEEDED");

  const entries: ZipEntry[] = [];
  let offset = centralOffset;
  let totalUncompressedBytes = 0;
  for (let index = 0; index < totalEntries; index += 1) {
    if (
      offset + 46 > eocd ||
      buffer.readUInt32LE(offset) !== CENTRAL_SIGNATURE
    ) {
      return reject("INVALID_ARCHIVE");
    }
    const flags = buffer.readUInt16LE(offset + 8);
    const compressionMethod = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const uncompressedSize = buffer.readUInt32LE(offset + 24);
    const filenameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const entryCommentLength = buffer.readUInt16LE(offset + 32);
    const localHeaderOffset = buffer.readUInt32LE(offset + 42);
    const nextOffset =
      offset + 46 + filenameLength + extraLength + entryCommentLength;
    if (
      nextOffset > eocd ||
      compressedSize === 0xffffffff ||
      uncompressedSize === 0xffffffff ||
      localHeaderOffset === 0xffffffff
    ) {
      return reject("INVALID_ARCHIVE");
    }
    const name = buffer
      .subarray(offset + 46, offset + 46 + filenameLength)
      .toString("utf8");
    if (!safeEntryName(name) || ![0, 8].includes(compressionMethod)) {
      return reject("INVALID_ARCHIVE");
    }
    if ((flags & 0x1) !== 0) return reject("ENCRYPTED");
    if (
      uncompressedSize > policy.maxEntryUncompressedBytes ||
      (uncompressedSize > 0 && compressedSize === 0) ||
      (compressedSize > 0 &&
        uncompressedSize / compressedSize > policy.maxCompressionRatio)
    ) {
      return reject("LIMIT_EXCEEDED");
    }
    totalUncompressedBytes += uncompressedSize;
    if (
      !Number.isSafeInteger(totalUncompressedBytes) ||
      totalUncompressedBytes > policy.maxTotalUncompressedBytes
    ) {
      return reject("LIMIT_EXCEEDED");
    }
    entries.push({
      compressedSize,
      compressionMethod,
      flags,
      localHeaderOffset,
      name,
      uncompressedSize,
    });
    offset = nextOffset;
  }
  if (offset !== centralOffset + centralSize) return reject("INVALID_ARCHIVE");
  return entries;
}

function entryContents(
  buffer: Buffer,
  entry: ZipEntry,
  maxBytes: number,
): Buffer {
  const offset = entry.localHeaderOffset;
  if (
    offset + 30 > buffer.length ||
    buffer.readUInt32LE(offset) !== LOCAL_SIGNATURE
  ) {
    return reject("INVALID_ARCHIVE");
  }
  const filenameLength = buffer.readUInt16LE(offset + 26);
  const extraLength = buffer.readUInt16LE(offset + 28);
  const start = offset + 30 + filenameLength + extraLength;
  const end = start + entry.compressedSize;
  if (end > buffer.length || entry.uncompressedSize > maxBytes) {
    return reject("LIMIT_EXCEEDED");
  }
  const compressed = buffer.subarray(start, end);
  let contents: Buffer;
  try {
    contents =
      entry.compressionMethod === 0
        ? Buffer.from(compressed)
        : inflateRawSync(compressed, { maxOutputLength: maxBytes });
  } catch {
    return reject("INVALID_ARCHIVE");
  }
  if (contents.length !== entry.uncompressedSize) {
    return reject("INVALID_ARCHIVE");
  }
  return contents;
}

function inspectActiveContent(
  buffer: Buffer,
  entries: readonly ZipEntry[],
  policy: OoxmlPolicy,
): void {
  const names = new Set(entries.map(({ name }) => name.toLowerCase()));
  for (const name of names) {
    if (
      /(^|\/)vbaproject\.bin$/.test(name) ||
      name.includes("/activex/") ||
      name.includes("/embeddings/") ||
      name.includes("/externallinks/") ||
      name.endsWith("/oleobject.bin")
    ) {
      reject("ACTIVE_CONTENT");
    }
  }
  for (const entry of entries) {
    const lowerName = entry.name.toLowerCase();
    if (lowerName === "[content_types].xml" || lowerName.endsWith(".rels")) {
      const xml = entryContents(
        buffer,
        entry,
        policy.maxInspectionXmlBytes,
      ).toString("utf8");
      if (/TargetMode\s*=\s*["']External["']/i.test(xml)) {
        reject("EXTERNAL_RELATIONSHIP");
      }
      if (
        /vbaProject|activeX|oleObject|externalLink|application\/vnd\.ms-office/i.test(
          xml,
        )
      ) {
        reject("ACTIVE_CONTENT");
      }
    }
  }
}

export function inspectOoxmlBuffer(
  buffer: Buffer,
  policy: OoxmlPolicy = DEFAULT_OOXML_POLICY,
): void {
  const entries = readEntries(buffer, policy);
  const names = new Set(entries.map(({ name }) => name.toLowerCase()));
  for (const required of [
    "[content_types].xml",
    "_rels/.rels",
    "xl/workbook.xml",
  ]) {
    if (!names.has(required)) reject("MISSING_CORE_PART");
  }
  inspectActiveContent(buffer, entries, policy);
}

export async function inspectOoxmlFile(
  filePath: string,
  policy: OoxmlPolicy = DEFAULT_OOXML_POLICY,
): Promise<void> {
  inspectOoxmlBuffer(await readFile(filePath), policy);
}
