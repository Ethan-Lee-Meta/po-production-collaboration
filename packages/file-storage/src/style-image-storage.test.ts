import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";

import { LocalFileStorage } from "./local-file-storage.js";
import {
  StyleImageTooLargeError,
  UnsupportedStyleImageError,
} from "./types.js";

const roots: string[] = [];

async function storage() {
  const root = await mkdtemp(path.join(tmpdir(), "po-flow-style-image-"));
  roots.push(root);
  const result = new LocalFileStorage(root);
  await result.initialize();
  return result;
}

afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

describe("LocalFileStorage style images", () => {
  it("stores valid PNG content by hash and deduplicates identical bytes", async () => {
    const target = await storage();
    const png = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.from("fixture"),
    ]);
    const first = await target.storeStyleImage({
      stream: Readable.from(png),
      originalName: "style.png",
      declaredMediaType: "image/png",
      maxBytes: 1_024,
    });
    const second = await target.storeStyleImage({
      stream: Readable.from(png),
      originalName: "replacement.png",
      declaredMediaType: "image/png",
      maxBytes: 1_024,
    });
    expect(first).toMatchObject({ created: true, mediaType: "image/png" });
    expect(second).toMatchObject({
      created: false,
      sha256: first.sha256,
      storageKey: first.storageKey,
    });
  });

  it("rejects declared images whose content signature is invalid", async () => {
    const target = await storage();
    await expect(
      target.storeStyleImage({
        stream: Readable.from(Buffer.from("not-an-image")),
        originalName: "style.png",
        declaredMediaType: "image/png",
        maxBytes: 1_024,
      }),
    ).rejects.toBeInstanceOf(UnsupportedStyleImageError);
  });

  it("enforces an independent style-image size limit", async () => {
    const target = await storage();
    await expect(
      target.storeStyleImage({
        stream: Readable.from(
          Buffer.concat([
            Buffer.from([0xff, 0xd8, 0xff]),
            Buffer.alloc(32, 1),
          ]),
        ),
        originalName: "style.jpg",
        declaredMediaType: "image/jpeg",
        maxBytes: 8,
      }),
    ).rejects.toBeInstanceOf(StyleImageTooLargeError);
  });
});
