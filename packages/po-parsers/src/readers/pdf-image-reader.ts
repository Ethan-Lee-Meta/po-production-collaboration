import { deflateSync } from "node:zlib";

import { getDocument, OPS } from "pdfjs-dist/legacy/build/pdf.mjs";
import { readParserFile } from "../content-cache.js";
import type { ParserFile } from "../contracts.js";
import {
  assertParserActive,
  parserDeadline,
  withinParserDeadline,
} from "./parser-deadline.js";
import { MAX_PDF_PAGES } from "./pdf-reader.js";

const MAX_IMAGE_PIXELS = 20_000_000;
const MAX_ENCODED_BYTES = 8 * 1_024 * 1_024;

export interface PdfEmbeddedImage {
  data: Buffer;
  mediaType: "image/png";
  objectId: string;
  page: number;
  pixelHeight: number;
  pixelWidth: number;
}

interface RasterImage {
  data: Uint8Array;
  height: number;
  width: number;
}

const crcTable = Array.from({ length: 256 }, (_, value) => {
  let current = value;
  for (let bit = 0; bit < 8; bit += 1) {
    current = current & 1 ? 0xedb88320 ^ (current >>> 1) : current >>> 1;
  }
  return current >>> 0;
});

function crc32(buffer: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc = (crc >>> 8) ^ (crcTable[(crc ^ byte) & 0xff] ?? 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const name = Buffer.from(type, "ascii");
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(Buffer.concat([name, data])));
  return Buffer.concat([length, name, data, checksum]);
}

function encodePng(image: RasterImage): Buffer | null {
  const pixels = image.width * image.height;
  if (
    !Number.isSafeInteger(pixels) ||
    pixels <= 0 ||
    pixels > MAX_IMAGE_PIXELS
  ) {
    return null;
  }
  const channels = image.data.length / pixels;
  if (![1, 3, 4].includes(channels)) return null;
  const stride = image.width * channels;
  const scanlines = Buffer.alloc((stride + 1) * image.height);
  for (let row = 0; row < image.height; row += 1) {
    const target = row * (stride + 1);
    scanlines[target] = 0;
    Buffer.from(
      image.data.buffer,
      image.data.byteOffset + row * stride,
      stride,
    ).copy(scanlines, target + 1);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(image.width, 0);
  header.writeUInt32BE(image.height, 4);
  header[8] = 8;
  header[9] = channels === 1 ? 0 : channels === 3 ? 2 : 6;
  const encoded = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(scanlines)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
  return encoded.length <= MAX_ENCODED_BYTES ? encoded : null;
}

function rasterImage(value: unknown): RasterImage | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  const width = record.width;
  const height = record.height;
  const data = record.data;
  if (
    typeof width !== "number" ||
    typeof height !== "number" ||
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width <= 0 ||
    height <= 0 ||
    (!ArrayBuffer.isView(data) && !Buffer.isBuffer(data))
  ) {
    return null;
  }
  const bytes = Buffer.isBuffer(data)
    ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
    : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  return { data: bytes, height, width };
}

async function resolvePdfObject(page: unknown, id: string): Promise<unknown> {
  if (typeof page !== "object" || page === null || !("objs" in page)) {
    return null;
  }
  const store = page.objs as {
    get(objectId: string, callback?: (value: unknown) => void): unknown;
  };
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: unknown) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    try {
      const immediate = store.get(id, finish);
      if (immediate !== undefined) finish(immediate);
    } catch {
      finish(null);
    }
  });
}

function operatorArguments(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}

export async function readPdfEmbeddedImages(
  file: ParserFile,
): Promise<readonly PdfEmbeddedImage[]> {
  const deadline = parserDeadline();
  const buffer = await readParserFile(file);
  assertParserActive(file, deadline);
  const loadingTask = getDocument({
    data: new Uint8Array(buffer),
    disableFontFace: true,
    useWorkerFetch: false,
  });
  const document = await withinParserDeadline(
    loadingTask.promise,
    file,
    deadline,
    () => void loadingTask.destroy(),
  );
  try {
    if (document.numPages > MAX_PDF_PAGES) {
      throw new Error(`PDF exceeds the ${MAX_PDF_PAGES}-page limit.`);
    }
    const images: PdfEmbeddedImage[] = [];
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
      assertParserActive(file, deadline);
      const page = await withinParserDeadline(
        document.getPage(pageNumber),
        file,
        deadline,
      );
      const operatorList = await withinParserDeadline(
        page.getOperatorList(),
        file,
        deadline,
      );
      const seen = new Set<string>();
      for (let index = 0; index < operatorList.fnArray.length; index += 1) {
        const operation = operatorList.fnArray[index];
        const args = operatorArguments(operatorList.argsArray[index]);
        let objectId = `inline-${index}`;
        let value: unknown = null;
        if (operation === OPS.paintInlineImageXObject) {
          value = args[0];
        } else if (operation === OPS.paintImageXObject) {
          assertParserActive(file, deadline);
          if (typeof args[0] !== "string") continue;
          objectId = args[0];
          if (seen.has(objectId)) continue;
          value = await withinParserDeadline(
            resolvePdfObject(page, objectId),
            file,
            deadline,
          );
        } else {
          continue;
        }
        seen.add(objectId);
        const raster = rasterImage(value);
        if (
          !raster ||
          raster.width < 40 ||
          raster.height < 40 ||
          raster.width / raster.height > 8 ||
          raster.height / raster.width > 8
        ) {
          continue;
        }
        const data = encodePng(raster);
        if (!data) continue;
        images.push({
          data,
          mediaType: "image/png",
          objectId,
          page: pageNumber,
          pixelHeight: raster.height,
          pixelWidth: raster.width,
        });
      }
      page.cleanup();
    }
    return images;
  } finally {
    await loadingTask.destroy();
  }
}
