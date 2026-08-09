import { deflateRawSync } from "node:zlib";
import { expect, test } from "@playwright/test";

import { csrfToken, login } from "./helpers.js";

function zip(entries: readonly { contents: string; name: string }[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name);
    const compressed = deflateRawSync(entry.contents);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(Buffer.byteLength(entry.contents), 22);
    local.writeUInt16LE(name.length, 26);
    localParts.push(local, name, compressed);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(Buffer.byteLength(entry.contents), 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, name);
    offset += local.length + name.length + compressed.length;
  }
  const directory = Buffer.concat(centralParts);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, directory, end]);
}

const workbookCore = [
  { contents: "<Types />", name: "[Content_Types].xml" },
  { contents: "<Relationships />", name: "_rels/.rels" },
  { contents: "<workbook />", name: "xl/workbook.xml" },
];

test("rejects active content and exposes asynchronous comment-import state", async ({
  page,
}) => {
  await login(page);
  const response = await page.request.post("/api/v1/imports", {
    headers: { "x-csrf-token": await csrfToken(page) },
    multipart: {
      file: {
        buffer: zip([
          ...workbookCore,
          { contents: "macro", name: "xl/vbaProject.bin" },
        ]),
        mimeType:
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        name: "malicious.xlsx",
      },
    },
  });
  expect(response.status()).toBe(415);

  const queued = await page.request.post("/api/v1/documents/comments/import", {
    headers: { "x-csrf-token": await csrfToken(page) },
    multipart: {
      file: {
        buffer: zip(workbookCore),
        mimeType:
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        name: "invalid-comments.xlsx",
      },
    },
  });
  expect(queued.status()).toBe(202);
  const id = (await queued.json()).id as string;
  await expect
    .poll(async () => {
      const status = await page.request.get(
        `/api/v1/documents/comments/imports/${id}`,
      );
      return (await status.json()).state;
    })
    .toBe("failed");
});
