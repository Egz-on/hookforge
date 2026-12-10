import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { DeliveryDto } from "@/lib/api/dto";
import { deliveryResponseSchema } from "@/lib/api/schemas/deliveries";
import { parseList } from "@/lib/api/schemas/parse";
import { server } from "@/mocks/node";
import { DELIVERY_IDS, deliveryFixtures } from "@/mocks/fixtures/deliveries";

import { getAccessToken, resetAccessGrantForTests, setAccessGrant } from "./access-token";
import { resetRefreshStateForTests, subscribeToSessionCleared } from "./auth-refresh";
import { AppError } from "./errors";
import { resetActiveWorkspaceForTests, setActiveWorkspace } from "./active-workspace";
import { ApiError, apiFetch, apiRequest } from "./fetcher";

describe("apiFetch — happy path through the shared MSW handlers", () => {
  it("returns the deliveries list untouched", async () => {
    const rows = await apiFetch<DeliveryDto[]>("/api/v1/deliveries");
    expect(rows).toHaveLength(deliveryFixtures.length);
    expect(rows[0]?.id).toBe(DELIVERY_IDS.landed);
  });

  it("sends query params the handler filters on", async () => {
    const rows = await apiFetch<DeliveryDto[]>("/api/v1/deliveries", {
      query: { status: "pending", limit: 1, endpoint_id: null },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.status).toBe("pending");
  });

  it("runs the caller's parse hook over the body", async () => {
    const rows = await apiFetch("/api/v1/deliveries", {
      parse: (data) => parseList(deliveryResponseSchema, data),
    });
    expect(rows.map((row) => row.status)).toContain("dead_letter");
  });
});

describe("apiFetch — errors become ApiError", () => {
  it("carries status, code and detail from the uniform envelope", async () => {
    const error = await apiFetch("/api/v1/deliveries/00000000-0000-4000-8000-000000000000").catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 404,
      code: "not_found",
      detail: "Delivery not found.",
    });
  });

  it("survives an error body that is not JSON", async () => {
    server.use(
      http.get("*/api/v1/endpoints", () =>
        HttpResponse.text("<html><body>502 Bad Gateway</body></html>", { status: 502 }),
      ),
    );

    const error = await apiFetch("/api/v1/endpoints").catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 502, code: "http_error" });
  });

  it("does not leak a JSON parse failure on a 200", async () => {
    server.use(
      http.get("*/api/v1/endpoints", () =>
        HttpResponse.text("not json", { headers: { "Content-Type": "application/json" } }),
      ),
    );

    const error = await apiFetch("/api/v1/endpoints").catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 200, code: "invalid_response" });
  });

  it("turns a dropped connection into an ApiError rather than a TypeError", async () => {
    server.use(http.get("*/api/v1/endpoints", () => HttpResponse.error()));

    const error = await apiFetch("/api/v1/endpoints").catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 0, code: "network_error" });
  });

  it("reports its own timeout without swallowing the caller's abort", async () => {
    server.use(http.get("*/api/v1/endpoints", async () => new Promise(() => {})));

    const caller = new AbortController();
    const error = await apiFetch("/api/v1/endpoints", {
      timeoutMs: 20,
      signal: caller.signal,
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 0, code: "timeout" });
    expect(caller.signal.aborted).toBe(false);
  });

  it("propagates a caller's cancel as request_aborted", async () => {
    server.use(http.get("*/api/v1/endpoints", async () => new Promise(() => {})));

    const caller = new AbortController();
    const pending = apiFetch("/api/v1/endpoints", { signal: caller.signal }).catch(
      (caught: unknown) => caught,
    );
    caller.abort();

    expect(await pending).toMatchObject({ status: 0, code: "request_aborted" });
  });
});

/* -------------------------------------------------------------------------- */
/* The policy layer, over the wire                                             */
/* -------------------------------------------------------------------------- */

/**
 * `apiRequest` through MSW, which is the only way to assert the parts that are
 * about *sequences* rather than values: how many refreshes N failing requests
 * cause, which bearer the retry carried, whether a replay happened at all. The
 * BFF refresh route is stubbed per test rather than left to `sessionHandlers`,
 * because these tests count refreshes and a shared handler cannot be counted
 * without also depending on whatever signed the fixture in.
 */

const OK = { ok: true };

function grantResponse(accessToken: string) {
  return HttpResponse.json({ accessToken, expiresIn: 900 });
}

/** The envelope the backend sends for a token it will not accept. */
function unauthorized() {
  return HttpResponse.json(
    { detail: "Token has expired", code: "ExpiredTokenError" },
    { status: 401 },
  );
}

function rateLimited(retryAfterSeconds: string) {
  return HttpResponse.json(
    { detail: "Too many requests", code: "RateLimitExceeded" },
    { status: 429, headers: { "retry-after": retryAfterSeconds } },
  );
}

/** A token already in memory, so `apiRequest` sends it instead of refreshing first. */
function signIn(token: string): void {
  setAccessGrant({ token, expiresAt: Date.now() + 900_000 });
}

/**
 * Holds every arrival until the last one lands. Without it the "concurrent 401s"
 * test is a race it usually wins by accident: if the first request's refresh
 * completes before the second one has even failed, the second refreshes too —
 * two refreshes, a green test, and no mutex needed to get there.
 */
function barrier(size: number): () => Promise<void> {
  let arrived = 0;
  let open!: () => void;
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });

  return async () => {
    arrived += 1;
    if (arrived === size) open();
    await gate;
  };
}

describe("apiRequest — the 401 → refresh → retry once handshake", () => {
  beforeEach(() => {
    resetAccessGrantForTests();
    resetRefreshStateForTests();
  });

  // Also after: both are module singletons, and a token left in memory would be
  // read by the `apiFetch` cases above on a re-run in a different order.
  afterEach(() => {
    resetAccessGrantForTests();
    resetRefreshStateForTests();
  });

  it("refreshes once and retries the original request with the new token", async () => {
    signIn("stale-token");

    let refreshes = 0;
    const bearers: string[] = [];

    server.use(
      http.post("*/api/session/refresh", () => {
        refreshes += 1;
        return grantResponse("fresh-token");
      }),
      http.get("*/api/v1/endpoints", ({ request }) => {
        const bearer = request.headers.get("authorization") ?? "";
        bearers.push(bearer);
        return bearer === "Bearer fresh-token" ? HttpResponse.json(OK) : unauthorized();
      }),
    );

    await expect(apiRequest("/api/v1/endpoints")).resolves.toEqual(OK);

    expect(refreshes).toBe(1);
    // The retry is what has to carry the *new* bearer. One that re-sent the
    // stale token would take a second 401, hit the terminal branch, and present
    // a perfectly good session as expired.
    expect(bearers).toEqual(["Bearer stale-token", "Bearer fresh-token"]);
    expect(getAccessToken()).toBe("fresh-token");
  });

  it("treats a second 401 after the retry as terminal and clears the session", async () => {
    signIn("stale-token");
    const cleared = vi.fn();
    subscribeToSessionCleared(cleared);

    let refreshes = 0;
    let calls = 0;

    server.use(
      http.post("*/api/session/refresh", () => {
        refreshes += 1;
        return grantResponse("fresh-token");
      }),
      http.get("*/api/v1/endpoints", () => {
        calls += 1;
        return unauthorized();
      }),
    );

    const error = await apiRequest("/api/v1/endpoints").catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({ kind: "auth" });
    // A token minted seconds ago that is still refused is not staleness. Looping
    // would turn one dead session into a refresh storm against a dead cookie.
    expect(refreshes).toBe(1);
    expect(calls).toBe(2);
    expect(getAccessToken()).toBeNull();
    expect(cleared).toHaveBeenCalledTimes(1);
  });

  it("collapses three concurrent 401s into a single refresh", async () => {
    signIn("stale-token");

    let refreshes = 0;
    const allThreeFailed = barrier(3);

    server.use(
      http.post("*/api/session/refresh", () => {
        refreshes += 1;
        return grantResponse("fresh-token");
      }),
      http.get("*/api/v1/endpoints", async ({ request }) => {
        if (request.headers.get("authorization") === "Bearer fresh-token") {
          return HttpResponse.json(OK);
        }
        await allThreeFailed();
        return unauthorized();
      }),
    );

    const results = await Promise.all([
      apiRequest("/api/v1/endpoints"),
      apiRequest("/api/v1/endpoints"),
      apiRequest("/api/v1/endpoints"),
    ]);

    expect(results).toEqual([OK, OK, OK]);
    // The tab-loads-three-queries case, exactly. A second refresh here would
    // present a token the first already rotated away, and the backend answers a
    // replayed refresh token by revoking every session the user has.
    expect(refreshes).toBe(1);
  });

  it("keeps a transient refresh failure transient instead of calling it a sign-out", async () => {
    signIn("stale-token");

    server.use(
      http.get("*/api/v1/endpoints", () => unauthorized()),
      // The BFF is down, not the session. Nothing was rotated and the refresh
      // cookie is untouched.
      http.post("*/api/session/refresh", () => HttpResponse.error()),
    );

    const error = await apiRequest("/api/v1/endpoints").catch((cause: unknown) => cause);

    // `network`, not `auth`. This used to be relabelled, which put it outside
    // `query-provider`'s RETRYABLE_KINDS — so the query was never retried and the
    // toast read "Signed out. Your session ended." for a session that was still
    // perfectly valid.
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).kind).toBe("network");
  });

  it("still reports a refused refresh as the end of the session", async () => {
    signIn("stale-token");

    server.use(
      http.get("*/api/v1/endpoints", () => unauthorized()),
      // The other half of the rule: this cookie really is expired, rotated away
      // or revoked, so `auth` is the honest answer and the one that signs out.
      http.post("*/api/session/refresh", () => unauthorized()),
    );

    const error = await apiRequest("/api/v1/endpoints").catch((cause: unknown) => cause);

    expect((error as AppError).kind).toBe("auth");
  });
});

describe("apiRequest — the 429 policy", () => {
  beforeEach(() => {
    resetAccessGrantForTests();
    resetRefreshStateForTests();
    signIn("token");
  });

  afterEach(() => {
    resetAccessGrantForTests();
    resetRefreshStateForTests();
  });

  /**
   * The one slow test in the suite, and deliberately real rather than faked.
   * Fake timers cannot drive this: the backoff `setTimeout` is only scheduled
   * after MSW's response has been received and drained, which is real socket
   * I/O the fake clock has no way to wait for — advancing it early is a no-op
   * and the request then hangs on a clock nobody will move again. A second of
   * wall time buys a deterministic test; the alternative is a flaky one.
   */
  it("replays a rate-limited GET after the Retry-After delay", async () => {
    let calls = 0;

    server.use(
      http.get("*/api/v1/endpoints", () => {
        calls += 1;
        return calls === 1 ? rateLimited("1") : HttpResponse.json(OK);
      }),
    );

    const startedAt = Date.now();
    await expect(apiRequest("/api/v1/endpoints")).resolves.toEqual(OK);

    expect(calls).toBe(2);
    // Not merely "it retried": a replay that ignored the header would hit the
    // limiter again in the same second and burn the retry budget for nothing.
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(1_000);
  });

  it("surfaces a Retry-After longer than a request may be held open", async () => {
    let calls = 0;

    server.use(
      http.get("*/api/v1/endpoints", () => {
        calls += 1;
        return rateLimited("60");
      }),
    );

    const error = await apiRequest("/api/v1/endpoints").catch((caught: unknown) => caught);

    // Past `MAX_RETRY_AFTER_MS` the number is information, not an instruction to
    // sleep: the UI can say "try again in a minute" instead of hanging for one.
    expect(error).toMatchObject({ kind: "rate_limit", retryAfterMs: 60_000 });
    expect(calls).toBe(1);
  });

  it("never replays a rate-limited POST", async () => {
    let calls = 0;

    server.use(
      http.post("*/api/v1/endpoints", () => {
        calls += 1;
        return rateLimited("1");
      }),
    );

    const error = await apiRequest("/api/v1/endpoints", {
      method: "POST",
      body: { url: "https://example.test/hook", event_types: ["invoice.paid"] },
    }).catch((caught: unknown) => caught);

    // A retried mutation is a second write. The rate limiter's point is that the
    // caller slows down, not that it tries harder — so the error is handed to
    // the UI with the delay attached and nothing is sent twice.
    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({ kind: "rate_limit", retryAfterMs: 1_000 });
    expect(calls).toBe(1);
  });
});

describe("apiRequest — Zod at the edge", () => {
  it("surfaces a schema mismatch as a contract failure", async () => {
    // A response that arrived fine and does not match the contract: retrying
    // cannot fix it, which is why it is its own kind rather than `server`.
    server.use(http.get("*/api/v1/deliveries", () => HttpResponse.json([{ id: "not-a-uuid" }])));

    const error = await apiRequest("/api/v1/deliveries", {
      // Unauthenticated so the failure cannot be confused with a session
      // problem — the parse is the only thing under test.
      authenticated: false,
      parse: (data) => parseList(deliveryResponseSchema, data),
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({ kind: "contract", code: "contract_mismatch" });
    // The validator's own message never reaches a user; it is a contract fault,
    // not something they typed.
    expect((error as AppError).detail).toBe("The server sent data this app cannot read.");
  });
});

/* -------------------------------------------------------------------------- */
/* The workspace scope                                                         */
/* -------------------------------------------------------------------------- */

/**
 * `X-Workspace-Id` is the one header a caller almost never passes and almost
 * always needs. Omitting it is not neutral: the backend resolves a
 * single-membership caller's workspace itself, so a request that forgot it
 * succeeds against the *default* workspace — the switcher moves a label and
 * changes nothing, and nothing fails to say so.
 */
describe("apiRequest — X-Workspace-Id", () => {
  let sent: string | null;

  beforeEach(() => {
    resetAccessGrantForTests();
    resetRefreshStateForTests();
    resetActiveWorkspaceForTests();
    signIn("token-1");
    sent = "not captured";

    server.use(
      http.get("*/api/v1/endpoints", ({ request }) => {
        sent = request.headers.get("x-workspace-id");
        return HttpResponse.json(OK);
      }),
    );
  });

  it("sends whatever the switcher last selected", async () => {
    setActiveWorkspace("ws_signal");

    await apiRequest("/api/v1/endpoints");

    expect(sent).toBe("ws_signal");
  });

  it("sends nothing when nothing is selected", async () => {
    await apiRequest("/api/v1/endpoints");

    expect(sent).toBeNull();
  });

  it("lets a caller opt out of the scope entirely", async () => {
    setActiveWorkspace("ws_signal");

    // `/me` is the caller that needs this: it is what a client reads *before* it
    // can choose a workspace, so scoping it to one would be circular.
    await apiRequest("/api/v1/endpoints", { workspaceId: null });

    expect(sent).toBeNull();
  });

  it("lets a caller name a scope of its own", async () => {
    setActiveWorkspace("ws_signal");

    await apiRequest("/api/v1/endpoints", { workspaceId: "ws_explicit" });

    expect(sent).toBe("ws_explicit");
  });

  it("keeps a 401 retry in the scope the caller asked for", async () => {
    setActiveWorkspace("ws_signal");

    const scopes: (string | null)[] = [];
    let attempts = 0;

    server.use(
      http.post("*/api/session/refresh", () => grantResponse("token-2")),
      http.get("*/api/v1/endpoints", ({ request }) => {
        scopes.push(request.headers.get("x-workspace-id"));
        attempts += 1;
        // The switch lands between the two attempts, which is the window a read
        // inside the retry loop would silently re-scope: the caller asked one
        // question and would be answered a different one.
        if (attempts === 1) {
          setActiveWorkspace("ws_other");
          return unauthorized();
        }
        return HttpResponse.json(OK);
      }),
    );

    await apiRequest("/api/v1/endpoints");

    expect(scopes).toEqual(["ws_signal", "ws_signal"]);
  });
});
