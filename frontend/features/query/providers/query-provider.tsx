"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";

import { MAX_RETRY_AFTER_MS } from "@/lib/api/client-config";
import { normalizeError, type AppErrorKind } from "@/lib/api/errors";

/**
 * The single owner of server state. Phase 2 sends the auth mutations through it;
 * the first real query lands in Phase 3, and the defaults below are written for
 * that traffic rather than for today's.
 */

/**
 * Long enough that navigating back to a list does not re-hit the API, short
 * enough that a delivery board is never minutes stale. Zero — the library
 * default — would refetch on every remount and make the console flicker.
 */
const STALE_TIME_MS = 30_000;

/**
 * Under test a failing request is usually the assertion, so retrying it three
 * times with backoff only trades a clear failure for a timeout.
 */
const RETRY_DISABLED = process.env.NODE_ENV === "test";

/** Matches the library's own `retry: 2` — three attempts in total. */
const MAX_QUERY_RETRIES = 2;

/** First backoff step. Doubling from here reaches the ceiling in five attempts. */
const BASE_RETRY_DELAY_MS = 1_000;

/**
 * The three failures a second attempt can actually fix: a dropped connection, a
 * backend that is briefly unwell, and a rate limit that expires on its own.
 *
 * Everything else is a 4xx — a statement about *this* request that will be just
 * as true the third time. `auth` is the pointed omission: the fetcher already
 * runs refresh-then-retry-once inside a single attempt, so a query-level retry
 * would re-send a credential that has been established as dead and turn one
 * expired session into three requests.
 */
const RETRYABLE_KINDS: ReadonlySet<AppErrorKind> = new Set(["network", "server", "rate_limit"]);

/**
 * `normalizeError` rather than a status check: this file sits above `lib/api`, and
 * "is this worth retrying" is a decision about the kind, not the number. It is
 * total, so a thrown string or an aborted fetch classifies without a guard.
 */
function shouldRetry(failureCount: number, cause: unknown): boolean {
  if (RETRY_DISABLED) return false;
  if (failureCount >= MAX_QUERY_RETRIES) return false;

  return RETRYABLE_KINDS.has(normalizeError(cause).kind);
}

/**
 * `Retry-After` when the server sent one, exponential backoff with jitter when it
 * did not — the same policy the fetcher applies inside a single attempt, because
 * the two compose: a rate-limited GET may be replayed there *and* retried here,
 * and two different backoff schedules would fight each other into a burst.
 *
 * The jitter is not decoration. Without it every tab that hit the limit in the
 * same second retries in the same second, which is how a rate limit becomes a
 * self-inflicted thundering herd. The ceiling is the longest wait the app is
 * willing to leave a spinner on screen.
 */
function retryDelay(failureCount: number, cause: unknown): number {
  const { retryAfterMs } = normalizeError(cause);
  if (retryAfterMs !== null) return Math.min(retryAfterMs, MAX_RETRY_AFTER_MS);

  const base = Math.min(BASE_RETRY_DELAY_MS * 2 ** failureCount, MAX_RETRY_AFTER_MS);
  return Math.min(base + Math.random() * base, MAX_RETRY_AFTER_MS);
}

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: STALE_TIME_MS,
        // Alt-tabbing back to a dashboard should not re-fire every query on the
        // page; the wire feed (Phase 4) is what keeps a live view live.
        refetchOnWindowFocus: false,
        retry: shouldRetry,
        retryDelay,
      },
      // A mutation is not idempotent — a retried replay is a second delivery, and
      // a retried login is a second password attempt against the rate limiter.
      mutations: { retry: false },
    },
  });
}

let browserClient: QueryClient | undefined;

/**
 * One client per request on the server, one per browser.
 *
 * A module-level client would be created once per server *process* and shared by
 * every concurrent render, so one visitor's cached workspace would be served to
 * the next — the cache is per-session state living in a module scope. In the
 * browser the opposite is true: there is only ever one session, and reusing the
 * client means a suspended re-render or a Fast Refresh does not throw the cache
 * away and refetch everything.
 *
 * The per-browser singleton is also what makes `queryClient.clear()` in
 * `signOut` meaningful: there is exactly one cache holding data the departing
 * user's token authorised, and emptying it is what stops the next person at the
 * same keyboard from reading it out of a stale render.
 */
function getQueryClient(): QueryClient {
  if (typeof window === "undefined") return createQueryClient();
  browserClient ??= createQueryClient();
  return browserClient;
}

export function QueryProvider({ children }: { children: ReactNode }) {
  // Held in state rather than called in the render body: React may render a
  // component and discard the result, and a client created by that render would
  // take its in-flight queries down with it.
  const [client] = useState(getQueryClient);

  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
