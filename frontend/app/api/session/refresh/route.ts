import { NextResponse, type NextRequest } from "next/server";

import { AUTH_PATHS } from "@/lib/api/client-config";

import {
  callBackend,
  guardSameOrigin,
  parseTokenResponse,
  passThroughFailure,
  sessionError,
} from "../backend";
import { clearSessionCookies, readRefreshToken, writeSessionCookies } from "../session-cookies";

/**
 * `POST /api/session/refresh` — the reason a BFF exists at all.
 *
 * `/auth/refresh` wants the refresh token in the request *body*, and the token
 * lives in an `httpOnly` cookie the browser cannot read. Only a server sitting in
 * the middle can satisfy both: it reads the cookie, forwards it, and writes the
 * rotated one back.
 *
 * Rotation is why every path here re-writes or clears the cookie. The backend
 * invalidates the presented token on each call, so a handler that returned a new
 * access token without storing the new refresh token would work exactly once and
 * then log the user out — with the confusing symptom that the *second* refresh is
 * the one that fails.
 */

export async function POST(request: NextRequest): Promise<NextResponse> {
  const rejected = guardSameOrigin(request);
  if (rejected) return rejected;

  const refreshToken = readRefreshToken(request);
  if (refreshToken === null) {
    // No cookie, but possibly a stale hint at `/` — which the gate in `proxy.ts`
    // reads as "signed in". Clearing here is what stops `/login → /dashboard →
    // /login` from becoming a loop for a user whose session simply expired.
    const response = new NextResponse(null, { status: 204 });
    clearSessionCookies(request, response);
    return response;
  }

  const result = await callBackend(request, AUTH_PATHS.refresh, {
    body: { refresh_token: refreshToken },
  });

  if (!result.ok) {
    const response = passThroughFailure(result);

    // Only a *refused* refresh clears the cookie — expired, already rotated, or
    // revoked by the backend's token-theft response. Those are terminal: keeping
    // the cookie would mean re-presenting a dead token on every navigation.
    //
    // A 5xx or an unreachable backend is deliberately not that. No exchange
    // happened, so nothing was rotated and the refresh token is still whatever it
    // was a second ago; clearing it would sign every user out because a deploy
    // restarted the API. The client agrees — `auth-refresh.ts` only drops the
    // session for an `auth` failure — and the two must not disagree about which
    // failures end a session.
    if (result.status === 401 || result.status === 403 || result.status === 410) {
      clearSessionCookies(request, response);
    }

    return response;
  }

  const tokens = parseTokenResponse(result.body);
  if (tokens === null) {
    const response = sessionError(
      502,
      "The Hookforge API returned an unreadable token.",
      "upstream_contract",
    );
    clearSessionCookies(request, response);
    return response;
  }

  // The refresh exchange knows nothing about the user beyond the token, and no
  // longer has to: it used to carry the previous hint cookie's email across the
  // rotation, because losing it would have blanked the user menu. Identity is a
  // TanStack query against `/me` now, and a rotated access token does not
  // invalidate it — the same user is behind both.
  const response = NextResponse.json({
    accessToken: tokens.access_token,
    expiresIn: tokens.expires_in,
  });

  writeSessionCookies(request, response, tokens.refresh_token);

  return response;
}
