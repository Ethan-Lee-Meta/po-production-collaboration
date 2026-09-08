import type {
  DetectionResult,
  ParserFile,
  ParserRunResult,
  PurchaseOrderParser,
} from "./contracts.js";
import { extractMasterDataCandidates } from "./master-data-candidates.js";
import { extractStyleImages } from "./style-image-extractor.js";

interface DetectedParser {
  detection: DetectionResult;
  parser: PurchaseOrderParser;
  failedParserKeys?: readonly string[];
}

function validateConfidence(confidence: number, parserKey: string): void {
  if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) {
    throw new RangeError(
      `Parser ${parserKey} returned a confidence outside the 0-1 range.`,
    );
  }
}

function compareDetected(left: DetectedParser, right: DetectedParser): number {
  const confidence = right.detection.confidence - left.detection.confidence;
  if (confidence !== 0) {
    return confidence;
  }
  const priority = (right.parser.priority ?? 0) - (left.parser.priority ?? 0);
  if (priority !== 0) {
    return priority;
  }
  const key = left.parser.key.localeCompare(right.parser.key);
  return key !== 0
    ? key
    : right.parser.version.localeCompare(left.parser.version);
}

export class ParserRegistry {
  private readonly parsers: readonly PurchaseOrderParser[];

  constructor(
    parsers: readonly PurchaseOrderParser[],
    private readonly fallback: PurchaseOrderParser,
    private readonly minimumConfidence = 0.65,
  ) {
    if (minimumConfidence < 0 || minimumConfidence > 1) {
      throw new RangeError("minimumConfidence must be between 0 and 1");
    }
    const identities = new Set<string>();
    for (const parser of [...parsers, fallback]) {
      const identity = `${parser.key}@${parser.version}`;
      if (identities.has(identity)) {
        throw new Error(`Duplicate parser registration: ${identity}`);
      }
      identities.add(identity);
    }
    this.parsers = [...parsers];
  }

  async select(file: ParserFile): Promise<DetectedParser> {
    const failedParserKeys: string[] = [];
    const detections = await Promise.all(
      this.parsers.map(async (parser): Promise<DetectedParser | null> => {
        try {
          const detection = await parser.detect(file);
          validateConfidence(detection.confidence, parser.key);
          return { detection, parser };
        } catch {
          failedParserKeys.push(parser.key);
          return null;
        }
      }),
    );
    const selected = detections
      .filter((result): result is DetectedParser => result !== null)
      .sort(compareDetected)[0];
    if (selected && selected.detection.confidence >= this.minimumConfidence) {
      return selected;
    }
    const fallbackDetection = await this.fallback.detect(file);
    validateConfidence(fallbackDetection.confidence, this.fallback.key);
    return {
      detection: fallbackDetection,
      parser: this.fallback,
      failedParserKeys: failedParserKeys.sort(),
    };
  }

  async parse(file: ParserFile): Promise<ParserRunResult> {
    const selected = await this.select(file);
    const fields = await selected.parser.extract(file);
    const drafts = await selected.parser.normalize(fields);
    const parserIssues = selected.parser.validate(drafts);
    const masterDataCandidates = extractMasterDataCandidates(
      fields,
      selected.detection,
    );
    if (selected.parser === this.fallback) {
      return {
        parserKey: selected.parser.key,
        parserVersion: selected.parser.version,
        detection: selected.detection,
        fields,
        drafts,
        issues: selected.failedParserKeys?.length
          ? [
              ...parserIssues,
              {
                code: "PARSER_DETECTION_FAILED",
                message: `文件读取或格式解析失败（${selected.failedParserKeys.join(", ")}），请检查文件内容，或使用 Excel 另存为 XLSX 后重试。`,
                severity: "review" as const,
              },
            ]
          : parserIssues,
        masterDataCandidates,
        styleImages: [],
      };
    }
    try {
      const extractedImages = await extractStyleImages(file, fields, drafts);
      return {
        parserKey: selected.parser.key,
        parserVersion: selected.parser.version,
        detection: selected.detection,
        fields,
        drafts,
        issues: [...parserIssues, ...extractedImages.issues],
        masterDataCandidates,
        styleImages: extractedImages.styleImages,
      };
    } catch {
      return {
        parserKey: selected.parser.key,
        parserVersion: selected.parser.version,
        detection: selected.detection,
        fields,
        drafts,
        issues: [
          ...parserIssues,
          {
            code: "STYLE_IMAGE_EXTRACTION_FAILED",
            fieldKey: "image",
            message:
              "来源文件中的图片无法安全提取，可继续核对 PO 并在导入后人工上传图片。",
            severity: "review",
          },
        ],
        masterDataCandidates,
        styleImages: [],
      };
    }
  }
}
