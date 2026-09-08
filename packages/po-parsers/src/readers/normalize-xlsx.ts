import JSZip from "jszip";
import { SaxesParser } from "saxes";

const SPREADSHEET_NS =
  "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const RELATIONSHIP_NS =
  "http://schemas.openxmlformats.org/package/2006/relationships";

interface XmlElement {
  name: string;
  local: string;
  uri: string;
  attributes: Record<string, string>;
  children: (XmlElement | string)[];
}

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function serialize(node: XmlElement | string): string {
  if (typeof node === "string") return escapeXml(node);
  const attributes = Object.entries(node.attributes)
    .map(([key, value]) => ` ${key}="${escapeXml(value)}"`)
    .join("");
  return `<${node.name}${attributes}>${node.children.map(serialize).join("")}</${node.name}>`;
}

function elements(node: XmlElement): XmlElement[] {
  return node.children.filter(
    (child): child is XmlElement => typeof child !== "string",
  );
}

function cellContent(node: XmlElement): string {
  // A repeated text cell can carry a different visual style. Numeric styles
  // remain significant because they can distinguish dates from quantities.
  const attributes = { ...node.attributes };
  if (["str", "s", "inlineStr"].includes(attributes.t ?? ""))
    delete attributes.s;
  return serialize({ ...node, attributes });
}

function mergeRows(sheetData: XmlElement): boolean {
  const rows = new Map<number, XmlElement>();
  let changed = false;
  for (const row of elements(sheetData)) {
    if (row.uri !== SPREADSHEET_NS || row.local !== "row") continue;
    const number = Number(row.attributes.r);
    if (!Number.isInteger(number) || number < 1 || number > 20_000) {
      throw new Error("Invalid or excessive XLSX row number.");
    }
    const existing = rows.get(number);
    if (!existing) {
      rows.set(number, row);
      continue;
    }
    changed = true;
    const cells = new Map(
      elements(existing).map((cell) => [cell.attributes.r, cell]),
    );
    for (const cell of elements(row)) {
      const previous = cells.get(cell.attributes.r);
      if (previous && cellContent(previous) !== cellContent(cell)) {
        throw new Error(
          `Conflicting duplicate XLSX cell ${cell.attributes.r}.`,
        );
      }
      if (!previous) {
        existing.children.push(cell);
        cells.set(cell.attributes.r, cell);
      }
    }
  }
  if (changed)
    sheetData.children = [...rows.entries()]
      .sort(([a], [b]) => a - b)
      .map(([, row]) => row);
  return changed;
}

/** Normalize only a validated OOXML parsing copy, never the stored source file. */
export function normalizeXlsxXml(xml: string): string {
  const parser = new SaxesParser({ xmlns: true });
  const stack: XmlElement[] = [];
  let root: XmlElement | undefined;
  let changed = false;
  let count = 0;
  parser.on("doctype", () => {
    throw new Error("DOCTYPE is not allowed in XLSX XML.");
  });
  parser.on("opentag", (tag) => {
    if (++count > 1_000_000 || stack.length > 100)
      throw new Error("XLSX XML exceeds structural limits.");
    const canonical = tag.uri === SPREADSHEET_NS || tag.uri === RELATIONSHIP_NS;
    const attributes = Object.fromEntries(
      Object.values(tag.attributes).map((attribute) => [
        attribute.name,
        attribute.value,
      ]),
    );
    if (canonical && tag.prefix) {
      changed = true;
      attributes.xmlns = tag.uri;
    }
    const node: XmlElement = {
      name: canonical ? tag.local : tag.name,
      local: tag.local,
      uri: tag.uri,
      attributes,
      children: [],
    };
    const parent = stack.at(-1);
    if (parent) parent.children.push(node);
    else root = node;
    stack.push(node);
  });
  const text = (value: string) => {
    stack.at(-1)?.children.push(value);
  };
  parser.on("text", text);
  parser.on("cdata", text);
  parser.on("closetag", () => {
    const node = stack.pop();
    if (node?.uri === SPREADSHEET_NS && node.local === "sheetData")
      changed = mergeRows(node) || changed;
  });
  parser.write(xml).close();
  if (!root) throw new Error("XLSX XML has no root element.");
  return changed
    ? `<?xml version="1.0" encoding="UTF-8"?>${serialize(root)}`
    : xml;
}

export async function normalizeXlsx(buffer: Buffer): Promise<Buffer> {
  const zip = await JSZip.loadAsync(buffer);
  let changed = false;
  for (const entry of Object.values(zip.files)) {
    if (
      entry.dir ||
      !/^xl\/(workbook\.xml|styles\.xml|sharedStrings\.xml|worksheets\/[^/]+\.xml|_rels\/workbook\.xml\.rels)$/.test(
        entry.name,
      )
    )
      continue;
    const xml = await entry.async("string");
    const normalized = normalizeXlsxXml(xml);
    if (normalized !== xml) {
      zip.file(entry.name, normalized);
      changed = true;
    }
  }
  return changed
    ? zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" })
    : buffer;
}
