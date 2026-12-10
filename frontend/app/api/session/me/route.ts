import { NextResponse, type NextRequest } from "next/server";

import { AUTH_PATHS } from "@/lib/api/client-config";

import { callBackend, passThroughFailure, sessionError } from "../backend";

/**
 * `GET /api/session/me` — who is signed in, asked of the backend rather than
 * guessed at.
 *
 * This BFF hop also works in deployments without the optional same-origin API
 * rewrites. The other session routes keep refresh tokens in HttpOnly cookies;
 * this one gives the client the same identity endpoint in every deployment.
 *
 * The bearer comes from the caller and is forwarded verbatim. This server does
 * not hold an access token — it lives in browser memory, which is the whole
 * point of `lib/api/access-token.ts` — so the browser is the only party that can
 * present one. `apiRequest` attaches it, and its `401 → refresh → retry once`
 * handshake is what makes a cold tab work: the first attempt refreshes because
 * memory is empty, and the retry carries the new token here.
 */

/**
 * No CSRF guard, and that is a decision rather than an omission.
 *
 * Two independent reasons, either of which would be enough:
 *
 *  1. Applying it would break legitimate requests. `isSameOriginRequest` falls
 *     back to `Sec-Fetch-Site` when `Origin` is absent, and browsers do not
 *     reliably send `Origin` on a same-origin GET — the guard's own comment says
 *     it is written for non-GET requests, "sent on every non-GET request by every
 *     browser we support".
 *  2. There is nothing here to forge. CSRF is the abuse of *ambient* authority,
 *     and this route reads no cookie: it does not touch `hf_rt` (unlike refresh
 *     and logout, which call `readRefreshToken`), and it does not touch
 *     `hf_sess`. Its only credential is a bearer token that same-origin
 *     JavaScript reads out of its own memory, which a cross-site page cannot do
 *     and a cross-site form cannot attach. A request that arrives without it gets
 *     a 401 whoever sent it.
 *
 * If this route ever starts reading a cookie, the second reason evaporates and
 * the guard has to come back — with the `Origin` problem in reason 1 solved
 * rather than ignored.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const authorization = request.headers.get("authorization");

  if (authorization === null) {
    // Short-circuited rather than forwarded: the answer is a 401 either way, and
    // spending a backend round-trip to be told so would put it in the path of
    // every cold tab. `apiRequest` reads the 401 as an `auth` failure and runs
    // the refresh handshake, which is exactly the right response — the caller
    // had no token, and now it will.
    return sessionError(401, "This request carried no access token.", "no_token");
  }

  const result = await callBackend(request, AUTH_PATHS.me, {
    method: "GET",
    headers: { authorization },
  });

  if (!result.ok) return passThroughFailure(result);

  if (result.body === null) {
    // A 200 whose body did not parse as JSON. Passing `null` through would reach
    // the browser's schema as a contract failure blamed on the backend's shape;
    // saying "unreadable" points at the hop that actually broke.
    return sessionError(
      502,
      "The Hookforge API returned an unreadable identity.",
      "upstream_contract",
    );
  }

  // Handed on unvalidated on purpose. `meResponseSchema` parses it in the
  // browser and carries the mutual-assignability guard against the generated
  // DTO; a second copy of the shape here would be a second thing to update when
  // the contract moves, and the one that gets forgotten.
  //
  // The headers are not optional. This is the one route in the app that answers a
  // GET with a *per-user* body — an email, a user id and every workspace the
  // caller belongs to — and the only thing separating one user's answer from
  // another's is the `Authorization` header. A 200 with no explicit freshness is
  // heuristically cacheable under RFC 9111, so a CDN or corporate proxy in front
  // of this app is entitled to store this body against the URL alone and serve it
  // to the next caller. `callBackend` already sets `cache: "no-store"` on the
  // outbound hop for exactly this reason; this is the same argument applied to the
  // response. `Vary` is belt-and-braces for anything that caches despite the first
  // header.
  return NextResponse.json(result.body, {
    headers: {
      "cache-control": "private, no-store",
      vary: "Authorization",
    },
  });
}
