export type ErrorCode =
  | "VALIDATION_ERROR"
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "RESOURCE_NOT_FOUND"
  | "CONFLICT"
  | "STALE_VERSION"
  | "RATE_LIMITED"
  | "EXTERNAL_PROVIDER_ERROR"
  | "WORKFLOW_ERROR"
  | "INTERNAL_ERROR";

export interface PublicErrorPayload {
  code: ErrorCode;
  message: string;
  requestId: string;
  details?: Record<string, unknown>;
}

export class AppError extends Error {
  public readonly code: ErrorCode;
  public readonly statusCode: number;
  public readonly isRetryable: boolean;
  public readonly details?: Record<string, unknown>;

  constructor(params: {
    code: ErrorCode;
    message: string;
    statusCode: number;
    isRetryable?: boolean;
    details?: Record<string, unknown>;
    cause?: unknown;
  }) {
    super(params.message, params.cause ? { cause: params.cause } : undefined);
    this.name = this.constructor.name;
    this.code = params.code;
    this.statusCode = params.statusCode;
    this.isRetryable = params.isRetryable ?? false;
    this.details = params.details;
  }
}

export class ValidationError extends AppError {
  constructor(message = "Invalid input.", details?: Record<string, unknown>) {
    super({
      code: "VALIDATION_ERROR",
      message,
      statusCode: 400,
      details,
    });
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = "Authentication is required.") {
    super({
      code: "UNAUTHORIZED",
      message,
      statusCode: 401,
    });
  }
}

export class ForbiddenError extends AppError {
  constructor(message = "You do not have access to this resource.") {
    super({
      code: "FORBIDDEN",
      message,
      statusCode: 403,
    });
  }
}

export class NotFoundError extends AppError {
  constructor(message = "The requested resource was not found.") {
    super({
      code: "RESOURCE_NOT_FOUND",
      message,
      statusCode: 404,
    });
  }
}

export class ConflictError extends AppError {
  constructor(
    message = "The resource state conflicted with this operation.",
    code: ErrorCode = "CONFLICT",
  ) {
    super({
      code,
      message,
      statusCode: 409,
    });
  }
}

export class RateLimitError extends AppError {
  constructor(message = "Too many requests. Please try again later.") {
    super({
      code: "RATE_LIMITED",
      message,
      statusCode: 429,
      isRetryable: true,
    });
  }
}

export class ExternalProviderError extends AppError {
  constructor(
    message = "An external AI or service provider request failed.",
    isRetryable = true,
    cause?: unknown,
  ) {
    super({
      code: "EXTERNAL_PROVIDER_ERROR",
      message,
      statusCode: 502,
      isRetryable,
      cause,
    });
  }
}

export class InternalError extends AppError {
  constructor(message = "An unexpected internal error occurred.", cause?: unknown) {
    super({
      code: "INTERNAL_ERROR",
      message,
      statusCode: 500,
      cause,
    });
  }
}

export function toPublicError(
  error: unknown,
  requestId: string,
): {
  statusCode: number;
  body: { error: PublicErrorPayload };
} {
  if (error instanceof AppError) {
    return {
      statusCode: error.statusCode,
      body: {
        error: {
          code: error.code,
          message: error.message,
          requestId,
          ...(error.details ? { details: error.details } : {}),
        },
      },
    };
  }

  return {
    statusCode: 500,
    body: {
      error: {
        code: "INTERNAL_ERROR",
        message: "An unexpected internal error occurred.",
        requestId,
      },
    },
  };
}
