/**
 * Typed error hierarchy + the `{detail, code}` + status -> error mapper.
 *
 * Mirrors the Python SDK and the server's status map: callers `catch (e)` and
 * `instanceof NotFoundError` rather than inspect a raw status. The 403 error is
 * `PermissionDeniedError` (not `PermissionError`) to avoid clashing with common names.
 * The two server cases that arrive as 400 (`MaxFailuresReachedError`,
 * `EndpointInactiveError`) fall through to the generic `APIError` carrying `code`.
 */

export interface ApiErrorOptions {
  code?: string;
  statusCode?: number;
  detail?: string;
}

export class HookforgeError extends Error {
  readonly code?: string;
  readonly statusCode?: number;
  readonly detail?: string;

  constructor(message: string, options: ApiErrorOptions = {}) {
    super(message);
    this.name = "HookforgeError";
    this.code = options.code;
    this.statusCode = options.statusCode;
    this.detail = options.detail;
  }
}

/** An error carrying an HTTP response envelope (status + code). */
export class APIError extends HookforgeError {
  constructor(message: string, options: ApiErrorOptions = {}) {
    super(message, options);
    this.name = "APIError";
  }
}

export class AuthenticationError extends APIError {
  constructor(message: string, options: ApiErrorOptions = {}) {
    super(message, options);
    this.name = "AuthenticationError";
  }
}

export class PermissionDeniedError extends APIError {
  constructor(message: string, options: ApiErrorOptions = {}) {
    super(message, options);
    this.name = "PermissionDeniedError";
  }
}

export class NotFoundError extends APIError {
  constructor(message: string, options: ApiErrorOptions = {}) {
    super(message, options);
    this.name = "NotFoundError";
  }
}

export class ConflictError extends APIError {
  constructor(message: string, options: ApiErrorOptions = {}) {
    super(message, options);
    this.name = "ConflictError";
  }
}

export class PayloadTooLargeError extends APIError {
  constructor(message: string, options: ApiErrorOptions = {}) {
    super(message, options);
    this.name = "PayloadTooLargeError";
  }
}

export class ApiValidationError extends APIError {
  constructor(message: string, options: ApiErrorOptions = {}) {
    super(message, options);
    this.name = "ApiValidationError";
  }
}

export class RateLimitError extends APIError {
  /** The server's `Retry-After`, in seconds (if provided). */
  readonly retryAfter?: number;

  constructor(
    message: string,
    options: ApiErrorOptions & { retryAfter?: number } = {},
  ) {
    super(message, options);
    this.name = "RateLimitError";
    this.retryAfter = options.retryAfter;
  }
}

export class ServerError extends APIError {
  constructor(message: string, options: ApiErrorOptions = {}) {
    super(message, options);
    this.name = "ServerError";
  }
}

/** A network-level failure (timeout/abort, connection error) with no HTTP response. */
export class TransportError extends HookforgeError {
  constructor(message: string, options: ApiErrorOptions = {}) {
    super(message, options);
    this.name = "TransportError";
  }
}

/** Raised client-side, before any network call, when a JWT-only capability
 * (replay, the live stream) is used on an API-key client. */
export class AuthenticationRequiredError extends HookforgeError {
  constructor(message: string) {
    super(message);
    this.name = "AuthenticationRequiredError";
  }
}

/** The webhook signature did not verify (bad signature, malformed header, stale ts). */
export class SignatureVerificationError extends HookforgeError {
  constructor(message: string) {
    super(message);
    this.name = "SignatureVerificationError";
  }
}

type ApiErrorConstructor = new (
  message: string,
  options?: ApiErrorOptions,
) => APIError;

const STATUS_TO_ERROR: Record<number, ApiErrorConstructor> = {
  401: AuthenticationError,
  403: PermissionDeniedError,
  404: NotFoundError,
  409: ConflictError,
  413: PayloadTooLargeError,
  422: ApiValidationError,
};

export function errorFromStatus(
  statusCode: number,
  code: string,
  detail: string,
  retryAfter?: number,
): HookforgeError {
  const message = detail || code || `HTTP ${statusCode}`;
  if (statusCode === 429) {
    return new RateLimitError(message, {
      code,
      statusCode,
      detail,
      retryAfter,
    });
  }
  const Ctor =
    STATUS_TO_ERROR[statusCode] ??
    (statusCode >= 500 && statusCode < 600 ? ServerError : APIError);
  return new Ctor(message, { code, statusCode, detail });
}
