import { createHash } from "node:crypto";
import { z } from "zod";

import { readValidatedJson, writeValidatedJson } from "./json-file.js";

const HASH = /^[0-9a-f]{64}$/;
const RELEASE = /^[0-9a-f]{7,40}$/;
const SCHEMA_HEAD = /^\d{4}_[a-z0-9_]+$/;

const sensitiveKey =
  /(authorization|cookie|credential|database.?url|encryption.?key|password|private.?key|secret|session|token|path|root|directory)/i;
const connectionString =
  /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?):\/\/[^\s]+/gi;
const bearerToken = /\bBearer\s+[^\s,;]+/gi;
const namedSecret =
  /\b(password|secret|token|authorization|cookie|private[_ -]?key)\s*[:=]\s*[^\s,;]+/gi;
const unixAbsolutePath = /(^|[\s("'])\/(?:[^\s)"']+\/?)+/g;
const windowsAbsolutePath = /\b[A-Za-z]:\\[^\s)"']+/g;

export function sanitizeReportText(value: string): string {
  return value
    .replace(connectionString, "[REDACTED_CONNECTION]")
    .replace(bearerToken, "Bearer [REDACTED]")
    .replace(namedSecret, "$1=[REDACTED]")
    .replace(windowsAbsolutePath, "[REDACTED_PATH]")
    .replace(unixAbsolutePath, "$1[REDACTED_PATH]")
    .slice(0, 1_000);
}

export function sanitizeReportValue(value: unknown, key = ""): unknown {
  if (sensitiveKey.test(key)) return "[REDACTED]";
  if (typeof value === "string") return sanitizeReportText(value);
  if (Array.isArray(value)) {
    return value.slice(0, 100).map((item) => sanitizeReportValue(item));
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .slice(0, 100)
        .map(([childKey, childValue]) => [
          childKey,
          sanitizeReportValue(childValue, childKey),
        ]),
    );
  }
  if (
    value === null ||
    typeof value === "boolean" ||
    typeof value === "number"
  ) {
    return value;
  }
  return String(value);
}

export const gateCheckSchema = z
  .object({
    key: z.string().regex(/^[a-z][a-z0-9._-]{0,99}$/),
    message: z.string().max(1_000),
    status: z.enum(["passed", "failed", "skipped"]),
  })
  .strict();

export const gateReportSchema = z
  .object({
    backupId: z
      .string()
      .regex(/^[0-9]{8}T[0-9]{6}Z-[0-9a-f]{8}$/)
      .optional(),
    checks: z.array(gateCheckSchema).max(200),
    completedAt: z.iso.datetime({ offset: true }).optional(),
    environment: z.string().trim().min(1).max(64),
    failure: z
      .object({
        code: z.string().regex(/^[A-Z][A-Z0-9_]{0,79}$/),
        message: z.string().max(1_000),
      })
      .strict()
      .optional(),
    instanceId: z.uuid().optional(),
    operation: z.enum([
      "backup",
      "deploy",
      "export",
      "import",
      "restore-rehearsal",
      "rollback",
    ]),
    operationId: z.uuid(),
    release: z
      .object({
        current: z.string().regex(RELEASE).nullable(),
        schemaHead: z.string().regex(SCHEMA_HEAD).nullable(),
        target: z.string().regex(RELEASE).nullable(),
      })
      .strict(),
    reportHash: z.string().regex(HASH).optional(),
    startedAt: z.iso.datetime({ offset: true }),
    status: z.enum(["in-progress", "succeeded", "failed", "blocked"]),
    version: z.literal(1),
  })
  .strict();

export type GateReport = z.infer<typeof gateReportSchema>;

function withoutReportHash(report: GateReport): Omit<GateReport, "reportHash"> {
  const { reportHash: _reportHash, ...value } = report;
  return value;
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  }
  if (value && typeof value === "object") {
    const entries = Object.entries(value)
      .filter(([, child]) => child !== undefined)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
    return `{${entries
      .map(([key, child]) => `${JSON.stringify(key)}:${canonicalJson(child)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

export function gateReportHash(report: GateReport): string {
  return createHash("sha256")
    .update(canonicalJson(withoutReportHash(report)))
    .digest("hex");
}

export function finalizeGateReport(report: GateReport): GateReport {
  const sanitized = sanitizeReportValue(report) as GateReport;
  const parsed = gateReportSchema.parse(sanitized);
  return gateReportSchema.parse({
    ...parsed,
    reportHash: gateReportHash(parsed),
  });
}

export function readGateReport(
  root: string,
  operationId: string,
): Promise<GateReport> {
  if (!z.uuid().safeParse(operationId).success) {
    return Promise.reject(new Error("Invalid operation identifier."));
  }
  return readValidatedJson({
    relativePath: `reports/${operationId}.json`,
    root,
    schema: gateReportSchema,
  }).then((report) => {
    if (report.status !== "in-progress" && !report.reportHash) {
      throw new Error("Completed gate report is missing its report hash.");
    }
    if (report.reportHash && report.reportHash !== gateReportHash(report)) {
      throw new Error("Gate report hash does not match its contents.");
    }
    return report;
  });
}

export function writeGateReport(
  root: string,
  report: GateReport,
): Promise<void> {
  const finalized = finalizeGateReport(report);
  return writeValidatedJson({
    relativePath: `reports/${finalized.operationId}.json`,
    root,
    schema: gateReportSchema,
    value: finalized,
  });
}
