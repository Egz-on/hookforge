import { NextResponse, type NextRequest } from "next/server";

import { backendBaseUrl, isSameOriginRequest } from "@/lib/api/client-config";
import { tokenResponseSchema } from "@/lib/api/schemas/auth";
import type { TokenResponseDto } from "@/lib/api/dto";

/**
 * The server half of the BFF: how these route handlers call the backend, and
 * what they do with what comes back.
 *
 * Written against `fetch` rather than `lib/api`'s `apiFetch` on purpose. That
 * fetcher resolves relative paths against the *document* origin, which is the
 * right behaviour for a browser and no behaviour at all in a Node process; and
 * its `AppError` translation is for a UI that has to decide what to render,
 * whereas this layer's job is the opposite — to pass the backend's own status
 * and body through untouched so the browser can make that decision once.
 */

/**
 * Long enough for a cold backend, short enough that a hung call fails the request rather than the page.
 *
 * 10s proved too short in production: a scaled-to-zero API host plus a suspended
 * Postgres compute plus bcrypt can exceed it on the first request after a quiet
 * period, and register is the worst case — the backend commits the account, this
 * hop gives up, and the user sees "could not be reached" for a sign-up that worked.
 */
const BACKEND_TIMEOUT_MS = 25_000;

export interface BackendResult {
  status: number;
  /** The parsed body, or `null` when the response had none (204) or was not JSON. */
  body: unknown;
  ok: boolean;
  /**
   * Carried separately because it is the one *header* that has to survive the
   * hop. The backend rate-limits login and register and says how long to wait;
   * dropping it here would leave the browser with a 429 and no idea when to try
   * again, which is exactly the case the fetcher's 429 policy exists for.
   */
  retryAfter: string | null;
}

/**
 * What to send upstream. An options object rather than more positional
 * parameters: the four credential exchanges are `POST` with a body and `/me` is
 * a `GET` with a bearer, and `callBackend(request, path, undefined, "GET", {…})`
 * is the call site nobody can read.
 */
export interface BackendCall {
  /** Defaults to `POST` — four of the five callers are credential exchanges. */
  method?: "GET" | "POST";
  /**
   * Omitted for `GET`. The `content-type` header follows it rather than being
   * unconditional, because a `GET` announcing a JSON body it does not have is
   * the kind of request a proxy is entitled to reject.
   */
  body?: unknown;
  /**
   * Forwarded verbatim. Today this is only the caller's `Authorization`, which
   * `/me` needs and which this server does not hold — the access token lives in
   * browser memory, so the browser is the only thing that can present it.
   */
  headers?: Record<string, string>;
}

export async function callBackend(
  request: NextRequest,
  path: string,
  call: BackendCall = {},
): Promise<BackendResult> {
  const { method = "POST", body, headers } = call;
  const url = `${backendBaseUrl().replace(/\/+$/, "")}${path}`;

  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers: {
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        accept: "application/json",
        ...forwardedFor(request),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(BACKEND_TIMEOUT_MS),
      // These are credential exchanges; a cached 200 with somebody else's tokens is
      // the worst possible thing for a shared fetch cache to hold. `/me` is bearer-
      // scoped and just as unshareable — one user's identity is the last thing that
      // should come back out of a cache for another's request.
      cache: "no-store",
    });
  } catch {
    // Never rethrown: a backend that is down or slow is an ordinary operational
    // state, and letting it escape would render Next's own 500 page — HTML, with
    // no `{detail, code}` envelope for the browser's normaliser to read.
    return {
      status: 502,
      ok: false,
      body: { detail: "The Hookforge API could not be reached.", code: "upstream_unavailable" },
      retryAfter: null,
    };
  }

  const text = await response.text();

  let parsed: unknown = null;
  if (text.length > 0) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
  }

  return {
    status: response.status,
    body: parsed,
    ok: response.ok,
    retryAfter: response.headers.get("retry-after"),
  };
}

/**
 * The client's address, forwarded only when it can be believed.
 *
 * The backend rate-limits login and register **per client IP**, and every one of
 * these calls now arrives from this Node process — so with nothing forwarded,
 * all users share one bucket. That is a *stricter* limit than intended, which is
 * the safe direction to be wrong in, and it is the default here.
 *
 * Forwarding the incoming header unconditionally is the unsafe direction, and it
 * is worth spelling out because it looks helpful: `X-Forwarded-For` is a request
 * header like any other, so a client that speaks HTTP directly to this app sets
 * whatever it likes. Combined with the `--proxy-headers` configuration the
 * backend needs in order to honour the header at all, that lets an attacker
 * choose a fresh rate-limit bucket per attempt and brute-force a password with
 * no limit whatsoever — the rate limiter would be worse than absent, because it
 * would look present.
 *
 * So it is opt-in, and it takes the **last** entry rather than the first. A
 * conforming proxy appends the peer it observed, so the rightmost element is the
 * only one that hop vouched for; everything to its left was supplied by whoever
 * was talking to it. Setting `TRUST_PROXY_HEADERS=1` is the operator asserting
 * that a proxy they control is the only way in — which also means the backend's
 * `--forwarded-allow-ips` must name this host and nothing else.
 */
function forwardedFor(request: NextRequest): Record<string, string> {
  if (process.env.TRUST_PROXY_HEADERS !== "1") return {};

  const chain = request.headers.get("x-forwarded-for");
  const nearest = chain
    ?.split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .at(-1);

  if (nearest) return { "x-forwarded-for": nearest };

  const real = request.headers.get("x-real-ip")?.trim();
  return real ? { "x-forwarded-for": real } : {};
}

/**
 * Re-emits the backend's failure verbatim — same status, same `{detail, code}`
 * body, so `normalizeError` in the browser can still recover per-field messages
 * from a 422 and the right sentence from a 409. Flattening it into a generic
 * "login failed" here is the fastest way to make a form unable to say *why*.
 */
export function passThroughFailure(result: BackendResult): NextResponse {
  const body =
    result.body === null
      ? { detail: `The request failed with status ${result.status}.`, code: "http_error" }
      : result.body;

  return NextResponse.json(body, {
    status: result.status,
    headers: result.retryAfter === null ? undefined : { "retry-after": result.retryAfter },
  });
}

export function parseTokenResponse(body: unknown): TokenResponseDto | null {
  const parsed = tokenResponseSchema.safeParse(body);
  return parsed.success ? parsed.data : null;
}

/** The one shape this app's own routes fail with, mirroring the backend's envelope. */
export function sessionError(status: number, detail: string, code: string): NextResponse {
  return NextResponse.json({ detail, code }, { status });
}

/**
 * The CSRF gate.
 *
 * These are the only cookie-authenticated endpoints in the app, so they are the
 * only ones a cross-site page could ride. Returns the rejection to send, or
 * `null` when the request is genuinely same-origin.
 */
export function guardSameOrigin(request: NextRequest): NextResponse | null {
  if (isSameOriginRequest(request.headers, request.url)) return null;

  return sessionError(403, "Cross-origin session requests are not accepted.", "csrf_rejected");
}
