import { deflateRawSync } from "node:zlib";

import { describe, expect, it } from "vitest";

import {
  DEFAULT_OOXML_POLICY,
  inspectOoxmlBuffer,
  OoxmlPolicyError,
} from "./ooxml-policy.js";

interface ZipFixtureEntry {
  contents: Buffer | string;
  flags?: number;
  name: string;
  stored?: boolean;
}

function zip(entries: readonly ZipFixtureEntry[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let localOffset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name);
    const contents = Buffer.isBuffer(entry.contents)
      ? entry.contents
      : Buffer.from(entry.contents);
    const compressed = entry.stored ? contents : deflateRawSync(contents);
    const method = entry.stored ? 0 : 8;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(entry.flags ?? 0, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(contents.length, 22);
    local.writeUInt16LE(name.length, 26);
    localParts.push(local, name, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(entry.flags ?? 0, 8);
    central.writeUInt16LE(method, 10);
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

function workbook(extra: readonly ZipFixtureEntry[] = []): Buffer {
  return zip([
    {
      name: "[Content_Types].xml",
      contents:
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types" />',
    },
    {
      name: "_rels/.rels",
      contents:
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships" />',
    },
    { name: "xl/workbook.xml", contents: "<workbook />" },
    ...extra,
  ]);
}

function rejectionCode(operation: () => void): string | undefined {
  try {
    operation();
    return undefined;
  } catch (error) {
    expect(error).toBeInstanceOf(OoxmlPolicyError);
    return (error as OoxmlPolicyError).code;
  }
}

describe("OOXML central-directory policy", () => {
  it("accepts a bounded workbook package without expanding worksheets", () => {
    expect(() => inspectOoxmlBuffer(workbook())).not.toThrow();
  });

  it("rejects entry counts, expanded totals, and compression bombs", () => {
    expect(
      rejectionCode(() =>
        inspectOoxmlBuffer(workbook(), {
          ...DEFAULT_OOXML_POLICY,
          maxEntries: 2,
        }),
      ),
    ).toBe("LIMIT_EXCEEDED");
    expect(
      rejectionCode(() =>
        inspectOoxmlBuffer(workbook(), {
          ...DEFAULT_OOXML_POLICY,
          maxTotalUncompressedBytes: 10,
        }),
      ),
    ).toBe("LIMIT_EXCEEDED");
    expect(
      rejectionCode(() =>
        inspectOoxmlBuffer(
          workbook([
            {
              name: "xl/sharedStrings.xml",
              contents: Buffer.alloc(200_000, 65),
            },
          ]),
        ),
      ),
    ).toBe("LIMIT_EXCEEDED");
  });

  it("rejects macros, embedded objects, encrypted entries, and external links", () => {
    expect(
      rejectionCode(() =>
        inspectOoxmlBuffer(
          workbook([{ name: "xl/vbaProject.bin", contents: "macro" }]),
        ),
      ),
    ).toBe("ACTIVE_CONTENT");
    expect(
      rejectionCode(() =>
        inspectOoxmlBuffer(
          workbook([{ name: "xl/embeddings/oleObject1.bin", contents: "ole" }]),
        ),
      ),
    ).toBe("ACTIVE_CONTENT");
    expect(
      rejectionCode(() =>
        inspectOoxmlBuffer(
          zip([
            {
              name: "[Content_Types].xml",
              contents: "<Types />",
              flags: 1,
            },
            { name: "_rels/.rels", contents: "<Relationships />" },
            { name: "xl/workbook.xml", contents: "<workbook />" },
          ]),
        ),
      ),
    ).toBe("ENCRYPTED");
    expect(
      rejectionCode(() =>
        inspectOoxmlBuffer(
          workbook([
            {
              name: "xl/_rels/workbook.xml.rels",
              contents:
                '<Relationship TargetMode="External" Target="https://example.com/data" />',
            },
          ]),
        ),
      ),
    ).toBe("EXTERNAL_RELATIONSHIP");
  });

  it("rejects malformed ZIPs and packages without workbook core parts", () => {
    expect(
      rejectionCode(() => inspectOoxmlBuffer(Buffer.from("PK not a zip"))),
    ).toBe("INVALID_ARCHIVE");
    expect(
      rejectionCode(() =>
        inspectOoxmlBuffer(
          zip([{ name: "[Content_Types].xml", contents: "x" }]),
        ),
      ),
    ).toBe("MISSING_CORE_PART");
  });
});
