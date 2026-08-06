import { createHash } from "node:crypto";
import path from "node:path";

import type {
  ExtractedField,
  ExtractedStyleImage,
  NormalizedPurchaseOrderDraft,
  ParserFile,
  ParserValidationIssue,
} from "./contracts.js";
import {
  readPdfEmbeddedImages,
  type PdfEmbeddedImage,
} from "./readers/pdf-image-reader.js";
import {
  readXlsxEmbeddedImages,
  type XlsxEmbeddedImage,
} from "./readers/xlsx-reader.js";

const MIN_IMAGE_BYTES = 512;
const MAX_XLSX_DISTANCE = 120;
const MAX_AMBIGUOUS_PDF_IMAGES_PER_PAGE = 8;

export interface StyleImageExtractionResult {
  issues: readonly ParserValidationIssue[];
  styleImages: readonly ExtractedStyleImage[];
}

interface CellLocation {
  column: number;
  row: number;
  sheet: string;
}

function safeName(value: string): string {
  const normalized = value
    .normalize("NFKC")
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  return normalized || "style";
}

function sourceBaseName(file: ParserFile): string {
  return safeName(
    path.basename(file.originalName, path.extname(file.originalName)),
  );
}

function imageArea(image: {
  pixelHeight?: number | undefined;
  pixelWidth?: number | undefined;
  data: Buffer;
}): number {
  return (
    (image.pixelHeight ?? 0) * (image.pixelWidth ?? 0) || image.data.length
  );
}

function likelyStyleImage(image: {
  data: Buffer;
  pixelHeight?: number | undefined;
  pixelWidth?: number | undefined;
}): boolean {
  if (image.data.length < MIN_IMAGE_BYTES) return false;
  if (image.pixelHeight && image.pixelWidth) {
    if (image.pixelHeight < 40 || image.pixelWidth < 40) return false;
    const ratio = image.pixelWidth / image.pixelHeight;
    if (ratio > 8 || ratio < 1 / 8) return false;
  }
  return true;
}

function candidateKey(
  kind: "pdf" | "xlsx",
  location: string,
  data: Buffer,
): string {
  const digest = createHash("sha256").update(data).digest("hex").slice(0, 20);
  return `${kind}:${safeName(location)}:${digest}`;
}

function columnNumber(value: string): number {
  let result = 0;
  for (const character of value.toUpperCase()) {
    result = result * 26 + character.charCodeAt(0) - 64;
  }
  return result;
}

function cellLocation(field: ExtractedField): CellLocation | null {
  const sheet = field.provenance.sheet;
  const cell = field.provenance.cell?.match(/^([A-Z]+)(\d+)$/i);
  if (!sheet || !cell) return null;
  return {
    column: columnNumber(cell[1] ?? ""),
    row: Number(cell[2]),
    sheet,
  };
}

function fieldsForDraft(
  fields: readonly ExtractedField[],
  draftKey: string,
  draftCount: number,
): readonly ExtractedField[] {
  const grouped = fields.filter((field) => field.groupKey === draftKey);
  return grouped.length > 0 || draftCount > 1 ? grouped : fields;
}

function xlsxDistance(
  image: XlsxEmbeddedImage,
  fields: readonly ExtractedField[],
): number | null {
  const locations = fields
    .map(cellLocation)
    .filter((value): value is CellLocation => value !== null)
    .filter((value) => value.sheet === image.sheet);
  if (locations.length === 0) return null;
  return Math.min(
    ...locations.map(
      (location) =>
        Math.abs(location.row - image.row) * 4 +
        Math.abs(location.column - image.column),
    ),
  );
}

function xlsxCandidate(
  file: ParserFile,
  draftKey: string,
  image: XlsxEmbeddedImage,
): ExtractedStyleImage {
  return {
    candidateKey: candidateKey(
      "xlsx",
      `${image.sheet}-${image.column}-${image.row}`,
      image.data,
    ),
    data: image.data,
    draftKey,
    eligibleDraftKeys: [draftKey],
    mediaType: image.mediaType,
    originalName: `${sourceBaseName(file)}-${safeName(draftKey)}.${image.originalExtension}`,
    pixelHeight: image.pixelHeight,
    pixelWidth: image.pixelWidth,
    provenance: {
      cell: `${image.column}:${image.row}`,
      sheet: image.sheet,
    },
  };
}

function xlsxStyleImages(
  file: ParserFile,
  embedded: readonly XlsxEmbeddedImage[],
  fields: readonly ExtractedField[],
  drafts: readonly NormalizedPurchaseOrderDraft[],
): ExtractedStyleImage[] {
  const draftKeys = drafts.flatMap((draft) =>
    typeof draft.draftKey === "string" && draft.draftKey.length > 0
      ? [draft.draftKey]
      : [],
  );
  const candidates = embedded.filter(likelyStyleImage);
  if (draftKeys.length === 0 || candidates.length === 0) return [];

  const assignments: Array<{
    draftKey: string;
    image: XlsxEmbeddedImage;
    score: number;
  }> = [];
  for (const draftKey of draftKeys) {
    const draftFields = fieldsForDraft(fields, draftKey, draftKeys.length);
    for (const image of candidates) {
      const distance = xlsxDistance(image, draftFields);
      if (distance === null) {
        if (draftKeys.length === 1) {
          assignments.push({ draftKey, image, score: 1_000 });
        }
        continue;
      }
      if (distance <= MAX_XLSX_DISTANCE) {
        assignments.push({ draftKey, image, score: distance });
      }
    }
  }

  assignments.sort(
    (left, right) =>
      left.score - right.score ||
      imageArea(right.image) - imageArea(left.image),
  );
  const usedDrafts = new Set<string>();
  const usedImages = new Set<XlsxEmbeddedImage>();
  const selected: ExtractedStyleImage[] = [];
  for (const assignment of assignments) {
    if (
      usedDrafts.has(assignment.draftKey) ||
      usedImages.has(assignment.image)
    ) {
      continue;
    }
    usedDrafts.add(assignment.draftKey);
    usedImages.add(assignment.image);
    selected.push(
      xlsxCandidate(file, assignment.draftKey, assignment.image),
    );
  }
  return selected;
}

function draftPages(
  fields: readonly ExtractedField[],
  draftKey: string,
  draftCount: number,
): readonly number[] {
  return [
    ...new Set(
      fieldsForDraft(fields, draftKey, draftCount).flatMap((field) =>
        typeof field.provenance.page === "number"
          ? [field.provenance.page]
          : [],
      ),
    ),
  ];
}

function pdfCandidate(
  file: ParserFile,
  image: PdfEmbeddedImage,
  eligibleDraftKeys: readonly string[],
  draftKey?: string,
): ExtractedStyleImage {
  const suffix = draftKey ? safeName(draftKey) : `candidate-${image.objectId}`;
  return {
    candidateKey: candidateKey(
      "pdf",
      `p${image.page}-${image.objectId}`,
      image.data,
    ),
    data: image.data,
    ...(draftKey ? { draftKey } : {}),
    eligibleDraftKeys,
    mediaType: image.mediaType,
    originalName: `${sourceBaseName(file)}-${suffix}-p${image.page}.png`,
    pixelHeight: image.pixelHeight,
    pixelWidth: image.pixelWidth,
    provenance: { page: image.page, sourceText: image.objectId },
  };
}

export function associatePdfStyleImages(
  file: ParserFile,
  embedded: readonly PdfEmbeddedImage[],
  fields: readonly ExtractedField[],
  drafts: readonly NormalizedPurchaseOrderDraft[],
): StyleImageExtractionResult {
  const draftKeys = drafts.flatMap((draft) =>
    typeof draft.draftKey === "string" && draft.draftKey.length > 0
      ? [draft.draftKey]
      : [],
  );
  const candidates = embedded.filter(likelyStyleImage);
  if (draftKeys.length === 0 || candidates.length === 0) {
    return { issues: [], styleImages: [] };
  }
  if (draftKeys.length === 1) {
    const draftKey = draftKeys[0] as string;
    const pages = draftPages(fields, draftKey, 1);
    const pageCandidates = candidates.filter(
      (image) => pages.length === 0 || pages.includes(image.page),
    );
    const selected = [
      ...(pageCandidates.length > 0 ? pageCandidates : candidates),
    ].sort((left, right) => imageArea(right) - imageArea(left))[0];
    return {
      issues: [],
      styleImages: selected
        ? [pdfCandidate(file, selected, [draftKey], draftKey)]
        : [],
    };
  }

  const draftsByPage = new Map<number, string[]>();
  for (const draftKey of draftKeys) {
    for (const page of draftPages(fields, draftKey, draftKeys.length)) {
      const current = draftsByPage.get(page) ?? [];
      current.push(draftKey);
      draftsByPage.set(page, current);
    }
  }
  const selected: ExtractedStyleImage[] = [];
  const ambiguousDrafts = new Set<string>();
  for (const [page, pageDrafts] of draftsByPage) {
    const pageImages = candidates
      .filter((image) => image.page === page)
      .sort((left, right) => imageArea(right) - imageArea(left));
    const pageImage = pageImages[0];
    if (!pageImage) continue;
    if (pageDrafts.length === 1) {
      const draftKey = pageDrafts[0] as string;
      selected.push(pdfCandidate(file, pageImage, [draftKey], draftKey));
    } else {
      for (const draftKey of pageDrafts) ambiguousDrafts.add(draftKey);
      selected.push(
        ...pageImages
          .slice(0, MAX_AMBIGUOUS_PDF_IMAGES_PER_PAGE)
          .map((image) => pdfCandidate(file, image, pageDrafts)),
      );
    }
  }
  const issues = [...ambiguousDrafts].map(
    (draftKey): ParserValidationIssue => ({
      code: "STYLE_IMAGE_AMBIGUOUS",
      draftKey,
      fieldKey: "image",
      message:
        "同一 PDF 页面包含多个 PO 条目，请在候选图片中选择该 PO 对应的款式图片，或明确选择暂不使用。",
      severity: "review",
    }),
  );
  return { issues, styleImages: selected };
}

export async function extractStyleImages(
  file: ParserFile,
  fields: readonly ExtractedField[],
  drafts: readonly NormalizedPurchaseOrderDraft[],
): Promise<StyleImageExtractionResult> {
  const extension = path.extname(file.originalName).toLowerCase();
  if (extension === ".xlsx") {
    return {
      issues: [],
      styleImages: xlsxStyleImages(
        file,
        await readXlsxEmbeddedImages(file),
        fields,
        drafts,
      ),
    };
  }
  if (extension === ".pdf") {
    return associatePdfStyleImages(
      file,
      await readPdfEmbeddedImages(file),
      fields,
      drafts,
    );
  }
  return { issues: [], styleImages: [] };
}
