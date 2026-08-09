import type { ErrorCode, ProblemDetails } from "@po-flow/contracts";
import type { FastifyError, FastifyInstance, FastifyRequest } from "fastify";

export class ApplicationError extends Error {
  readonly code: ErrorCode;
  readonly meta: Record<string, unknown> | undefined;
  readonly statusCode: number;

  constructor(options: {
    code: ErrorCode;
    message: string;
    meta?: Record<string, unknown> | undefined;
    statusCode: number;
  }) {
    super(options.message);
    this.name = "ApplicationError";
    this.code = options.code;
    this.meta = options.meta;
    this.statusCode = options.statusCode;
  }
}

function problemDetails(
  request: FastifyRequest,
  options: {
    code: ErrorCode;
    detail: string;
    status: number;
    title: string;
    errors?: ProblemDetails["errors"];
    meta?: ProblemDetails["meta"];
  },
): ProblemDetails {
  return {
    type: `https://po-flow.example/problems/${options.code.toLowerCase()}`,
    title: options.title,
    status: options.status,
    detail: options.detail,
    instance: request.url,
    code: options.code,
    requestId: request.id,
    ...(options.meta ? { meta: options.meta } : {}),
    ...(options.errors ? { errors: options.errors } : {}),
  };
}

function validationErrors(error: FastifyError): ProblemDetails["errors"] {
  return error.validation?.map((issue) => ({
    path:
      issue.instancePath ||
      issue.params.missingProperty?.toString() ||
      "request",
    message: issue.message ?? "Invalid value",
  }));
}

function isValidationError(error: unknown): error is FastifyError {
  if (typeof error !== "object" || error === null || !("validation" in error)) {
    return false;
  }

  return Array.isArray((error as { validation?: unknown }).validation);
}

function hasStatusCode(error: unknown): error is { statusCode: number } {
  return (
    typeof error === "object" &&
    error !== null &&
    "statusCode" in error &&
    typeof error.statusCode === "number"
  );
}

export function registerErrorHandlers(app: FastifyInstance): void {
  app.setNotFoundHandler((request, reply) => {
    return reply
      .status(404)
      .type("application/problem+json")
      .send(
        problemDetails(request, {
          code: "NOT_FOUND",
          detail: "The requested resource does not exist.",
          status: 404,
          title: "Not found",
        }),
      );
  });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ApplicationError) {
      return reply
        .status(error.statusCode)
        .type("application/problem+json")
        .send(
          problemDetails(request, {
            code: error.code,
            detail: error.message,
            meta: error.meta,
            status: error.statusCode,
            title: error.name,
          }),
        );
    }

    if (isValidationError(error)) {
      return reply
        .status(400)
        .type("application/problem+json")
        .send(
          problemDetails(request, {
            code: "VALIDATION_ERROR",
            detail: "The request contains invalid data.",
            status: 400,
            title: "Validation error",
            errors: validationErrors(error),
          }),
        );
    }

    if (hasStatusCode(error) && error.statusCode === 429) {
      return reply
        .status(429)
        .type("application/problem+json")
        .send(
          problemDetails(request, {
            code: "RATE_LIMITED",
            detail: "Too many requests. Please try again later.",
            status: 429,
            title: "Rate limited",
          }),
        );
    }

    if (
      hasStatusCode(error) &&
      error.statusCode >= 400 &&
      error.statusCode < 500
    ) {
      const clientError: Pick<ProblemDetails, "code" | "detail" | "title"> =
        error.statusCode === 401
          ? {
              code: "UNAUTHORIZED",
              detail: "Authentication is required.",
              title: "Unauthorized",
            }
          : error.statusCode === 403
            ? {
                code: "FORBIDDEN",
                detail: "You are not allowed to perform this action.",
                title: "Forbidden",
              }
            : error.statusCode === 404
              ? {
                  code: "NOT_FOUND",
                  detail: "The requested resource does not exist.",
                  title: "Not found",
                }
              : {
                  code: "VALIDATION_ERROR",
                  detail: "The request contains invalid data.",
                  title: "Validation error",
                };

      return reply
        .status(error.statusCode)
        .type("application/problem+json")
        .send(
          problemDetails(request, {
            ...clientError,
            status: error.statusCode,
          }),
        );
    }

    request.log.error({ err: error }, "Unhandled request error");
    return reply
      .status(500)
      .type("application/problem+json")
      .send(
        problemDetails(request, {
          code: "INTERNAL_ERROR",
          detail: "An unexpected error occurred.",
          status: 500,
          title: "Internal server error",
        }),
      );
  });
}
