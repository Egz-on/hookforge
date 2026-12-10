import { NextResponse, type NextRequest } from "next/server";

import { themeBootScript } from "@/features/theme/theme-script";
import { API_BASE_URL, SESSION_HINT_COOKIE } from "@/lib/api/client-config";
import { configuredStreamOrigin } from "@/lib/api/ws-url";
import { CLIENT_SENTRY_DSN, sentryIngestOrigin } from "@/lib/observability/sentry";
import { DEFAULT_APP_PATH, LOGIN_PATH, safeNextPath } from "@/lib/utils/next-path";

/**
 * The `proxy` file convention (Next 16's rename of `middleware` — same runtime,
 * clearer name, and what the framework now warns if you don't use).
 *
 * Two jobs: the session-presence gate, and the content security policy. Both run
 * at the edge on every navigation, so neither is allowed to call anything.
 */

const REGISTER_PATH = "/register";

/** The two front-door routes. A signed-in visitor has no business on either. */
const AUTH_SCREEN_PATHS: ReadonlySet<string> = new Set([LOGIN_PATH, REGISTER_PATH]);

/**
 * The console's own routes, enumerated rather than inferred.
 *
 * The list is retyped here instead of imported from
 * `components/shell/nav-items.tsx` because that module is React elements —
 * pulling it in would drag the renderer into the edge bundle to read a string.
 *
 * Enumerated and not "everything that is not public" on purpose: a new public
 * page can then never be accidentally locked, and `/api/**` is structurally out
 * of reach — a redirect served to `/api/session/login` would replace a JSON
 * answer with an HTML login page and break the very exchange it was guarding.
 *
 * `/settings` was on this list for a phase before it had a page, because the
 * sidebar already linked to it and a nav item that leaks a 404 to a
 * signed-out visitor is a nav item that told them the route exists. Its pages
 * landed in Phase 6, which is when it joined `RENDERED_APP_PATH_PREFIXES`
 * too — the two questions still have two lists.
 */
const APP_PATH_PREFIXES: readonly string[] = [
  DEFAULT_APP_PATH,
  "/endpoints",
  "/deliveries",
  "/analytics",
  "/alerts",
  "/settings",
];

/**
 * Which of those routes Next actually renders per request — the subset that may
 * be served the nonce tier.
 *
 * This is a second list because the two jobs have different failure modes, and
 * conflating them broke the console. A path is gated to protect it; a path is
 * given the strict policy only if Next will stamp a nonce onto the scripts it
 * emits, which it does only while rendering a request. The four routes above
 * have no page under `app/(app)/`, so they fall through to the **prerendered**
 * root `not-found.tsx` — inline flight scripts, no nonce, refused wholesale by
 * the very policy the gate opted them into. A signed-in user clicking four of
 * the five sidebar links got a 404 that never hydrated: dead theme toggle, no
 * client routing, and a console full of `Refused to execute inline script`.
 *
 * This is the rule the script-policy comment below already states — "adding a
 * route to `APP_PATH_PREFIXES` means adding it under a layout that is dynamic" —
 * enforced instead of trusted. A route joins this list when its page lands under
 * the dynamic `(app)` layout; until then it is gated and served the public
 * policy, which renders a 404 correctly and protects nothing that exists.
 *
 * `/endpoints` and `/deliveries` joined it in Phase 3, when they got pages;
 * `/analytics` and `/alerts` joined in Phase 4; `/settings` joined in Phase 6,
 * when its section pages landed under the dynamic `(app)` layout — the same
 * move each time, and each time only *after* the page existed, because adding
 * a route here first reproduces the exact failure this list was split out to
 * fix.
 */
const RENDERED_APP_PATH_PREFIXES: readonly string[] = [
  DEFAULT_APP_PATH,
  "/endpoints",
  "/deliveries",
  "/analytics",
  "/alerts",
  "/settings",
];

/**
 * The one public route on the strict tier.
 *
 * `/invite/[token]` is not gated — its whole audience is people with no
 * session — but it *carries a bearer credential in its URL*, which makes it
 * the last place to accept `'unsafe-inline'`: an injected script here reads
 * `location.pathname` and owns a workspace seat. It can take the nonce policy
 * because it is dynamic by construction — a route with a required dynamic
 * segment is rendered per request, so Next always has a nonce to stamp.
 */
const INVITE_PATH_PREFIX = "/invite";

/**
 * `frame-ancestors` supersedes `X-Frame-Options`, and both ship: the modern
 * directive is in the policy below, and the legacy header stays for the browsers
 * that never learned it. Clickjacking is the one attack that needs no script, so
 * it is the one defence that must not wait for the rest of the policy.
 */
const SECURITY_HEADERS: Record<string, string> = {
  // Stops a browser from re-interpreting a JSON error envelope as HTML, which is
  // how a reflected payload becomes a script.
  "X-Content-Type-Options": "nosniff",
  // Full URL to our own origin, bare origin to anyone else — an endpoint URL or
  // a delivery id in a path must not travel in a `Referer` to a third party.
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Frame-Options": "DENY",
  // The console needs none of these; denying them means an embedded surface
  // cannot ask for them on our behalf either.
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
};

const IS_DEVELOPMENT = process.env.NODE_ENV === "development";

/**
 * Where the app is allowed to talk.
 *
 * `'self'` covers the BFF session routes and — by default — the API too, because
 * `API_BASE_URL` is empty until the API is deployed somewhere else, which is what
 * keeps paths relative and lets MSW intercept them identically everywhere. When
 * it *is* set, the origin is named. The wire feed's socket is named separately,
 * because it may live elsewhere (`NEXT_PUBLIC_REALTIME_URL`, for a host that
 * proxies fetches but not WebSocket upgrades) and `connect-src` governs
 * WebSocket handshakes as well as fetches.
 *
 * This is the directive that turns a script injection into a nuisance instead of
 * a breach: an attacker who runs code in this origin still cannot post what they
 * read to a host that is not on this line.
 */
const CONNECT_SRC = buildConnectSrc();

function buildConnectSrc(): string {
  const sources = new Set(["'self'"]);

  if (API_BASE_URL) {
    try {
      sources.add(new URL(API_BASE_URL).origin);
    } catch {
      // A malformed configured origin must not take the whole policy down with
      // it: the app would then ship *no* CSP because of a typo in an env file.
    }
  }

  // The delivery stream, from the very function `deliveryStreamUrl()` dials —
  // `NEXT_PUBLIC_REALTIME_URL` when set, else the API origin's `ws(s):` twin,
  // else nothing (same-origin, which `'self'` covers). Shared rather than
  // re-derived so the socket can never dial a host this line does not name.
  const streamSource = configuredStreamOrigin();
  if (streamSource !== null) sources.add(streamSource);

  // Telemetry has to be allowed to leave, or the strict policy silently kills
  // it — the same trap the comment above notes for the WebSocket twin. Derived
  // from the DSN rather than configured twice; `null` for unset-or-malformed,
  // which widens nothing.
  const sentryOrigin = sentryIngestOrigin(CLIENT_SENTRY_DSN);
  if (sentryOrigin !== null) sources.add(sentryOrigin);

  if (IS_DEVELOPMENT) {
    // The dev server's HMR socket. Same-origin `ws:` is `'self'` under CSP3, but
    // not every engine agrees on that yet, and a blocked HMR socket looks like a
    // broken Fast Refresh rather than like a policy decision.
    sources.add("ws://localhost:*").add("ws://127.0.0.1:*");
  }

  return `connect-src ${[...sources].join(" ")}`;
}

/**
 * Everything except `script-src`, and every one of these is enumerable by
 * reading the source tree: every font is self-hosted through `next/font`, every
 * image is ours, and nothing is embedded. `style-src` keeps `'unsafe-inline'`
 * because React inlines the critical CSS it floats into `<head>` — an injected
 * stylesheet can reskin a page, which is a world away from what an injected
 * script can do, and there is no hash to be had for markup React composes per
 * render.
 */
const SHARED_DIRECTIVES: readonly string[] = [
  "default-src 'self'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  CONNECT_SRC,
  // `blob:` because bundlers emit workers as blobs; `'self'` is what MSW's
  // `/mockServiceWorker.js` registration needs in dev and in Storybook.
  "worker-src 'self' blob:",
  "frame-ancestors 'none'",
  // Where a form may post. The console's forms submit through `fetch`, so a
  // submission leaving this origin is by definition not one we wrote.
  "form-action 'self'",
  // A `<base>` tag injected into the document rewrites every relative script URL
  // on the page at once — the cheapest way to turn one injection into all of
  // them, and the cheapest directive to shut it with.
  "base-uri 'self'",
  "object-src 'none'",
];

/**
 * THE SCRIPT POLICY — read this before changing either branch.
 *
 * Phase 1 deferred the whole policy and named the reason: two kinds of inline
 * script have to be accounted for before `script-src` can drop `'unsafe-inline'`.
 * Ours is the no-flash theme boot script, which must run before first paint.
 * Next's are the RSC flight chunks (`self.__next_f.push([1,"…"])`) it streams
 * into the document.
 *
 * The first is solved for good: `themeBootScript` is a compile-time constant, so
 * its sha256 is stable and belongs in the policy as a hash source — no
 * per-request anything, and no copy of the digest to rot when the script
 * changes, because it is computed from the same export the layout renders.
 *
 * The second cannot be hashed: the payload is different on every page and every
 * render. The only mechanism Next offers is a per-request nonce — it reads one
 * out of the `Content-Security-Policy` header set on the *request* and stamps it
 * onto the script tags it emits — and asking for it makes the route dynamic,
 * because a nonce baked into HTML at build time is not a nonce.
 *
 * That is the whole design constraint, and it splits the app cleanly in two:
 *
 *   The console (`/login`, `/register`, and every `(app)` route) gets the real
 *   policy: no `'unsafe-inline'`, inline script runs only with the nonce or the
 *   boot script's hash. This is the surface that holds a session, so this is the
 *   surface worth protecting.
 *
 *   Everything public (the marketing landing at `/`, the primitives lab) is
 *   statically rendered and must stay that way. It gets `'self' 'unsafe-inline'`,
 *   which is honestly weaker and is not pretending otherwise: it does not stop
 *   an injected inline script, it stops an injected *remote* one — and a
 *   third-party `<script src>` is what an exfiltration payload actually needs.
 *   These pages hold no session and no token; the trade is deliberate.
 *
 * **The strict tier requires its routes to be dynamic, and that is a constraint
 * this file imposes rather than one it observes.** Next stamps the nonce onto
 * the flight scripts while rendering the request; a prerendered route ships
 * inline scripts with no nonce, under a header that forbids exactly them, and
 * the page is blank. `/login` and `/register` satisfy it by themselves — they
 * read the `?next=` the gate wrote — but `(app)` does so only because
 * `app/(app)/layout.tsx` says `export const dynamic = "force-dynamic"`.
 *
 * That line replaced an accident. Until identity moved to `GET /me`, both
 * route-group layouts read `hf_sess` off the request and were dynamic for that
 * reason, and this comment used to argue the nonce was therefore free. Emptying
 * the cookie left the dashboard with no dynamic input, `next build` prerendered
 * it, and the strict tier broke on the one route it exists to protect — caught
 * by curling `next start`, not by a test. So: adding a route to
 * `APP_PATH_PREFIXES` means adding it under a layout that is dynamic, and
 * `next build` marking a console route `○ Static` is a bug rather than a win.
 *
 * That layout reads a cookie again since — `hf_sidebar`, so the nav's width is
 * right in the first HTML — and would therefore be dynamic without the
 * declaration. The declaration stays: an accident that has already broken this
 * once does not get to be the mechanism a second time.
 *
 * Report-Only was the alternative and was rejected: a report-only header does not
 * make Next emit nonces (it reads the enforcing one), so the reports would be a
 * flood of violations the enforcing policy would never have produced — noise
 * that teaches a team to ignore CSP reports.
 *
 * `'unsafe-eval'` in development only. Fast Refresh and the dev overlay compile
 * modules with `eval`; a policy that broke `next dev` would be deleted rather
 * than fixed, and it is not the policy that ships.
 *
 * If the strict tier ever does break a build — the symptom is a blank console
 * with `Refused to execute inline script` in the browser's own log — the
 * backstop is one line: return `PUBLIC_POLICY` for every path in `proxy()` and
 * delete the nonce branch. Loosening the strict tier with `'unsafe-inline'`
 * instead would leave a policy that reads as strict and is not, which is the
 * worse of the two failures because nobody comes back to it.
 */
function scriptSrc(inline: string): string {
  const sources = ["script-src 'self'", inline];
  if (IS_DEVELOPMENT) sources.push("'unsafe-eval'");
  return sources.join(" ");
}

/** The policy for statically rendered, session-free routes. Computed once. */
const PUBLIC_POLICY = [...SHARED_DIRECTIVES, scriptSrc("'unsafe-inline'")].join("; ");

/**
 * Computed once per runtime instance rather than pasted in as a literal: a
 * hard-coded digest is a second copy of the boot script that silently stops
 * matching the day the first one is edited, and the symptom — a theme flash on
 * cold load, in production only — points nowhere near the cause.
 */
let themeHash: Promise<string> | null = null;

function themeScriptHash(): Promise<string> {
  themeHash ??= sha256Source(themeBootScript);
  return themeHash;
}

async function sha256Source(source: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(source));
  return `'sha256-${toBase64(new Uint8Array(digest))}'`;
}

/** 128 bits, which is what CSP asks of a nonce, from the platform's own CSPRNG. */
function newNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return toBase64(bytes);
}

/**
 * `btoa` takes a string of code units below 256, so the bytes are widened one at
 * a time. The Edge runtime has no `Buffer`, which is the shorter way to do this
 * everywhere else in the repo.
 */
function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function matchesPrefix(pathname: string, prefixes: readonly string[]): boolean {
  return prefixes.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

/** What the gate protects. */
function isAppPath(pathname: string): boolean {
  return matchesPrefix(pathname, APP_PATH_PREFIXES);
}

/** What may be served the nonce tier — a strict subset of the above. */
function isRenderedAppPath(pathname: string): boolean {
  return matchesPrefix(pathname, RENDERED_APP_PATH_PREFIXES);
}

/**
 * Public, ungated, and still strict-tier — see `INVITE_PATH_PREFIX`.
 *
 * Exactly one segment after the prefix, because that is the only shape
 * `app/invite/[token]/page.tsx` renders. Bare `/invite` and anything deeper
 * fall through to the prerendered root 404, which has no nonce to give and
 * must be served the public policy — the same rule `RENDERED_APP_PATH_PREFIXES`
 * exists to enforce, applied to a route that is dynamic only in its one shape.
 */
function isInvitePath(pathname: string): boolean {
  if (!pathname.startsWith(`${INVITE_PATH_PREFIX}/`)) return false;
  const token = pathname.slice(INVITE_PATH_PREFIX.length + 1);
  return token.length > 0 && !token.includes("/");
}

/**
 * The gate, and what it is not.
 *
 * It checks that a cookie is *present*, and presence is the whole of what that
 * cookie carries — `hf_sess` holds one meaningless byte. It cannot check more:
 * the refresh token beside it is `httpOnly` and scoped to `/api/session`, where
 * a page request never sends it, and a backend round-trip here would tax every
 * navigation and couple the edge to the API's availability. So this is a UX
 * optimisation — skip the dashboard flash for the obviously signed-out — and
 * deliberately not a security boundary. The authoritative checks are the
 * client's boot refresh (`shell-root.tsx` redirects when it settles to
 * anonymous) and the API's own 401s.
 *
 * A present-but-dead cookie therefore passes here, and that is handled rather
 * than ignored: the refresh route clears both cookies when it finds no session,
 * which is what stops `/login → /dashboard → /login` from becoming a loop.
 */
function gate(request: NextRequest, signedIn: boolean): NextResponse | null {
  const { pathname, search } = request.nextUrl;

  if (isAppPath(pathname) && !signedIn) {
    const destination = new URL(LOGIN_PATH, request.nextUrl);

    // Validated even though we wrote it ourselves: the pathname is whatever the
    // request line said, and `//evil.com` is a path to this code and an origin
    // to a browser. A value that does not survive is dropped, never repaired —
    // the login screen then falls back to `/dashboard`.
    const target = safeNextPath(`${pathname}${search}`);
    if (target !== null) destination.searchParams.set("next", target);

    return NextResponse.redirect(destination);
  }

  if (AUTH_SCREEN_PATHS.has(pathname) && signedIn) {
    // Honour the `?next=` they arrived with: someone who deep-linked into the
    // console, bounced off this gate, and came back with a live session in
    // another tab should land where they were going, not on the dashboard.
    const target = safeNextPath(request.nextUrl.searchParams.get("next")) ?? DEFAULT_APP_PATH;
    return NextResponse.redirect(new URL(target, request.nextUrl));
  }

  return null;
}

function withHeaders(response: NextResponse, policy: string): NextResponse {
  for (const [header, value] of Object.entries(SECURITY_HEADERS)) {
    response.headers.set(header, value);
  }
  response.headers.set("Content-Security-Policy", policy);

  return response;
}

export async function proxy(request: NextRequest): Promise<NextResponse> {
  const signedIn = request.cookies.has(SESSION_HINT_COOKIE);

  // A redirect carries no document, so it needs no nonce — and minting one for a
  // response nobody renders would make every gated navigation await a digest.
  const redirect = gate(request, signedIn);
  if (redirect !== null) return withHeaders(redirect, PUBLIC_POLICY);

  // `isRenderedAppPath`, not `isAppPath`: a gated route with no page renders the
  // prerendered 404, which has no nonce to give and must therefore be served the
  // public policy like any other static document.
  const { pathname } = request.nextUrl;
  if (!isRenderedAppPath(pathname) && !AUTH_SCREEN_PATHS.has(pathname) && !isInvitePath(pathname)) {
    return withHeaders(NextResponse.next(), PUBLIC_POLICY);
  }

  const nonce = newNonce();
  const policy = [
    ...SHARED_DIRECTIVES,
    scriptSrc(`'nonce-${nonce}' ${await themeScriptHash()}`),
  ].join("; ");

  // On the *request*, which is the part that is easy to miss: this is the only
  // channel Next has for handing the nonce to the renderer, and without it the
  // response header below would forbid exactly the scripts Next is about to
  // emit — a blank console with a console full of CSP violations.
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("Content-Security-Policy", policy);

  return withHeaders(NextResponse.next({ request: { headers: requestHeaders } }), policy);
}

export const config = {
  /**
   * Everything except the assets Next serves itself. They are immutable, already
   * carry their own headers, and running the proxy over each one would put a
   * function invocation in front of every font and image for no security gain —
   * a `<script>` cannot be framed or sniffed into anything.
   */
  matcher: ["/((?!_next/static|_next/image|mockServiceWorker\\.js|favicon\\.ico).*)"],
};
