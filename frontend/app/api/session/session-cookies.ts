import type { NextRequest, NextResponse } from "next/server";

import {
  REFRESH_COOKIE,
  REFRESH_COOKIE_MAX_AGE_SECONDS,
  REFRESH_COOKIE_PATH,
  SESSION_HINT_COOKIE,
  SESSION_MARKER_VALUE,
} from "@/lib/api/client-config";

/**
 * The cookie mechanics, in one file, because they are the security core of the
 * phase and a second copy of them is a second chance to forget `httpOnly`.
 *
 * Two cookies, split by what they hold:
 *
 *   `hf_rt`   — the refresh token. `httpOnly` so no script can read it, and
 *               `Path=/api/session` so the browser only attaches it to the four
 *               requests that need it. It never travels with a page navigation,
 *               a static asset, or a data call.
 *
 *   `hf_sess` — one byte that means "there may be a session here". It is at
 *               `Path=/` because the gate in `proxy.ts` runs there and cannot
 *               see the refresh cookie, and it is allowed that path precisely
 *               because it carries nothing: stealing it buys an attacker the
 *               ability to be redirected to a dashboard that will then sign them
 *               out. It used to carry an email and a workspace id, for want of a
 *               `/me` endpoint; that is what `GET /api/session/me` replaced, and
 *               a user's address no longer sits at rest in their cookie jar.
 *
 * Both are `SameSite=Lax`: a cross-site POST cannot carry them, which together
 * with the `Origin` assertion in `guardSameOrigin` is this app's CSRF story.
 *
 * One other cookie exists and is deliberately not here: `hf_sidebar`, written by
 * `app/(app)/sidebar-preference.ts`. It is script-writable by design — the toggle
 * that sets it runs in the page — so it is the one cookie in the app that must
 * *not* pick up the `httpOnly` this file applies to everything it touches.
 */

interface CookieOptions {
  httpOnly: true;
  secure: boolean;
  sameSite: "lax";
  path: string;
  maxAge?: number;
}

/**
 * `Secure` is derived from the request rather than from `NODE_ENV`, and that is
 * not fussiness: the e2e suite runs a *production* build over plain HTTP on
 * 127.0.0.1, and a `Secure` cookie there is dropped by the browser without a
 * word — every auth spec would fail with an empty cookie jar and no explanation.
 * Reading the actual scheme gets both right.
 *
 * `APP_ORIGIN` is consulted first, and it has to be: it exists for the
 * deployment where the request Node sees does not describe the request the
 * browser made (a TLS-terminating proxy, a rewritten `Host`), and that is
 * exactly the deployment where the other two sources say `http`. Without this
 * line the one configuration `APP_ORIGIN` was introduced to fix is the one that
 * ships the refresh token in a cookie a plaintext request will carry.
 */
function isSecureRequest(request: NextRequest): boolean {
  const configured = process.env.APP_ORIGIN;
  if (configured) return configured.startsWith("https://");

  const forwarded = request.headers.get("x-forwarded-proto");
  if (forwarded) return forwarded.split(",")[0]?.trim() === "https";

  return new URL(request.url).protocol === "https:";
}

function baseOptions(request: NextRequest, path: string): CookieOptions {
  return {
    httpOnly: true,
    secure: isSecureRequest(request),
    sameSite: "lax",
    path,
    maxAge: REFRESH_COOKIE_MAX_AGE_SECONDS,
  };
}

export function readRefreshToken(request: NextRequest): string | null {
  return request.cookies.get(REFRESH_COOKIE)?.value ?? null;
}

/**
 * Writes both cookies. Called on login, on register, and on every refresh —
 * rotation means the stored value is stale the moment the backend answers, and a
 * refresh that forgot to re-write the cookie would work exactly once.
 */
export function writeSessionCookies(
  request: NextRequest,
  response: NextResponse,
  refreshToken: string,
): void {
  response.cookies.set({
    name: REFRESH_COOKIE,
    value: refreshToken,
    ...baseOptions(request, REFRESH_COOKIE_PATH),
  });

  response.cookies.set({
    name: SESSION_HINT_COOKIE,
    value: SESSION_MARKER_VALUE,
    ...baseOptions(request, "/"),
  });
}

/**
 * Clears both. `maxAge: 0` with the *same* path each cookie was written at — a
 * delete that omits the path silently does nothing, and the symptom is a session
 * that will not log out.
 */
export function clearSessionCookies(request: NextRequest, response: NextResponse): void {
  for (const [name, path] of [
    [REFRESH_COOKIE, REFRESH_COOKIE_PATH],
    [SESSION_HINT_COOKIE, "/"],
  ] as const) {
    response.cookies.set({
      name,
      value: "",
      ...baseOptions(request, path),
      maxAge: 0,
    });
  }
}
