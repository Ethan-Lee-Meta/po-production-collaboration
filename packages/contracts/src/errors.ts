import { z } from "zod";

export const errorCodeSchema = z.enum([
  "VALIDATION_ERROR",
  "NOT_FOUND",
  "CONFLICT",
  "UNAUTHORIZED",
  "FORBIDDEN",
  "INVALID_CREDENTIALS",
  "PASSWORD_CHANGE_REQUIRED",
  "CSRF_INVALID",
  "RATE_LIMITED",
  "INTERNAL_ERROR",
  "MAINTENANCE_MODE",
  "PO_CANCELLED",
  "UPSTREAM_LIMIT_EXCEEDED",
  "OVERPRODUCTION_CONFIRMATION_REQUIRED",
  "IDEMPOTENCY_KEY_REUSED",
  "DUPLICATE_FILE",
  "FILE_TOO_LARGE",
  "UNSUPPORTED_FILE_TYPE",
  "TEMPLATE_UNAVAILABLE",
  "DOCUMENT_SELECTION_INVALID",
  "MINIAPP_AUTH_NOT_CONFIGURED",
  "MINIAPP_CODE_INVALID",
  "MINIAPP_INVITATION_INVALID",
  "MINIAPP_WECHAT_UNAVAILABLE",
]);

export type ErrorCode = z.infer<typeof errorCodeSchema>;

export const problemDetailsSchema = z.object({
  type: z.string().default("about:blank"),
  title: z.string(),
  status: z.int().min(400).max(599),
  detail: z.string(),
  instance: z.string().optional(),
  code: errorCodeSchema,
  requestId: z.string(),
  meta: z.record(z.string(), z.unknown()).optional(),
  errors: z
    .array(
      z.object({
        path: z.string(),
        message: z.string(),
      }),
    )
    .optional(),
});

export type ProblemDetails = z.infer<typeof problemDetailsSchema>;
