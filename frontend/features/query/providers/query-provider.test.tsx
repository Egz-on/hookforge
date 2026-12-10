import { afterEach, describe, expect, it, vi } from "vitest";

import { MAX_RETRY_AFTER_MS } from "@/lib/api/client-config";
import { AppError } from "@/lib/api/errors";

import { createQueryClient } from "./query-provider";

type RetryPredicate = (failureCount: number, error: unknown) => boolean;
type RetryDelay = (failureCount: number, error: unknown) => number;

function queryDefaults() {
  return createQueryClient().getDefaultOptions().queries;
}

/**
 * The retry policy is disabled at import time under `NODE_ENV=test`, so the only
 * way to exercise it is to load the module again with a different environment.
 *
 * `AppError` is re-imported from the *same* fresh graph on purpose: after
 * `resetModules` there are two copies of `lib/api/errors` in the registry, and an
 * error built by the outer copy would fail `normalizeError`'s `instanceof` and be
 * classified as `unknown` — the test would then pass or fail for a reason that
 * has nothing to do with the policy.
 */
async function productionPolicy() {
  vi.stubEnv("NODE_ENV", "production");
  vi.resetModules();

  const [provider, errors] = await Promise.all([
    import("./query-provider"),
    import("@/lib/api/errors"),
  ]);

  const queries = provider.createQueryClient().getDefaultOptions().queries;

  return {
    retry: queries?.retry as RetryPredicate,
    retryDelay: queries?.retryDelay as RetryDelay,
    AppError: errors.AppError,
  };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("query defaults", () => {
  it("never retries under test, where a failure is usually the assertion", () => {
    const retry = queryDefaults()?.retry as RetryPredicate;

    expect(retry(0, new AppError("network", "offline"))).toBe(false);
  });

  it("never retries a mutation", () => {
    // A retried replay is a second delivery; a retried login is a second password
    // attempt against the rate limiter.
    expect(createQueryClient().getDefaultOptions().mutations?.retry).toBe(false);
  });

  it("retries the three failures a second attempt can fix", async () => {
    const { retry, AppError: Err } = await productionPolicy();

    expect(retry(0, new Err("network", "offline"))).toBe(true);
    expect(retry(0, new Err("server", "boom", { status: 503 }))).toBe(true);
    expect(retry(0, new Err("rate_limit", "slow down", { status: 429 }))).toBe(true);
  });

  it("never retries a 4xx that is not a rate limit", async () => {
    const { retry, AppError: Err } = await productionPolicy();

    for (const error of [
      new Err("auth", "expired", { status: 401 }),
      new Err("forbidden", "nope", { status: 403 }),
      new Err("not_found", "gone", { status: 404 }),
      new Err("conflict", "taken", { status: 409 }),
      new Err("validation", "bad", { status: 422 }),
      new Err("contract", "unreadable"),
    ]) {
      expect(retry(0, error)).toBe(false);
    }
  });

  it("stops at the same attempt count the library's own `retry: 2` would", async () => {
    const { retry, AppError: Err } = await productionPolicy();
    const offline = new Err("network", "offline");

    expect(retry(1, offline)).toBe(true);
    expect(retry(2, offline)).toBe(false);
  });

  it("waits exactly as long as a Retry-After asked", async () => {
    const { retryDelay, AppError: Err } = await productionPolicy();

    expect(
      retryDelay(0, new Err("rate_limit", "slow down", { status: 429, retryAfterMs: 2_000 })),
    ).toBe(2_000);
  });

  it("backs off with jitter when the server named no delay", async () => {
    const { retryDelay, AppError: Err } = await productionPolicy();
    const offline = new Err("network", "offline");

    const first = retryDelay(0, offline);
    const second = retryDelay(1, offline);

    expect(first).toBeGreaterThanOrEqual(1_000);
    expect(first).toBeLessThanOrEqual(2_000);
    expect(second).toBeGreaterThanOrEqual(2_000);
    expect(second).toBeLessThanOrEqual(4_000);
  });

  it("caps the wait at the longest a spinner may stay on screen", async () => {
    const { retryDelay, AppError: Err } = await productionPolicy();

    const patient = retryDelay(
      0,
      new Err("rate_limit", "slow down", { status: 429, retryAfterMs: 120_000 }),
    );
    const backedOff = retryDelay(20, new Err("server", "boom", { status: 500 }));

    expect(patient).toBe(MAX_RETRY_AFTER_MS);
    expect(backedOff).toBeLessThanOrEqual(MAX_RETRY_AFTER_MS);
  });
});
