import { http, HttpResponse } from "msw";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { REFRESH_COOKIE, SESSION_HINT_COOKIE, SESSION_MARKER_VALUE } from "@/lib/api/client-config";
import { server } from "@/mocks/node";

import { POST as login } from "./login/route";
import { POST as logout } from "./logout/route";

/**
 * The security core of the phase, asserted where it can be broken.
 *
 * Everything the phase claims about token storage reduces to one `Set-Cookie`
 * and one omission — the refresh token becomes an `httpOnly` cookie, and it does
 * **not** appear in the response body. The last section of this file is that
 * claim, stated as a test so that a change which starts leaking one fails CI
 * rather than a security review.
 *
 * There used to be a codec suite above this one: `hf_sess` carried a base64 JSON
 * `{email, workspaceId}` and the encoding existed so a `;` in an address could
 * not rewrite the cookie's own attributes. The cookie carries nothing now, so
 * there is nothing to encode and nothing hostile to survive — what still matters
 * about it is its *attributes*, and those are asserted below.
 */

const APP_ORIGIN = "https://console.hookforge.dev";
const BACKEND_ORIGIN = "https://api.hookforge.test";

const CREDENTIALS = { email: "ada@hookforge.dev", password: "signal-room-2026" };

const ACCESS_TOKEN = "access-token-the-browser-is-allowed-to-hold";
/** Named for what the assertions are about; the string itself is arbitrary. */
const REFRESH_TOKEN = "refresh-token-that-must-never-reach-the-browser";

function loginRequest(headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(new URL("/api/session/login", APP_ORIGIN), {
    method: "POST",
    headers: { "content-type": "application/json", origin: APP_ORIGIN, ...headers },
    body: JSON.stringify(CREDENTIALS),
  });
}

let backendCalls = 0;

beforeEach(() => {
  backendCalls = 0;

  // `callBackend` reads this per call, so the handler below is what the route
  // actually talks to. Set through the env rather than by stubbing the module:
  // the point of the test is the route as it ships. `stubEnv` rather than a
  // direct write because vitest reuses a worker across files, and a `delete` on
  // teardown would strip a variable a later file inherited from the shell.
  vi.stubEnv("HOOKFORGE_API_URL", BACKEND_ORIGIN);
  // Pinned so the CSRF check cannot pass or fail on whatever the machine running
  // the suite happens to have exported.
  vi.stubEnv("APP_ORIGIN", APP_ORIGIN);

  server.use(
    http.post(`${BACKEND_ORIGIN}/api/v1/auth/login`, () => {
      backendCalls += 1;
      return HttpResponse.json({
        access_token: ACCESS_TOKEN,
        refresh_token: REFRESH_TOKEN,
        token_type: "bearer",
        expires_in: 900,
      });
    }),
  );
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("POST /api/session/login — the CSRF gate", () => {
  it("rejects a cross-origin request before it costs a backend round-trip", async () => {
    const response = await login(loginRequest({ origin: "https://evil.example" }));

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({ code: "csrf_rejected" });
    // These are the only cookie-authenticated endpoints in the app, so they are
    // the only ones a cross-site page could ride. Nothing is set, and the
    // credentials never leave this process.
    expect(response.cookies.get(REFRESH_COOKIE)).toBeUndefined();
    expect(backendCalls).toBe(0);
  });

  it("accepts a request that carries Fetch Metadata instead of an Origin", async () => {
    const request = new NextRequest(new URL("/api/session/login", APP_ORIGIN), {
      method: "POST",
      headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" },
      body: JSON.stringify(CREDENTIALS),
    });

    expect((await login(request)).status).toBe(200);
  });

  it("rejects a request carrying neither header", async () => {
    const request = new NextRequest(new URL("/api/session/login", APP_ORIGIN), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(CREDENTIALS),
    });

    // Every browser sends one or the other on a POST, so a request with neither
    // is not a browser.
    expect((await login(request)).status).toBe(403);
  });
});

describe("POST /api/session/login — the cookies", () => {
  it("writes the refresh token httpOnly and scoped to the BFF path", async () => {
    const response = await login(loginRequest());
    const cookie = response.cookies.get(REFRESH_COOKIE);

    expect(cookie?.value).toBe(REFRESH_TOKEN);
    // `httpOnly` is what an XSS cannot get past; the path is what keeps the
    // credential off page navigations, static assets and every data call.
    expect(cookie?.httpOnly).toBe(true);
    expect(cookie?.path).toBe("/api/session");
    expect(cookie?.sameSite).toBe("lax");
    // Derived from the request scheme, not from NODE_ENV — this one is https.
    expect(cookie?.secure).toBe(true);
  });

  it("writes the presence marker at the root path, where the gate can read it", async () => {
    const response = await login(loginRequest());
    const cookie = response.cookies.get(SESSION_HINT_COOKIE);

    // `Path=/` is exactly what the refresh cookie must not have, and this one is
    // allowed it because it carries no credential — the proxy gate runs at `/`
    // and has to see *something* there.
    expect(cookie?.path).toBe("/");
    expect(cookie?.httpOnly).toBe(true);
    expect(cookie?.sameSite).toBe("lax");
    expect(cookie?.value).toBe(SESSION_MARKER_VALUE);
  });

  it("puts nothing about the user in the cookie the whole origin can see", async () => {
    // The privacy half of emptying this cookie, and the reason it is asserted
    // separately from the attributes: `hf_sess` travels with every request to
    // this origin, and it used to carry the address the user signed in with.
    // Anything that reintroduces an identity here reintroduces that.
    const response = await login(loginRequest());
    const header = response.headers
      .getSetCookie()
      .find((entry) => entry.startsWith(`${SESSION_HINT_COOKIE}=`));

    expect(header).toBeDefined();
    expect(header).not.toContain(CREDENTIALS.email);
    // Base64 of the address, which is how it used to be spelled in there.
    expect(header).not.toContain(Buffer.from(CREDENTIALS.email, "utf8").toString("base64url"));
  });

  it("clears both cookies at the path each was written at", async () => {
    // A delete that omits the path silently does nothing, and the symptom is a
    // session that will not log out. Asserted through the logout route because
    // that is the only caller, and a helper test would still pass if the route
    // stopped calling it.
    const response = await logout(
      new NextRequest(new URL("/api/session/logout", APP_ORIGIN), {
        method: "POST",
        headers: { origin: APP_ORIGIN },
      }),
    );

    expect(response.status).toBe(204);

    for (const [name, path] of [
      [REFRESH_COOKIE, "/api/session"],
      [SESSION_HINT_COOKIE, "/"],
    ] as const) {
      const cookie = response.cookies.get(name);
      expect(cookie?.value).toBe("");
      expect(cookie?.maxAge).toBe(0);
      expect(cookie?.path).toBe(path);
    }
  });

  it("asserts the attributes on the wire, not just in the cookie API", async () => {
    const response = await login(loginRequest());
    const refreshCookie = response.headers
      .getSetCookie()
      .find((header) => header.startsWith(`${REFRESH_COOKIE}=`));

    // Read off the header the browser will actually parse: `response.cookies` is
    // this app's own view of it, and a serialiser that dropped an attribute
    // would satisfy the assertions above while shipping a readable cookie.
    expect(refreshCookie).toContain("HttpOnly");
    expect(refreshCookie).toContain("Path=/api/session");
    expect(refreshCookie).toContain("SameSite=lax");
    expect(refreshCookie).toContain("Secure");
  });
});

describe("POST /api/session/login — where Secure comes from", () => {
  /**
   * A TLS-terminating proxy is the deployment `APP_ORIGIN` exists for, and it is
   * also the one where every other signal lies: the hop into Node is plain
   * `http`, and `request.url` reads `http://localhost:3000` whatever host the
   * browser addressed. Deriving `Secure` from those two alone meant the single
   * configuration the variable was introduced to fix was the one that wrote the
   * refresh token into a cookie a plaintext request would carry.
   *
   * Every request below is therefore plain http into Node, and only the operator's
   * statement about the origin varies.
   */
  function plainHttpLogin(origin: string, extra: Record<string, string> = {}): NextRequest {
    return new NextRequest(new URL("/api/session/login", "http://127.0.0.1:3000"), {
      method: "POST",
      headers: { "content-type": "application/json", origin, ...extra },
      body: JSON.stringify(CREDENTIALS),
    });
  }

  function refreshCookieHeader(response: Awaited<ReturnType<typeof login>>): string | undefined {
    return response.headers
      .getSetCookie()
      .find((header) => header.startsWith(`${REFRESH_COOKIE}=`));
  }

  it("writes Secure when APP_ORIGIN says https, whatever the hop into Node looked like", async () => {
    vi.stubEnv("APP_ORIGIN", "https://app.example.com");

    const response = await login(plainHttpLogin("https://app.example.com"));

    // Asserted first so a cookie missing for CSRF reasons cannot read as a
    // cookie missing `Secure`.
    expect(response.status).toBe(200);
    expect(response.cookies.get(REFRESH_COOKIE)?.secure).toBe(true);
    // And on the wire, because that is the attribute the browser parses: without
    // it the seven-day refresh token rides along on any plaintext request that
    // reaches `/api/session` — the exact exposure httpOnly does nothing about.
    expect(refreshCookieHeader(response)).toContain("Secure");
  });

  it("does not write Secure when APP_ORIGIN is plain http", async () => {
    vi.stubEnv("APP_ORIGIN", "http://localhost:3000");

    const response = await login(plainHttpLogin("http://localhost:3000"));

    // The other direction, and it is not symmetry for its own sake: a `Secure`
    // cookie sent over http is dropped by the browser without a word, so a rule
    // that read "APP_ORIGIN is set, therefore https" would produce a login that
    // succeeds and a session that does not exist.
    expect(response.status).toBe(200);
    expect(response.cookies.get(REFRESH_COOKIE)?.secure).toBe(false);
    expect(refreshCookieHeader(response)).not.toContain("Secure");
  });

  it("still reads X-Forwarded-Proto when APP_ORIGIN is unset", async () => {
    vi.stubEnv("APP_ORIGIN", undefined);

    const response = await login(
      plainHttpLogin("https://app.example.com", {
        host: "app.example.com",
        "x-forwarded-proto": "https",
      }),
    );

    // The pre-existing order, unchanged: `APP_ORIGIN` is consulted *first*, not
    // instead — a proxy that does announce the scheme is still believed.
    expect(response.status).toBe(200);
    expect(response.cookies.get(REFRESH_COOKIE)?.secure).toBe(true);
  });

  it("leaves the cookie unsecured on plain http with nothing configured", async () => {
    vi.stubEnv("APP_ORIGIN", undefined);

    const response = await login(
      plainHttpLogin("http://127.0.0.1:3000", { host: "127.0.0.1:3000" }),
    );

    // This is the e2e suite exactly: a production build served over plain http on
    // 127.0.0.1. A `Secure` cookie there is dropped silently, and every auth spec
    // fails with an empty cookie jar and no explanation of why.
    expect(response.status).toBe(200);
    expect(response.cookies.get(REFRESH_COOKIE)?.secure).toBe(false);
    expect(refreshCookieHeader(response)).not.toContain("Secure");
  });
});

describe("POST /api/session/login — the security claim of the phase", () => {
  /**
   * **The refresh token is never sent to the browser.**
   *
   * Everything else in this phase is an optimisation around this one fact. The
   * backend hands both tokens back in a JSON body; this route is the point where
   * they separate for good, and if the long-lived one ever crosses into the
   * response body then a single XSS can read it, mint access tokens for seven
   * days, and `httpOnly` bought nothing. It is asserted three ways — the exact
   * string, the word, and the whole parsed shape — because a partial leak (a
   * debug field, a passthrough of the upstream body) is the realistic failure,
   * not a wholesale one.
   */
  it("returns the access token and no refresh token", async () => {
    const response = await login(loginRequest());
    expect(response.status).toBe(200);

    const body = await response.text();

    expect(body).not.toContain(REFRESH_TOKEN);
    expect(body).not.toMatch(/refresh/i);
    // The whole shape, so a field added here has to be added deliberately. It no
    // longer carries an `identity`: the route used to echo the address the caller
    // had just typed, because nothing in the contract could be asked instead.
    expect(JSON.parse(body)).toEqual({ accessToken: ACCESS_TOKEN, expiresIn: 900 });

    // And the counterpart: it did travel — into a cookie no script can read.
    expect(response.cookies.get(REFRESH_COOKIE)?.value).toBe(REFRESH_TOKEN);
  });

  it("passes a backend rejection through without minting a session", async () => {
    server.use(
      http.post(`${BACKEND_ORIGIN}/api/v1/auth/login`, () =>
        HttpResponse.json(
          { detail: "Invalid email or password", code: "InvalidCredentialsError" },
          { status: 401 },
        ),
      ),
    );

    const response = await login(loginRequest());

    expect(response.status).toBe(401);
    // Verbatim, so `normalizeError` in the browser can still recover the right
    // sentence; flattening it here is the fastest way to make a form unable to
    // say why it failed.
    await expect(response.json()).resolves.toEqual({
      detail: "Invalid email or password",
      code: "InvalidCredentialsError",
    });
    expect(response.cookies.get(REFRESH_COOKIE)).toBeUndefined();
  });

  it("refuses to build a session out of an unreadable token response", async () => {
    server.use(
      http.post(`${BACKEND_ORIGIN}/api/v1/auth/login`, () =>
        HttpResponse.json({ access_token: ACCESS_TOKEN, expires_in: 900 }),
      ),
    );

    const response = await login(loginRequest());

    // No refresh token in the upstream body means no cookie to write, so a
    // "successful" login here would produce a session that cannot be renewed and
    // dies silently fifteen minutes later.
    expect(response.status).toBe(502);
    await expect(response.json()).resolves.toMatchObject({ code: "upstream_contract" });
    expect(response.cookies.get(REFRESH_COOKIE)).toBeUndefined();
  });
});
