import type { ParserFile } from "./contracts.js";

export const MAX_PARSER_FILE_BYTES = 25 * 1024 * 1024;

const buffers = new WeakMap<ParserFile, Promise<Buffer>>();

export class ParserFileLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ParserFileLimitError";
  }
}

async function consume(file: ParserFile): Promise<Buffer> {
  if (file.sizeBytes > MAX_PARSER_FILE_BYTES) {
    throw new ParserFileLimitError(
      "Source file exceeds the parser size limit.",
    );
  }
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of file.open()) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buffer.length;
    if (total > MAX_PARSER_FILE_BYTES) {
      throw new ParserFileLimitError(
        "Source stream exceeds the parser size limit.",
      );
    }
    chunks.push(buffer);
  }
  if (total === 0) {
    throw new Error("Source file is empty.");
  }
  return Buffer.concat(chunks, total);
}

export function readParserFile(file: ParserFile): Promise<Buffer> {
  const existing = buffers.get(file);
  if (existing) {
    return existing;
  }
  const pending = consume(file);
  buffers.set(file, pending);
  return pending;
}
