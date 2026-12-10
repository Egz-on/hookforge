/**
 * Where the adapter points, what it names its cookies, and what it is allowed to
 * trust. Everything in here is configuration rather than behaviour, so the
 * modules that *do* something — the fetcher, the refresh mutex, the BFF route
 * handlers — can be read without hunting for a magic string.
 */

/**
 * The browser-visible API origin. Empty by default and deliberately so: paths
 * stay relative (`/api/v1/deliveries`), which is what lets MSW intercept them
 * identically in `next dev`, in Storybook and in the Vitest node server. A
 * deployed build sets an absolute origin — and the backend then needs CORS for
 * this app's origin, because data calls go direct rather than through the BFF.
 *
 * Written as a full `process.env.NEXT_PUBLIC_…` member expression because that
 * is the form Next inlines at build time; destructuring `process.env` would ship
 * `undefined` to the browser.
 */
export const API_BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL ?? "";

/**
 * The origin of the delivery stream alone, when it is not where data calls go.
 *
 * Exists because the two can legitimately differ. A host whose rewrites proxy
 * HTTP but not the WebSocket upgrade — Vercel's external rewrites are the
 * motivating case: the handshake to `/ws/deliveries` comes back a plain 404 —
 * keeps every fetch same-origin through the rewrite and still needs the socket
 * to dial the API directly. Moving `API_BASE_URL` instead would push every data
 * call cross-origin too, and the backend serves no CORS.
 *
 * An origin, no path: `https://api.example.com` or `wss://api.example.com`
 * (the scheme is normalised to its WebSocket twin either way). Empty falls back
 * to `API_BASE_URL`, then to the page's own origin. The socket authenticates
 * with `?token=`, not a cookie, so a cross-origin stream needs nothing from the
 * backend beyond answering the handshake. Inlined at build time, like the above.
 */
export const REALTIME_URL = process.env.NEXT_PUBLIC_REALTIME_URL ?? "";

/** Every backend path this phase touches, in one place. */
export const AUTH_PATHS = {
  register: "/api/v1/auth/register",
  login: "/api/v1/auth/login",
  refresh: "/api/v1/auth/refresh",
  logout: "/api/v1/auth/logout",
  /** The only GET among them, and the only one that authenticates with a bearer. */
  me: "/api/v1/auth/me",
} as const;

/** The BFF routes the browser talks to. Same-origin Next route handlers, not the backend. */
export const SESSION_ROUTES = {
  register: "/api/session/register",
  login: "/api/session/login",
  refresh: "/api/session/refresh",
  logout: "/api/session/logout",
  /**
   * The odd one out: it exists for reach, not for secrecy. The other four are here
   * because the refresh cookie must stay on the server; this one is here because
   * `next.config.ts` declares no rewrites, so the browser has no route to the
   * backend at all and every call has to be proxied.
   */
  me: "/api/session/me",
} as const;

/**
 * The refresh token. `httpOnly` so no script can read it, and scoped to the BFF
 * path so it is not attached to page navigations, static assets or data calls —
 * the credential travels only on the three requests that need it.
 *
 * The consequence is that nothing outside `/api/session` can *see* this cookie,
 * including the gate in `proxy.ts`. That is what `SESSION_HINT_COOKIE` is for.
 */
export const REFRESH_COOKIE = "hf_rt";
export const REFRESH_COOKIE_PATH = "/api/session";

/**
 * The presence marker, at `Path=/` so the gate in `proxy.ts` can see it — the
 * refresh cookie is scoped to `/api/session` and is therefore invisible at `/`.
 *
 * It carries **nothing**. It used to hold an email and a workspace id, because
 * the access JWT names neither and the contract had no `/me` to ask; it now says
 * only "there may be a session here", which is the single thing the gate reads
 * off it. Worthless if stolen, and one fewer place a user's address sits at rest.
 *
 * Still `httpOnly`, still `SameSite=Lax`: no script needs it, and a cookie no
 * script can touch is one less thing an XSS can enumerate.
 */
export const SESSION_HINT_COOKIE = "hf_sess";

/**
 * What that cookie's value is, now that it means nothing.
 *
 * Not the empty string: clearing a cookie in this app is `value: "", maxAge: 0`,
 * so an empty live value would make "signed in" and "signed out" differ by an
 * attribute alone — legible to a browser, and one transcription away from a test
 * that passes against a cleared cookie.
 */
export const SESSION_MARKER_VALUE = "1";

/**
 * Cookie lifetime, mirroring the backend's `refresh_token_ttl` default (7 days).
 * A session cookie would be simpler, but "persists across reloads" would then
 * quietly mean "until the browser is closed", and the whole point of the refresh
 * cookie is that a returning user is still signed in.
 */
export const REFRESH_COOKIE_MAX_AGE_SECONDS = 604_800;

/**
 * How early the proactive timer refreshes. The access token is valid for 900s, so
 * a minute of headroom covers a slow round-trip and modest clock skew without
 * spending a refresh for every minute of idle time.
 */
export const REFRESH_SKEW_MS = 60_000;

/**
 * The same headroom as a fraction, for tokens too short-lived for the constant
 * above to be headroom at all.
 *
 * A 60s skew against a 60s token leaves nothing, so the delay pins to
 * `MIN_REFRESH_DELAY_MS` and every refresh reschedules against the floor — a
 * rotation every five seconds in every open tab, out of one small
 * `access_token_ttl`. Taking the *smaller* of the two keeps the 900s default
 * refreshing exactly a minute early and makes short TTLs refresh proportionally
 * early instead of continuously. A fifth, so there is real margin for a slow
 * round-trip without spending most of the token's life on renewals.
 */
export const REFRESH_SKEW_RATIO = 0.2;

/**
 * Floor for the proactive timer. A backend that hands back a tiny (or negative)
 * `expires_in` would otherwise schedule `setTimeout(…, 0)` in a loop and turn one
 * expiring session into a refresh storm.
 */
export const MIN_REFRESH_DELAY_MS = 5_000;

/** Requests the fetcher may replay after a 429; anything beyond this surfaces the error. */
export const MAX_RATE_LIMIT_RETRIES = 2;

/** Cap on a `Retry-After` we are willing to sit on before failing the request instead. */
export const MAX_RETRY_AFTER_MS = 30_000;

/**
 * The backend origin, read on the server only.
 *
 * Not `NEXT_PUBLIC_`: this value is used by the BFF route handlers, which run in
 * Node and hold the refresh token — it must never be inlined into a browser
 * bundle. A function rather than a module constant for the same reason, so the
 * read happens per call on the server instead of at import time anywhere.
 */
export function backendBaseUrl(): string {
  return process.env.HOOKFORGE_API_URL ?? "http://127.0.0.1:8000";
}

/**
 * CSRF, structurally.
 *
 * The BFF routes are the only cookie-authenticated surface in the app, so they
 * are the only ones a cross-site form or `fetch` could ride. `SameSite=Lax`
 * already blocks the classic form POST; this is the second, independent check —
 * a browser cannot forge either header, and a request that carries neither is
 * not a browser.
 *
 * `Origin` is checked first because it is sent on every non-GET request by every
 * browser we support, including ones that do not implement Fetch Metadata.
 * `null` (a sandboxed iframe, a redirect-stripped origin) is rejected: it is
 * precisely the value an attacker's frame produces.
 */
export function isSameOriginRequest(headers: Headers, requestUrl: string): boolean {
  const origin = headers.get("origin");
  if (origin !== null) {
    return origin === expectedOrigin(headers, requestUrl);
  }

  // No `Origin`: fall back to Fetch Metadata. `same-origin` is the only value a
  // same-site XHR/fetch produces; `none` (a typed URL) cannot occur on a POST.
  return headers.get("sec-fetch-site") === "same-origin";
}

/**
 * What the app believes its own origin is. `APP_ORIGIN` wins when set, because a
 * proxy that rewrites `Host` is the one case no header below can recover.
 *
 * After that it is the `Host` header, and `request.url` only as a last resort —
 * which is a correction, not a preference. Next does not reconstruct that URL
 * from the request: under `next start` it reads `http://localhost:<port>`
 * whatever host the browser actually addressed. So anyone reaching the app at
 * `127.0.0.1`, at a LAN address, or at a real hostname sent a perfectly correct
 * `Origin` that this function compared against `localhost` and declared
 * cross-origin — every sign-in failing with a CSRF rejection on a request that
 * never left the origin. `tests/e2e/auth.spec.ts` runs at `127.0.0.1` and is what
 * caught it; `next dev` on `localhost` had been hiding it.
 *
 * The scheme comes from `X-Forwarded-Proto` when present, mirroring what
 * `session-cookies.ts` reads to decide `Secure` — behind a TLS-terminating proxy
 * the hop into Node is plain http while the browser's `Origin` says https, and
 * those two must not disagree about which request this is.
 *
 * Trusting `Host` does not weaken the check. A browser sets it itself and no
 * cross-origin page can override it (nor `X-Forwarded-Proto`, which is not
 * CORS-safelisted, so a fetch carrying it is preflighted and these routes answer
 * no preflight). A client that *can* forge headers is not running in the victim's
 * browser and therefore holds none of the victim's cookies, which is the entire
 * thing a CSRF attack needs.
 */
function expectedOrigin(headers: Headers, requestUrl: string): string {
  const configured = process.env.APP_ORIGIN;
  if (configured) return configured.replace(/\/+$/, "");

  const url = new URL(requestUrl);

  const host = headers.get("host");
  if (host === null) return url.origin;

  const forwardedProtocol = headers.get("x-forwarded-proto")?.split(",")[0]?.trim();

  return `${forwardedProtocol || url.protocol.replace(":", "")}://${host}`;
}
