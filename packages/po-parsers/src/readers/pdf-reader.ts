import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { readParserFile } from "../content-cache.js";
import type { ParserFile } from "../contracts.js";
import {
  assertParserActive,
  parserDeadline,
  withinParserDeadline,
} from "./parser-deadline.js";

export const MAX_PDF_PAGES = 100;

export interface PdfTextLine {
  page: number;
  text: string;
  x: number;
  y: number;
}

export interface PdfContent {
  fragments: readonly PdfTextFragment[];
  lines: readonly PdfTextLine[];
  pageCount: number;
  text: string;
}

export interface PdfTextFragment {
  page: number;
  text: string;
  width: number;
  x: number;
  y: number;
}

const documents = new WeakMap<ParserFile, Promise<PdfContent>>();

function isTextFragment(value: unknown): value is {
  str: string;
  transform: readonly number[];
  width: number;
} {
  return (
    typeof value === "object" &&
    value !== null &&
    "str" in value &&
    typeof value.str === "string" &&
    "transform" in value &&
    Array.isArray(value.transform) &&
    "width" in value &&
    typeof value.width === "number"
  );
}

function groupLines(fragments: readonly PdfTextFragment[], page: number) {
  const rows: PdfTextFragment[][] = [];
  for (const fragment of [...fragments].sort(
    (left, right) => right.y - left.y || left.x - right.x,
  )) {
    const row = rows.find(
      (candidate) =>
        Math.abs((candidate[0]?.y ?? fragment.y) - fragment.y) <= 2,
    );
    if (row) {
      row.push(fragment);
    } else {
      rows.push([fragment]);
    }
  }
  return rows.map((row): PdfTextLine => {
    const ordered = row.sort((left, right) => left.x - right.x);
    let text = "";
    let rightEdge = 0;
    for (const fragment of ordered) {
      const needsSpace = text.length > 0 && fragment.x - rightEdge > 1.5;
      text += `${needsSpace ? " " : ""}${fragment.text}`;
      rightEdge = Math.max(rightEdge, fragment.x + fragment.width);
    }
    return {
      page,
      text: text.replace(/\s+/g, " ").trim(),
      x: ordered[0]?.x ?? 0,
      y: ordered[0]?.y ?? 0,
    };
  });
}

async function extract(file: ParserFile): Promise<PdfContent> {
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
    const lines: PdfTextLine[] = [];
    const allFragments: PdfTextFragment[] = [];
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
      assertParserActive(file, deadline);
      const page = await withinParserDeadline(
        document.getPage(pageNumber),
        file,
        deadline,
      );
      const content = await withinParserDeadline(
        page.getTextContent(),
        file,
        deadline,
      );
      const fragments: PdfTextFragment[] = [];
      for (const item of content.items) {
        if (!isTextFragment(item) || item.str.trim().length === 0) {
          continue;
        }
        fragments.push({
          page: pageNumber,
          text: item.str,
          width: item.width,
          x: item.transform[4] ?? 0,
          y: item.transform[5] ?? 0,
        });
      }
      allFragments.push(...fragments);
      lines.push(...groupLines(fragments, pageNumber));
      page.cleanup();
    }
    return {
      fragments: allFragments,
      lines,
      pageCount: document.numPages,
      text: lines.map(({ text }) => text).join("\n"),
    };
  } finally {
    await loadingTask.destroy();
  }
}

export function readPdf(file: ParserFile): Promise<PdfContent> {
  const existing = documents.get(file);
  if (existing) {
    return existing;
  }
  const pending = extract(file);
  documents.set(file, pending);
  return pending;
}
