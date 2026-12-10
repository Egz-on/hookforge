import { getAccessToken } from "./access-token";
import { getActiveWorkspace } from "./active-workspace";
import { clearSession, getFreshAccessToken } from "./auth-refresh";
import { API_BASE_URL, MAX_RATE_LIMIT_RETRIES, MAX_RETRY_AFTER_MS } from "./client-config";
import type { ErrorBodyDto } from "./dto";
import { ApiError, AppError, NO_RESPONSE, normalizeError, parseRetryAfter } from "./errors";

/**
 * The transport shell, and the policy layer that sits on it.
 *
 * `apiFetch` is the shell: the only place that knows about status codes, JSON,
 * aborts and `fetch`. It is the anti-corruption boundary for transport — a
 * caller sees an `ApiError` or a value, never a `TypeError` from a dropped
 * connection or a `DOMException` from an abort.
 *
 * `apiRequest` is what the app calls. It adds the three things a session makes
 * possible and Phase 1 deliberately left out: the bearer header, the
 * `401 → refresh → retry once` handshake, and the 429 policy. It throws
 * `AppError`, so nothing above `lib/api` ever branches on a status code.
 */

const DEFAULT_TIMEOUT_MS = 15_000;

/** Abort reason sentinel, so our own timeout is distinguishable from a caller's cancel. */
const TIMEOUT = Symbol("api-timeout");

/**
 * Re-exported rather than declared here: `normalizeError` has to `instanceof` it,
 * and a class living in the module that also imports the normaliser would make
 * the two files a runtime cycle. The import path callers already use is kept.
 */
export { ApiError } from "./errors";

export type QueryValue = string | number | boolean | null | undefined;

/**
 * What every resource method in this directory takes beyond its own arguments.
 *
 * Only the abort signal, and only because TanStack Query hands one to every
 * `queryFn`: without it an unmounted screen's request resolves into a component
 * that is gone. It is a named type rather than an inline `{ signal?: … }` so a
 * second cross-cutting option — an idempotency header, a request id — has one
 * place to land instead of five signatures to widen.
 */
export interface RequestScope {
  signal?: AbortSignal | null;
}

export interface ApiRequestOptions<T = unknown> {
  method?: string;
  /** Serialised as JSON; omit for GET. */
  body?: unknown;
  /** `null`/`undefined` values are dropped rather than sent as the string "null". */
  query?: Record<string, QueryValue>;
  headers?: Record<string, string>;
  signal?: AbortSignal | null;
  timeoutMs?: number;
  /**
   * Validation hook — hand in `schema.parse` from `lib/api/schemas`. Kept as a
   * plain function so this module never imports a validation library.
   *
   * It also receives the response's **status**, which is the only way a caller
   * can see one: `apiFetch` returns a value, not a `Response`, and for one route
   * in the contract the status carries information the body does not.
   * `POST /events/send` answers 202 for a new dispatch and 200 for an
   * idempotency hit with the *same* `EventSendResponse`, so "was this accepted"
   * is legible from the status alone. Passing it here rather than adding a
   * second return channel keeps every existing call site unchanged — an arity-1
   * `parse` is still a valid arity-2 function.
   */
  parse?: (data: unknown, status: number) => T;
  /**
   * Which origin `path` is relative to, because this app talks to two.
   *
   * `"api"` (the default) resolves against `API_BASE_URL` — the Python API, which
   * a deployed build may put on another origin entirely.
   *
   * `"app"` resolves against this app's own origin and ignores `API_BASE_URL`.
   * The BFF route handlers under `/api/session` are Next handlers, so they are
   * only ever reachable here; prefixing them with the API origin would aim them
   * at a FastAPI that does not route them. Not inferred from the path — a shared
   * fetcher that string-matches `/api/session` is a special case hidden inside
   * the general mechanism, and the caller is the thing that actually knows.
   */
  origin?: "api" | "app";
}

export async function apiFetch<T>(path: string, options: ApiRequestOptions<T> = {}): Promise<T> {
  const {
    method = "GET",
    body,
    query,
    headers,
    signal,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    parse,
    origin = "api",
  } = options;

  // Built before the try: a URL that cannot be resolved is a configuration fault,
  // and dressing it up as a transport error would hide it behind "unreachable".
  const url = buildUrl(path, query, origin);
  const abort = composeSignal(timeoutMs, signal);

  try {
    let response: Response;
    let text: string;

    try {
      response = await fetch(url, {
        method,
        signal: abort.signal,
        headers: requestHeaders(headers, body !== undefined),
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      // Draining here rather than after the `ok` check keeps every read failure
      // — including one mid-stream — inside the transport catch below.
      text = await response.text();
    } catch (cause) {
      throw toTransportError(cause, abort.timedOut(), abort.aborted(), timeoutMs);
    }

    if (!response.ok) {
      throw toEnvelopeError(response.status, text, response.headers);
    }

    return readBody<T>(response.status, text, parse);
  } finally {
    abort.release();
  }
}

/* -------------------------------------------------------------------------- */
/* The policy layer                                                            */
/* -------------------------------------------------------------------------- */

export interface RequestOptions<T = unknown> extends ApiRequestOptions<T> {
  /**
   * Attach the in-memory access token and run the refresh handshake. `false` for
   * calls that are not session-scoped (a health probe) — and mandatory for
   * anything that would otherwise recurse into the refresh itself.
   */
  authenticated?: boolean;
  /**
   * Sent as `X-Workspace-Id`. Defaults to whatever the switcher last selected
   * (`lib/api/active-workspace.ts`) rather than to `null`, because omitting it is
   * not a neutral act: the backend resolves a single-membership caller's
   * workspace itself, so a request that forgot the header succeeds against the
   * *default* workspace and quietly ignores the user's choice.
   *
   * An explicit `null` opts out, and one caller needs to — `/me` is what a client
   * reads *before* it can pick a workspace, so scoping it to one would be
   * circular.
   */
  workspaceId?: string | null;
  /**
   * Replay after a `429`. Defaults to true for `GET`/`HEAD` and false for
   * everything else: a retried `POST /events/send` is a second webhook, and the
   * rate limiter's point is that the caller slows down, not that it retries
   * harder.
   */
  retryOnRateLimit?: boolean;
}

export async function apiRequest<T>(path: string, options: RequestOptions<T> = {}): Promise<T> {
  // The store is read here, once per request, so every attempt this call makes —
  // including the one after a 401-triggered refresh — is scoped to the workspace
  // that was selected when the caller asked. A read inside the loop would let a
  // switch mid-flight silently re-scope a retry the caller never saw.
  const {
    authenticated = true,
    workspaceId = getActiveWorkspace(),
    retryOnRateLimit,
    ...rest
  } = options;

  const method = (rest.method ?? "GET").toUpperCase();
  const mayReplay = retryOnRateLimit ?? (method === "GET" || method === "HEAD");

  let refreshed = false;
  let rateLimitAttempts = 0;

  for (;;) {
    let token: string | null = null;

    if (authenticated) {
      // No token in memory means either a cold tab (the access token died with
      // the previous document) or a session that already expired. Refreshing
      // first costs one round-trip; sending a request we know will 401 costs the
      // same round-trip and then that one anyway.
      token = getAccessToken() ?? (await refreshOrFail());
    }

    try {
      return await apiFetch<T>(path, {
        ...rest,
        headers: withAuthHeaders(rest.headers, token, workspaceId),
      });
    } catch (cause) {
      const error = normalizeError(cause);

      if (authenticated && error.kind === "auth") {
        // One retry, then it is terminal. A second 401 carrying a token minted
        // seconds ago is not staleness — the session is gone, and looping would
        // turn that into a refresh storm against a dead cookie.
        if (refreshed) {
          clearSession();
          throw error;
        }
        refreshed = true;
        await refreshOrFail();
        continue;
      }

      if (error.kind === "rate_limit" && mayReplay && rateLimitAttempts < MAX_RATE_LIMIT_RETRIES) {
        const wait = rateLimitDelay(error, rateLimitAttempts);
        // A `Retry-After` longer than we are willing to hold a request open is
        // information, not an instruction to sleep on it: surfacing it lets the
        // UI say "try again in a minute" instead of hanging for a minute.
        if (wait === null) throw error;

        rateLimitAttempts += 1;
        await delay(wait, rest.signal);
        continue;
      }

      throw error;
    }
  }
}

/**
 * The refresh, with its failure classified by *why* it failed rather than by
 * what it was for.
 *
 * This used to call every failure `auth` — "in every case this request has no way
 * to authenticate itself" — which is true of the request and wrong about the
 * session. The two disagreed at a cost: `refreshOnce` deliberately declines to
 * end a session over a transient failure, but relabelling here meant a two-second
 * connectivity blip surfaced as `kind: "auth"`, which
 * `query-provider.RETRYABLE_KINDS` excludes — so the query was never retried, and
 * `describeError` told a user whose session was perfectly valid that they had been
 * signed out.
 *
 * So a genuine credential failure still throws `auth`, and everything else keeps
 * the kind it actually had: `network` and `server` are retried a layer up and
 * recover on their own, and the sentence the user reads names the real problem.
 */
async function refreshOrFail(): Promise<string> {
  try {
    return await getFreshAccessToken();
  } catch (cause) {
    // Rethrown as-is. `normalizeError` is total, so this is already an `AppError`
    // with the right kind, message and `retryAfterMs` — re-wrapping it could only
    // lose one of them.
    throw normalizeError(cause);
  }
}

function withAuthHeaders(
  headers: Record<string, string> | undefined,
  token: string | null,
  workspaceId: string | null,
): Record<string, string> {
  const merged: Record<string, string> = { ...headers };
  if (token) merged.authorization = `Bearer ${token}`;
  if (workspaceId) merged["x-workspace-id"] = workspaceId;
  return merged;
}

/**
 * `Retry-After` when the server sent one, exponential backoff with jitter when it
 * did not. The jitter is not decoration: without it every tab that hit the limit
 * in the same second retries in the same second, which is how a rate limit
 * becomes a self-inflicted thundering herd.
 */
function rateLimitDelay(error: AppError, attempt: number): number | null {
  if (error.retryAfterMs !== null) {
    return error.retryAfterMs > MAX_RETRY_AFTER_MS ? null : error.retryAfterMs;
  }

  const base = 500 * 2 ** attempt;
  return Math.min(base + Math.random() * base, MAX_RETRY_AFTER_MS);
}

/**
 * Rejects with an `AppError`, not an `ApiError`: this runs inside `apiRequest`'s
 * catch block, where a throw escapes the function without passing through the
 * normaliser — a caller that unmounted mid-backoff would otherwise be handed the
 * one transport error that was supposed to be impossible above `lib/api`.
 */
function delay(ms: number, signal: AbortSignal | null | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    const abandon = () =>
      reject(
        new AppError("network", "The request was cancelled.", {
          status: NO_RESPONSE,
          code: "request_aborted",
        }),
      );

    if (signal?.aborted) {
      abandon();
      return;
    }

    const onAbort = () => {
      clearTimeout(timer);
      abandon();
    };

    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);

    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/* -------------------------------------------------------------------------- */
/* Transport internals                                                         */
/* -------------------------------------------------------------------------- */

/**
 * Merged through `Headers`, not an object spread: header names are
 * case-insensitive on the wire but not as object keys, so a caller passing
 * `accept` would not have replaced the default `Accept` — fetch would have sent
 * both, combined.
 */
function requestHeaders(headers: Record<string, string> | undefined, hasBody: boolean): Headers {
  const merged = new Headers(headers);
  if (!merged.has("accept")) merged.set("accept", "application/json");
  if (hasBody && !merged.has("content-type")) merged.set("content-type", "application/json");
  return merged;
}

/**
 * Node's `fetch` rejects a relative URL outright, so a path-only request has to
 * be resolved against something. The document origin keeps the request looking
 * identical to the one the browser would make, which is what MSW matches on.
 *
 * Off the document there is nothing to resolve against, and guessing turns a
 * missing `NEXT_PUBLIC_API_BASE_URL` into a connection refused on port 80 that
 * reads as an outage. Saying so is the more useful failure.
 */
function originForRelativeUrls(): string {
  if (typeof location !== "undefined") return location.origin;

  throw new ApiError(
    NO_RESPONSE,
    "no_origin",
    "A relative API path cannot be resolved without a document origin. Set NEXT_PUBLIC_API_BASE_URL to an absolute origin for server-side calls.",
  );
}

function buildUrl(
  path: string,
  query: Record<string, QueryValue> | undefined,
  origin: "api" | "app",
): string {
  // Joined rather than concatenated: a trailing slash on the configured base
  // would otherwise produce `//api/v1/...`, which FastAPI does not route, and a
  // path starting `//` would resolve as protocol-relative against another host.
  //
  // An `"app"` path takes no base at all, so it stays relative and resolves
  // against the document — the BFF handlers live on this origin whatever
  // `API_BASE_URL` says.
  const base = origin === "app" ? "" : API_BASE_URL.replace(/\/+$/, "");
  const joined = `${base}/${path.replace(/^\/+/, "")}`;

  // The origin is only consulted when the URL actually needs one. Passing it
  // unconditionally would evaluate — and on the server, throw — `no_origin`
  // even when an absolute base makes the question moot, which is the exact
  // configuration that error's own message prescribes.
  const url = /^[a-z][a-z0-9+.-]*:\/\//i.test(joined)
    ? new URL(joined)
    : new URL(joined, originForRelativeUrls());

  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== null && value !== undefined) {
      url.searchParams.set(key, String(value));
    }
  }

  return url.toString();
}

/**
 * A caller's `signal` must keep working, so the timeout gets its own controller
 * that also forwards the caller's abort — cancelling a request from a component
 * unmount and timing it out are both honoured, and the reason says which.
 */
function composeSignal(timeoutMs: number, callerSignal: AbortSignal | null | undefined) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(TIMEOUT), timeoutMs);
  const forward = () => controller.abort(callerSignal?.reason);

  if (callerSignal) {
    if (callerSignal.aborted) forward();
    else callerSignal.addEventListener("abort", forward, { once: true });
  }

  return {
    signal: controller.signal,
    timedOut: () => controller.signal.reason === TIMEOUT,
    aborted: () => controller.signal.aborted,
    release: () => {
      clearTimeout(timer);
      callerSignal?.removeEventListener("abort", forward);
    },
  };
}

function toTransportError(
  cause: unknown,
  timedOut: boolean,
  aborted: boolean,
  timeoutMs: number,
): ApiError {
  if (timedOut) {
    return new ApiError(NO_RESPONSE, "timeout", `The request timed out after ${timeoutMs}ms.`, {
      cause,
    });
  }

  // Our controller aborts for exactly two reasons — the timeout above, or a
  // forwarded caller abort — so its own state answers the question. Sniffing the
  // reason would miss `abort("navigated away")`, where the reason is not an
  // `AbortError` and the cancel would be reported as an unreachable API.
  if (aborted || (cause instanceof Error && cause.name === "AbortError")) {
    return new ApiError(NO_RESPONSE, "request_aborted", "The request was cancelled.", { cause });
  }

  return new ApiError(NO_RESPONSE, "network_error", "The API could not be reached.", { cause });
}

function isErrorBody(value: unknown): value is ErrorBodyDto {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as ErrorBodyDto).code === "string" &&
    typeof (value as ErrorBodyDto).detail === "string"
  );
}

/**
 * A proxy, a gateway or a crashed worker can answer with HTML or nothing at all,
 * so the envelope is treated as a best case rather than a guarantee. The parsed
 * body travels with the error either way: `normalizeError` needs it to recover
 * per-field messages from the contract's `HTTPValidationError` shape, which the
 * flat `{detail, code}` envelope cannot express.
 */
function toEnvelopeError(status: number, text: string, headers: Headers): ApiError {
  const retryAfterSeconds = parseRetryAfter(headers.get("retry-after"));

  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    // Not JSON — a gateway's HTML, or nothing at all.
    return new ApiError(status, "http_error", `The request failed with status ${status}.`, {
      retryAfterSeconds,
    });
  }

  if (isErrorBody(body)) {
    return new ApiError(status, body.code, body.detail, { body, retryAfterSeconds });
  }

  return new ApiError(status, "http_error", `The request failed with status ${status}.`, {
    body,
    retryAfterSeconds,
  });
}

/**
 * A `parse` failure is left to propagate as the validator's own error: a schema
 * mismatch is a contract problem, and `normalizeError` is what turns it into an
 * `AppError('contract')` one layer up.
 */
function readBody<T>(
  status: number,
  text: string,
  parse?: (data: unknown, status: number) => T,
): T {
  // 204/205 carry no body by definition, so there is nothing for `parse` to see.
  if (status === 204 || status === 205) {
    return undefined as T;
  }

  // Any other status with an empty body is a truncated response, not a value:
  // handing `undefined` to a schema would surface it as a validation error, and
  // handing it to a caller with no `parse` would surface it three frames later.
  if (text.length === 0) {
    throw new ApiError(status, "invalid_response", "The API returned an empty body.");
  }

  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (cause) {
    throw new ApiError(status, "invalid_response", "The API returned a body that is not JSON.", {
      cause,
    });
  }

  return parse ? parse(data, status) : (data as T);
}
