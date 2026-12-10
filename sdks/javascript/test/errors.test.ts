import { describe, expect, it } from "vitest";
import {
  APIError,
  ApiValidationError,
  AuthenticationError,
  ConflictError,
  HookforgeError,
  NotFoundError,
  PayloadTooLargeError,
  PermissionDeniedError,
  RateLimitError,
  ServerError,
  errorFromStatus,
} from "../src/errors";

describe("errorFromStatus", () => {
  it.each([
    [401, "InvalidCredentialsError", AuthenticationError],
    [403, "UserInactiveError", PermissionDeniedError],
    [404, "EndpointNotFoundError", NotFoundError],
    [409, "DeliveryNotReplayableError", ConflictError],
    [413, "RequestEntityTooLarge", PayloadTooLargeError],
    [422, "ValidationError", ApiValidationError],
    [500, "internal_error", ServerError],
    // The two unmapped-400 server cases fall through to the generic APIError.
    [400, "MaxFailuresReachedError", APIError],
    [400, "EndpointInactiveError", APIError],
  ] as const)("maps %i/%s", (status, code, Expected) => {
    const error = errorFromStatus(status, code, "nope");
    expect(error).toBeInstanceOf(Expected);
    expect(error).toBeInstanceOf(HookforgeError);
    expect(error.constructor).toBe(Expected);
    expect(error.code).toBe(code);
    expect(error.statusCode).toBe(status);
    expect(error.detail).toBe("nope");
  });

  it("carries retryAfter on 429", () => {
    const error = errorFromStatus(429, "http_429", "slow", 7);
    expect(error).toBeInstanceOf(RateLimitError);
    expect((error as RateLimitError).retryAfter).toBe(7);
  });
});
