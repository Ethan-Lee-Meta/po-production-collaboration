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
  DATABASE_URL: z.string().trim().min(1),
  STORAGE_ROOT: z.string().trim().min(1).default(".data/storage"),
  PUBLIC_ORIGIN: z.url().default("http://127.0.0.1:4173"),
  SESSION_COOKIE_SECURE: z.enum(["true", "false"]).optional(),
  SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(168).default(8),
  ROLE_PREVIEW_ENABLED: z.enum(["true", "false"]).default("false"),
  WECHAT_MINIAPP_APP_ID: z.string().trim().min(1).max(64).optional(),
  WECHAT_MINIAPP_APP_SECRET: z.string().trim().min(1).max(256).optional(),
  UPLOAD_MAX_BYTES: z.coerce
    .number()
    .int()
    .min(1_024)
    .max(100 * 1_024 * 1_024)
    .default(25 * 1_024 * 1_024),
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
  sessionTtlHours: number;
  rolePreviewEnabled: boolean;
  wechatMiniappAppId?: string;
  wechatMiniappAppSecret?: string;
  uploadMaxBytes: number;
}

export class ConfigurationError extends Error {
  readonly fields: readonly string[];

  constructor(fields: readonly string[]) {
    super(`Invalid application configuration: ${fields.join(", ")}`);
    this.name = "ConfigurationError";
    this.fields = fields;
  }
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

  return {
    nodeEnv: parsed.data.NODE_ENV,
    logLevel: parsed.data.LOG_LEVEL,
    host: parsed.data.HOST,
    port: parsed.data.PORT,
    databaseUrl: parsed.data.DATABASE_URL,
    storageRoot: parsed.data.STORAGE_ROOT,
    publicOrigin: parsed.data.PUBLIC_ORIGIN,
    sessionCookieSecure,
    sessionTtlHours: parsed.data.SESSION_TTL_HOURS,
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
  };
}
