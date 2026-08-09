import { createPostgresConnectionString } from "@po-flow/database";
import { z } from "zod";

const configSchema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  LOG_LEVEL: z
    .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
    .default("info"),
  HOST: z.string().trim().min(1).default("127.0.0.1"),
  PORT: z.coerce.number().int().min(1).max(65_535).default(8080),
  DATABASE_URL: z.string().trim().min(1).optional(),
  DATABASE_HOST: z.string().trim().min(1).optional(),
  DATABASE_PORT: z.coerce.number().int().min(1).max(65_535).optional(),
  DATABASE_NAME: z.string().trim().min(1).optional(),
  DATABASE_USER: z.string().trim().min(1).optional(),
  DATABASE_PASSWORD: z.string().min(1).optional(),
  STORAGE_ROOT: z.string().trim().min(1).default(".data/storage"),
  PUBLIC_ORIGIN: z.url().default("http://127.0.0.1:4173"),
  SESSION_COOKIE_SECURE: z.enum(["true", "false"]).optional(),
  TRUST_PROXY_CIDRS: z.string().trim().min(1).default("loopback,uniquelocal"),
  SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(168).default(8),
  REMEMBERED_SESSION_TTL_DAYS: z.coerce
    .number()
    .int()
    .min(1)
    .max(30)
    .default(30),
  ROLE_PREVIEW_ENABLED: z.enum(["true", "false"]).default("false"),
  WECHAT_MINIAPP_APP_ID: z.string().trim().min(1).max(64).optional(),
  WECHAT_MINIAPP_APP_SECRET: z.string().trim().min(1).max(256).optional(),
  UPLOAD_MAX_BYTES: z.coerce
    .number()
    .int()
    .min(1_024)
    .max(100 * 1_024 * 1_024)
    .default(25 * 1_024 * 1_024),
  FILE_SCAN_MODE: z.enum(["structure-only", "clamav"]).optional(),
  CLAMAV_HOST: z.string().trim().min(1).default("clamav"),
  CLAMAV_PORT: z.coerce.number().int().min(1).max(65_535).default(3310),
  CLAMAV_TIMEOUT_MILLISECONDS: z.coerce
    .number()
    .int()
    .min(100)
    .max(120_000)
    .default(30_000),
});

export interface AppConfig {
  nodeEnv: z.infer<typeof configSchema>["NODE_ENV"];
  logLevel: z.infer<typeof configSchema>["LOG_LEVEL"];
  host: string;
  port: number;
  databaseUrl: string;
  storageRoot: string;
  publicOrigin: string;
  sessionCookieSecure: boolean;
  trustedProxyCidrs?: readonly string[];
  sessionTtlHours: number;
  rememberedSessionTtlDays?: number;
  rolePreviewEnabled: boolean;
  wechatMiniappAppId?: string;
  wechatMiniappAppSecret?: string;
  uploadMaxBytes: number;
  fileScanMode?: "structure-only" | "clamav";
  clamavHost?: string;
  clamavPort?: number;
  clamavTimeoutMilliseconds?: number;
}

export class ConfigurationError extends Error {
  readonly fields: readonly string[];

  constructor(fields: readonly string[]) {
    super(`Invalid application configuration: ${fields.join(", ")}`);
    this.name = "ConfigurationError";
    this.fields = fields;
  }
}

function databaseUrlFromComponents(data: z.infer<typeof configSchema>): string {
  const required = [
    ["DATABASE_HOST", data.DATABASE_HOST],
    ["DATABASE_PORT", data.DATABASE_PORT],
    ["DATABASE_NAME", data.DATABASE_NAME],
    ["DATABASE_USER", data.DATABASE_USER],
    ["DATABASE_PASSWORD", data.DATABASE_PASSWORD],
  ] as const;
  const missing = required
    .filter(([, value]) => value === undefined)
    .map(([name]) => name);
  if (missing.length > 0) {
    throw new ConfigurationError(missing);
  }

  const database = data.DATABASE_NAME;
  const host = data.DATABASE_HOST;
  const password = data.DATABASE_PASSWORD;
  const port = data.DATABASE_PORT;
  const username = data.DATABASE_USER;
  if (
    database === undefined ||
    host === undefined ||
    password === undefined ||
    port === undefined ||
    username === undefined
  ) {
    throw new ConfigurationError(missing);
  }

  return createPostgresConnectionString({
    database,
    host,
    password,
    port,
    username,
  });
}

export function loadConfig(environment: NodeJS.ProcessEnv): AppConfig {
  const parsed = configSchema.safeParse(environment);
  if (!parsed.success) {
    throw new ConfigurationError([
      ...new Set(
        parsed.error.issues.map(({ path }) => String(path[0] ?? "environment")),
      ),
    ]);
  }

  const sessionCookieSecure =
    parsed.data.SESSION_COOKIE_SECURE === undefined
      ? parsed.data.NODE_ENV === "production"
      : parsed.data.SESSION_COOKIE_SECURE === "true";
  if (
    parsed.data.NODE_ENV === "production" &&
    new URL(parsed.data.PUBLIC_ORIGIN).protocol !== "https:"
  ) {
    throw new ConfigurationError(["PUBLIC_ORIGIN"]);
  }
  if (parsed.data.NODE_ENV === "production" && !sessionCookieSecure) {
    throw new ConfigurationError(["SESSION_COOKIE_SECURE"]);
  }
  const hasWechatAppId = Boolean(parsed.data.WECHAT_MINIAPP_APP_ID);
  const hasWechatSecret = Boolean(parsed.data.WECHAT_MINIAPP_APP_SECRET);
  if (hasWechatAppId !== hasWechatSecret) {
    throw new ConfigurationError([
      hasWechatAppId ? "WECHAT_MINIAPP_APP_SECRET" : "WECHAT_MINIAPP_APP_ID",
    ]);
  }
  const trustedProxyCidrs = parsed.data.TRUST_PROXY_CIDRS.split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  const databaseUrl =
    parsed.data.DATABASE_URL ?? databaseUrlFromComponents(parsed.data);
  const fileScanMode =
    parsed.data.FILE_SCAN_MODE ??
    (parsed.data.NODE_ENV === "production" ? "clamav" : "structure-only");
  if (parsed.data.NODE_ENV === "production" && fileScanMode !== "clamav") {
    throw new ConfigurationError(["FILE_SCAN_MODE"]);
  }

  return {
    nodeEnv: parsed.data.NODE_ENV,
    logLevel: parsed.data.LOG_LEVEL,
    host: parsed.data.HOST,
    port: parsed.data.PORT,
    databaseUrl,
    storageRoot: parsed.data.STORAGE_ROOT,
    publicOrigin: parsed.data.PUBLIC_ORIGIN,
    sessionCookieSecure,
    sessionTtlHours: parsed.data.SESSION_TTL_HOURS,
    rememberedSessionTtlDays: parsed.data.REMEMBERED_SESSION_TTL_DAYS,
    trustedProxyCidrs,
    rolePreviewEnabled:
      parsed.data.NODE_ENV === "development" &&
      parsed.data.ROLE_PREVIEW_ENABLED === "true",
    ...(parsed.data.WECHAT_MINIAPP_APP_ID &&
    parsed.data.WECHAT_MINIAPP_APP_SECRET
      ? {
          wechatMiniappAppId: parsed.data.WECHAT_MINIAPP_APP_ID,
          wechatMiniappAppSecret: parsed.data.WECHAT_MINIAPP_APP_SECRET,
        }
      : {}),
    uploadMaxBytes: parsed.data.UPLOAD_MAX_BYTES,
    fileScanMode,
    clamavHost: parsed.data.CLAMAV_HOST,
    clamavPort: parsed.data.CLAMAV_PORT,
    clamavTimeoutMilliseconds: parsed.data.CLAMAV_TIMEOUT_MILLISECONDS,
  };
}
