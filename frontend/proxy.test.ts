import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { themeBootScript } from "@/features/theme/theme-script";

import { config, proxy } from "./proxy";

const ORIGIN = "https://hookforge.dev";

/** Any non-empty value: the gate reads presence, never contents. */
const SIGNED_IN = { cookie: "hf_sess=eyJlIjoiYWRhQGV4YW1wbGUuZGV2In0" };

function request(path: string, headers?: Record<string, string>): NextRequest {
  return new NextRequest(new URL(path, ORIGIN), headers ? { headers } : undefined);
}

function policyFor(path: string, headers?: Record<string, string>) {
  return proxy(request(path, headers)).then(
    (response) => response.headers.get("content-security-policy") ?? "",
  );
}

/** `style-src` also carries `'unsafe-inline'`, so every script assertion narrows first. */
function scriptSrcOf(policy: string): string {
  return policy.split("; ").find((directive) => directive.startsWith("script-src ")) ?? "";
}

/** The digest the policy must carry, computed from the same export the layout renders. */
async function expectedThemeHash(): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(themeBootScript));
  const binary = String.fromCharCode(...new Uint8Array(digest));
  return `'sha256-${btoa(binary)}'`;
}

describe("security headers", () => {
  it.each([
    ["x-content-type-options", "nosniff"],
    ["referrer-policy", "strict-origin-when-cross-origin"],
    ["x-frame-options", "DENY"],
  ])("sets %s", async (header, value) => {
    const response = await proxy(request("/"));
    expect(response.headers.get(header)).toBe(value);
  });

  it("denies the capabilities the console never asks for", async () => {
    const response = await proxy(request("/"));
    const policy = response.headers.get("permissions-policy") ?? "";
    for (const feature of ["camera", "microphone", "geolocation", "payment", "usb"]) {
      expect(policy).toContain(`${feature}=()`);
    }
  });
});

describe("the content security policy", () => {
  it("ships the directives every route shares", async () => {
    const policy = await policyFor("/");
    for (const directive of [
      "default-src 'self'",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "object-src 'none'",
      "form-action 'self'",
      "connect-src 'self'",
    ]) {
      expect(policy).toContain(directive);
    }
  });

  /**
   * The public tier is honestly weaker and the test says so out loud: what it
   * buys is that an injected `<script src>` cannot reach a third-party host. If
   * someone ever "hardens" it by adding a nonce or a hash here, `'unsafe-inline'`
   * stops applying (CSP ignores it once either is present) and every statically
   * rendered page loses its own bootstrap — silently, in production only.
   */
  it.each(["/", "/lab", "/docs"])("leaves %s statically renderable", async (path) => {
    const script = scriptSrcOf(await policyFor(path));

    expect(script).toContain("'unsafe-inline'");
    expect(script).not.toContain("nonce-");
    expect(script).not.toContain("sha256-");
  });

  /**
   * The console tier, on both sides of the gate: an `(app)` route reached with a
   * session, and an auth screen reached without one. Those are the only two ways
   * either group renders a document rather than a redirect.
   *
   * `/endpoints` and `/deliveries` joined it in Phase 3, when they got pages
   * under the dynamic `(app)` layout; `/analytics` and `/alerts` joined in
   * Phase 4 the same way; `/settings` joined in Phase 6 with the tenancy
   * pages. `/invite/[token]` is the odd one out — public, no cookie — and it
   * is strict-tier *because* it is public: the URL carries a bearer
   * credential, and a route whose URL is a capability is the last place to
   * accept `'unsafe-inline'`.
   */
  it.each([
    ["/dashboard", SIGNED_IN],
    ["/endpoints", SIGNED_IN],
    ["/endpoints/6f1c9a2e-5b47-4d0e-9c31-2a8f7b6d41c5", SIGNED_IN],
    ["/deliveries", SIGNED_IN],
    ["/analytics", SIGNED_IN],
    ["/alerts", SIGNED_IN],
    ["/settings", SIGNED_IN],
    ["/settings/members", SIGNED_IN],
    ["/settings/audit", SIGNED_IN],
    ["/settings/api-keys", SIGNED_IN],
    ["/invite/tok-e2e-4f2a91", undefined],
    ["/login", undefined],
    ["/register", undefined],
  ] as const)("gives %s a nonce and no inline escape hatch", async (path, cookie) => {
    const script = scriptSrcOf(await policyFor(path, cookie));

    expect(script).toMatch(/'nonce-[A-Za-z0-9+/=]{20,}'/);
    expect(script).toContain(await expectedThemeHash());
    // The whole point: an injected inline script has neither. Scoped to
    // `script-src` because `style-src` keeps `'unsafe-inline'` deliberately —
    // React composes the CSS it floats into `<head>` per render.
    expect(script).not.toContain("'unsafe-inline'");
  });

  /**
   * The invite tier's edges: only the one shape the `[token]` page renders is
   * strict. Bare `/invite` and a deeper path fall through to the prerendered
   * root 404, whose inline flight scripts carry no nonce — serving those the
   * strict policy is the un-hydrated-404 failure `/settings` pinned for a
   * whole phase before its pages landed (Phase 4's `/analytics` before it,
   * same bug). This is that assertion's successor, guarding the same rule at
   * the new boundary.
   */
  it.each(["/invite", "/invite/tok/extra"])(
    "leaves %s on the public policy so its 404 can hydrate",
    async (path) => {
      const script = scriptSrcOf(await policyFor(path, undefined));

      expect(script).toContain("'unsafe-inline'");
      expect(script).not.toContain("nonce-");
    },
  );

  /** Public means public: the invite page must render for a visitor with no cookie. */
  it("never gates /invite/[token]", async () => {
    const response = await proxy(request("/invite/tok-e2e-4f2a91"));

    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
  });

  /** The gate still turns a signed-out visitor away from those same routes. */
  it.each(["/endpoints", "/deliveries", "/analytics", "/alerts", "/settings"])(
    "still gates %s for a signed-out visitor",
    async (path) => {
      const response = await proxy(request(path));

      expect(response.status).toBe(307);
      expect(new URL(response.headers.get("location") ?? "", ORIGIN).pathname).toBe("/login");
    },
  );

  /**
   * Next reads the nonce out of the CSP header on the *request*, not the
   * response, and stamps it onto the script tags it emits. Miss that and the
   * response header forbids exactly what Next is about to render — so the
   * override header is asserted directly, brittle as it is: the day Next changes
   * how it carries this, a silent blank console is the alternative to a red test.
   */
  it("hands the same policy to the renderer through the request", async () => {
    const response = await proxy(request("/dashboard", SIGNED_IN));

    expect(response.headers.get("x-middleware-request-content-security-policy")).toBe(
      response.headers.get("content-security-policy"),
    );
  });

  it("mints a fresh nonce per request", async () => {
    const [first, second] = await Promise.all([
      policyFor("/dashboard", SIGNED_IN),
      policyFor("/dashboard", SIGNED_IN),
    ]);

    expect(first).not.toBe(second);
  });
});

/**
 * `connect-src` is built once, from build-time constants, so these cases load a
 * fresh copy of the proxy under a stubbed environment. What they pin is the
 * pairing with `deliveryStreamUrl()`: the socket's origin is allowed exactly
 * when it is configured, and naming it widens nothing for data calls.
 */
describe("connect-src", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("NEXT_PUBLIC_API_BASE_URL", "");
    vi.stubEnv("NEXT_PUBLIC_REALTIME_URL", "");
  });

  afterEach(() => vi.unstubAllEnvs());

  async function connectSrc(): Promise<string> {
    const fresh = await import("./proxy");
    const response = await fresh.proxy(request("/dashboard", SIGNED_IN));
    const policy = response.headers.get("content-security-policy") ?? "";
    return policy.split("; ").find((directive) => directive.startsWith("connect-src ")) ?? "";
  }

  it("names no other host by default", async () => {
    expect(await connectSrc()).toMatch(
      /^connect-src 'self'( ws:\/\/localhost:\* ws:\/\/127\.0\.0\.1:\*)?$/,
    );
  });

  it("allows the realtime origin, and only as a socket", async () => {
    vi.stubEnv("NEXT_PUBLIC_REALTIME_URL", "https://realtime.example.com");
    const directive = await connectSrc();

    expect(directive).toContain("wss://realtime.example.com");
    // Data calls stay same-origin, so the API's https origin is not opened up.
    expect(directive).not.toContain("https://realtime.example.com");
  });

  it("names an absolute API origin and, without a realtime origin, its socket twin", async () => {
    vi.stubEnv("NEXT_PUBLIC_API_BASE_URL", "https://api.hookforge.dev");
    const directive = await connectSrc();

    expect(directive).toContain("https://api.hookforge.dev");
    expect(directive).toContain("wss://api.hookforge.dev");
  });

  it("sends the socket to the realtime origin even when the API origin is set", async () => {
    vi.stubEnv("NEXT_PUBLIC_API_BASE_URL", "https://api.hookforge.dev");
    vi.stubEnv("NEXT_PUBLIC_REALTIME_URL", "wss://stream.hookforge.dev");
    const directive = await connectSrc();

    expect(directive).toContain("https://api.hookforge.dev");
    expect(directive).toContain("wss://stream.hookforge.dev");
    expect(directive).not.toContain("wss://api.hookforge.dev");
  });

  it("drops a malformed realtime value instead of the whole policy", async () => {
    vi.stubEnv("NEXT_PUBLIC_REALTIME_URL", "not a url");
    const directive = await connectSrc();

    expect(directive.startsWith("connect-src 'self'")).toBe(true);
    expect(directive).not.toContain("not");
  });
});

describe("the session gate", () => {
  it.each(["/dashboard", "/endpoints", "/deliveries", "/analytics", "/alerts", "/settings"])(
    "sends a signed-out visitor from %s to the login screen",
    async (path) => {
      const response = await proxy(request(path));

      expect(response.status).toBe(307);
      const location = new URL(response.headers.get("location") ?? "", ORIGIN);
      expect(location.pathname).toBe("/login");
      expect(location.searchParams.get("next")).toBe(path);
    },
  );

  it("carries the whole deep link, query included", async () => {
    const response = await proxy(request("/deliveries/dlv_9f2c41?tab=attempts"));

    const location = new URL(response.headers.get("location") ?? "", ORIGIN);
    expect(location.searchParams.get("next")).toBe("/deliveries/dlv_9f2c41?tab=attempts");
  });

  it("lets a signed-in visitor through", async () => {
    const response = await proxy(request("/dashboard", SIGNED_IN));

    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
  });

  it.each(["/login", "/register"])("bounces a signed-in visitor off %s", async (path) => {
    const response = await proxy(request(path, SIGNED_IN));

    expect(response.status).toBe(307);
    expect(new URL(response.headers.get("location") ?? "", ORIGIN).pathname).toBe("/dashboard");
  });

  it("returns a bounced visitor to where they were going", async () => {
    const response = await proxy(request("/login?next=%2Fdeliveries", SIGNED_IN));

    expect(new URL(response.headers.get("location") ?? "", ORIGIN).pathname).toBe("/deliveries");
  });

  /**
   * The open redirect, which is the whole reason `safeNextPath` exists: a
   * protocol-relative value is a path to this code and a different origin to a
   * browser, so a login page that echoed it back would be a phishing hop hosted
   * on our own domain. Rejected, never repaired.
   */
  it.each(["//evil.example", "/\\evil.example", "https://evil.example/x"])(
    "refuses %s as a destination",
    async (hostile) => {
      const response = await proxy(
        request(`/login?next=${encodeURIComponent(hostile)}`, SIGNED_IN),
      );

      const location = new URL(response.headers.get("location") ?? "", ORIGIN);
      expect(location.origin).toBe(ORIGIN);
      expect(location.pathname).toBe("/dashboard");
    },
  );

  it.each(["/", "/lab", "/api/session/login", "/api/health"])("never gates %s", async (path) => {
    const response = await proxy(request(path));

    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
  });
});

/**
 * The matcher is a regex in a string, so a typo in it fails silently — it would
 * simply stop matching and both the headers and the gate would quietly
 * disappear from every response. Exercising it here is the only cheap way to
 * notice.
 */
describe("the matcher", () => {
  it("skips Next's own static assets and passes everything else", () => {
    const matcher = config.matcher[0];
    expect(matcher).toBeDefined();
    const pattern = new RegExp(`^${matcher}$`);

    for (const path of [
      "/",
      "/lab",
      "/login",
      "/dashboard",
      "/deliveries",
      "/api/health",
      "/invite/token.png",
      "/endpoints/id.woff2",
      "/deliveries/id.svg",
      "/analytics/endpoints/id.jpg",
      "/og.png",
      "/assets/fonts/ClashDisplay-Bold.woff2",
    ]) {
      expect(pattern.test(path), path).toBe(true);
    }

    for (const path of [
      "/_next/static/chunks/main.js",
      "/_next/image",
      "/favicon.ico",
      "/mockServiceWorker.js",
    ]) {
      expect(pattern.test(path), path).toBe(false);
    }
  });
});
