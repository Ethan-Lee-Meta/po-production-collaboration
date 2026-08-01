import type { ErrorCode, ProblemDetails } from "@po-flow/contracts";
import type { FastifyError, FastifyInstance, FastifyRequest } from "fastify";

export class ApplicationError extends Error {
  readonly code: ErrorCode;
  readonly statusCode: number;

  constructor(options: {
    code: ErrorCode;
    message: string;
    statusCode: number;
  }) {
    super(options.message);
    this.name = "ApplicationError";
    this.code = options.code;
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

    request.log.error({ err: error }, "Unhandled request error");
    return reply
      .status(500)
      .type("application/problem+json")
      .send(
        problemDetails(request, {
          code: "CONFLICT",
          detail: "An unexpected error occurred.",
          status: 500,
          title: "Internal server error",
        }),
      );
  });
}
