import { http, HttpResponse } from "msw";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { REFRESH_COOKIE, SESSION_HINT_COOKIE } from "@/lib/api/client-config";
import { server } from "@/mocks/node";

import { GET as me } from "./route";

/**
 * The identity hop.
 *
 * Two things are worth pinning here and nothing else is: that the caller's own
 * bearer is what reaches the backend, and that this route derives **no**
 * authority from cookies. The second is what the deliberately missing CSRF guard
 * rests on — a cross-site page cannot read this app's access token out of its
 * memory, so there is nothing here to ride — and it is the property that would
 * silently stop holding the day someone adds a cookie read.
 */

const APP_ORIGIN = "https://console.hookforge.dev";
const BACKEND_ORIGIN = "https://api.hookforge.test";

const ACCESS_TOKEN = "access-token-the-browser-holds-in-memory";

const IDENTITY = {
  user_id: "3d9a5c17-84e0-4b62-9f31-7c05a2e6d418",
  email: "ada@hookforge.dev",
  is_active: true,
  created_at: "2026-01-14T09:12:00.000Z",
  last_login_at: "2026-07-25T08:41:00.000Z",
  workspaces: [
    {
      workspace_id: "c72b04f9-1d63-4e8a-b095-6f3d81a7c250",
      name: "Analytical Engine",
      role: "owner",
      joined_at: "2026-01-14T09:12:00.000Z",
    },
  ],
};

/** What the backend saw, captured off the outgoing request. */
let seen: { authorization: string | null; cookie: string | null; method: string };

function meRequest(
  headers: Record<string, string> = {},
  cookies: Record<string, string> = {},
): NextRequest {
  const request = new NextRequest(new URL("/api/session/me", APP_ORIGIN), { headers });

  for (const [name, value] of Object.entries(cookies)) {
    request.cookies.set(name, value);
  }

  return request;
}

beforeEach(() => {
  seen = { authorization: null, cookie: null, method: "" };

  vi.stubEnv("HOOKFORGE_API_URL", BACKEND_ORIGIN);
  vi.stubEnv("APP_ORIGIN", APP_ORIGIN);

  server.use(
    http.get(`${BACKEND_ORIGIN}/api/v1/auth/me`, ({ request }) => {
      seen = {
        authorization: request.headers.get("authorization"),
        cookie: request.headers.get("cookie"),
        method: request.method,
      };
      return HttpResponse.json(IDENTITY);
    }),
  );
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("GET /api/session/me", () => {
  it("forwards the caller's bearer and returns the identity untouched", async () => {
    const response = await me(meRequest({ authorization: `Bearer ${ACCESS_TOKEN}` }));

    expect(response.status).toBe(200);
    expect(seen.method).toBe("GET");
    // The BFF holds no access token — it lives in browser memory — so the
    // browser is the only party that can present one, and this is the hop that
    // carries it.
    expect(seen.authorization).toBe(`Bearer ${ACCESS_TOKEN}`);
    // Handed on unvalidated: the browser's `meResponseSchema` is what parses it,
    // and a second copy of the shape here is a second thing to update.
    await expect(response.json()).resolves.toEqual(IDENTITY);
  });

  it("forbids a shared cache from holding one caller's identity", async () => {
    const response = await me(meRequest({ authorization: `Bearer ${ACCESS_TOKEN}` }));

    // The only route in the app that answers a GET with a per-user body, and the
    // only thing separating one caller's answer from another's is a request
    // header. A 200 with no explicit freshness is heuristically cacheable under
    // RFC 9111, so without these a CDN or corporate proxy is entitled to store
    // this body against the URL alone and hand user A's email and workspace list
    // to user B. `callBackend` already sets `no-store` on the outbound hop for
    // exactly this reason; this is the same argument applied to the response.
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("vary")).toContain("Authorization");
  });

  it("sends no body and announces no content type on a GET", async () => {
    // A `GET` advertising a JSON body it does not have is a request a proxy is
    // entitled to reject, and `callBackend` was POST-only before this route.
    server.use(
      http.get(`${BACKEND_ORIGIN}/api/v1/auth/me`, ({ request }) => {
        expect(request.headers.get("content-type")).toBeNull();
        expect(request.body).toBeNull();
        return HttpResponse.json(IDENTITY);
      }),
    );

    expect((await me(meRequest({ authorization: `Bearer ${ACCESS_TOKEN}` }))).status).toBe(200);
  });

  /**
   * The claim the missing CSRF guard depends on. A guard is unnecessary here
   * *because* this route carries no ambient authority — so if it ever starts
   * reading a cookie, this test is what says the argument no longer holds.
   */
  it("derives no authority from cookies", async () => {
    const response = await me(
      meRequest({}, { [REFRESH_COOKIE]: "a-live-refresh-token", [SESSION_HINT_COOKIE]: "1" }),
    );

    // A full session's worth of cookies, and it still fails: only the bearer counts.
    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toMatchObject({ code: "no_token" });
    expect(seen.method).toBe("");
  });

  it("does not forward the app's own cookies to the backend", async () => {
    await me(
      meRequest(
        { authorization: `Bearer ${ACCESS_TOKEN}` },
        { [REFRESH_COOKIE]: "a-live-refresh-token" },
      ),
    );

    // The refresh token is scoped to `/api/session`, so the browser attaches it
    // to this request — and it has no business continuing to the backend, which
    // authenticates this route with a bearer and nothing else.
    expect(seen.cookie).toBeNull();
  });

  it("answers a missing bearer without spending a backend round-trip", async () => {
    const response = await me(meRequest());

    expect(response.status).toBe(401);
    // Short-circuited: the answer is a 401 either way, and `apiRequest` reads it
    // as an `auth` failure and runs the refresh handshake — which is exactly
    // right, because the caller had no token and now it will.
    expect(seen.method).toBe("");
  });

  it("passes the backend's rejection through verbatim", async () => {
    server.use(
      http.get(`${BACKEND_ORIGIN}/api/v1/auth/me`, () =>
        HttpResponse.json(
          { detail: "Token has expired", code: "ExpiredTokenError" },
          { status: 401 },
        ),
      ),
    );

    const response = await me(meRequest({ authorization: `Bearer ${ACCESS_TOKEN}` }));

    // Verbatim, because `apiRequest` classifies a 401 as `auth` and refreshes.
    // Flattening it into a generic failure would leave a recoverable session
    // reported as a broken one.
    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({
      detail: "Token has expired",
      code: "ExpiredTokenError",
    });
  });

  it("passes a 403 through rather than treating it as a session problem", async () => {
    // What the backend answers an API key: `/me` is JWT-only. It must not read as
    // an expired token, or the client would refresh in a loop against a
    // credential that is not going to become acceptable.
    server.use(
      http.get(`${BACKEND_ORIGIN}/api/v1/auth/me`, () =>
        HttpResponse.json(
          { detail: "Insufficient role", code: "InsufficientRoleError" },
          { status: 403 },
        ),
      ),
    );

    const response = await me(meRequest({ authorization: `Bearer ${ACCESS_TOKEN}` }));

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({ code: "InsufficientRoleError" });
  });

  it("reports an unreadable 200 as a failure of this hop", async () => {
    server.use(
      http.get(`${BACKEND_ORIGIN}/api/v1/auth/me`, () => HttpResponse.text("<html>gateway</html>")),
    );

    const response = await me(meRequest({ authorization: `Bearer ${ACCESS_TOKEN}` }));

    // Passing `null` through would reach the browser's schema as a contract
    // failure blamed on the backend's shape; this says which hop broke.
    expect(response.status).toBe(502);
    await expect(response.json()).resolves.toMatchObject({ code: "upstream_contract" });
  });

  it("reports an unreachable backend as an operational state, not a crash", async () => {
    server.use(http.get(`${BACKEND_ORIGIN}/api/v1/auth/me`, () => HttpResponse.error()));

    const response = await me(meRequest({ authorization: `Bearer ${ACCESS_TOKEN}` }));

    // A thrown error here would render Next's own 500 page — HTML, with no
    // `{detail, code}` envelope for the browser's normaliser to read.
    expect(response.status).toBe(502);
    await expect(response.json()).resolves.toMatchObject({ code: "upstream_unavailable" });
  });
});
