import { http, HttpResponse } from "msw";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { server } from "@/mocks/node";

import { POST as login } from "./login/route";

/**
 * What this app tells the backend about who is calling — which is, by default,
 * nothing.
 *
 * The backend rate-limits login and register **per client IP**, and every one of
 * those calls now arrives from this Node process, so with nothing forwarded all
 * users share a single bucket. That is a *stricter* limit than intended, which is
 * the safe direction to be wrong in.
 *
 * Forwarding the incoming header instead looks like the helpful thing to do, and
 * it is the dangerous one: `X-Forwarded-For` is an ordinary request header, so a
 * client speaking HTTP straight to this app sets whatever it likes. Combined with
 * the `--proxy-headers` backend configuration these notes prescribe, that is a
 * fresh rate-limit bucket per attempt — a password brute-forced with no limit at
 * all, against a limiter that looks present.
 *
 * Driven through the real route handler rather than by calling `forwardedFor`
 * directly, because the header only matters as the one that leaves this process:
 * a unit test of the helper would still pass if the call site dropped its result.
 * `stubEnv` rather than a direct write for the reason `session-cookies.test.ts`
 * gives — vitest reuses a worker across files, and a `delete` on teardown would
 * strip a variable a later file inherited from the shell.
 */

const APP_ORIGIN = "https://console.hookforge.dev";
const BACKEND_ORIGIN = "https://api.hookforge.test";

const CREDENTIALS = { email: "ada@hookforge.dev", password: "signal-room-2026" };

/** The headers as they left this process, captured off the outgoing request. */
let sent: { forwardedFor: string | null; realIp: string | null };

function loginRequest(headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(new URL("/api/session/login", APP_ORIGIN), {
    method: "POST",
    headers: { "content-type": "application/json", origin: APP_ORIGIN, ...headers },
    body: JSON.stringify(CREDENTIALS),
  });
}

beforeEach(() => {
  sent = { forwardedFor: null, realIp: null };

  vi.stubEnv("HOOKFORGE_API_URL", BACKEND_ORIGIN);
  // Pinned so the CSRF gate cannot pass or fail on whatever the machine running
  // the suite happens to have exported.
  vi.stubEnv("APP_ORIGIN", APP_ORIGIN);

  server.use(
    http.post(`${BACKEND_ORIGIN}/api/v1/auth/login`, ({ request }) => {
      sent = {
        forwardedFor: request.headers.get("x-forwarded-for"),
        realIp: request.headers.get("x-real-ip"),
      };

      return HttpResponse.json({
        access_token: "access-token",
        refresh_token: "refresh-token",
        token_type: "bearer",
        expires_in: 900,
      });
    }),
  );
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("callBackend — the client address", () => {
  it("forwards nothing about the caller unless an operator opted in", async () => {
    const response = await login(
      loginRequest({ "x-forwarded-for": "9.9.9.9", "x-real-ip": "9.9.9.9" }),
    );

    // The request succeeded — this is not a rejected request that forwarded
    // nothing because it never got as far as the backend.
    expect(response.status).toBe(200);
    // Anyone can send these two headers to a Next server they can reach. Passing
    // them through unasked hands the choice of rate-limit bucket to the person
    // the rate limit exists to stop.
    expect(sent.forwardedFor).toBeNull();
    expect(sent.realIp).toBeNull();
  });

  it("sends the rightmost hop, the only one a proxy vouches for", async () => {
    vi.stubEnv("TRUST_PROXY_HEADERS", "1");

    const response = await login(
      loginRequest({ "x-forwarded-for": "9.9.9.9, 198.51.100.4, 203.0.113.7" }),
    );

    expect(response.status).toBe(200);
    // A conforming proxy *appends* the peer it observed, so the last element is
    // the only one that hop can vouch for; everything to its left was supplied by
    // whoever was talking to it — including, in this chain, the attacker who
    // wrote `9.9.9.9` in by hand to get a bucket of their own.
    expect(sent.forwardedFor).toBe("203.0.113.7");
    expect(sent.forwardedFor).not.toContain("9.9.9.9");
  });

  it("falls back to X-Real-IP when the trusted proxy sent no chain", async () => {
    vi.stubEnv("TRUST_PROXY_HEADERS", "1");

    await login(loginRequest({ "x-real-ip": " 203.0.113.7 " }));

    // nginx's own single-address header, normalised into the one the backend
    // reads — trimmed, because a leading space makes it a different bucket from
    // the same address without one.
    expect(sent.forwardedFor).toBe("203.0.113.7");
  });
});
