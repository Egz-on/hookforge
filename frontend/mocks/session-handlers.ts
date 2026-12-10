import { http, HttpResponse } from "msw";

import { SESSION_ROUTES } from "@/lib/api/client-config";
import type { ErrorBodyDto, MeResponseDto } from "@/lib/api/dto";
import type { SessionGrantDto } from "@/lib/api/schemas/auth";

import {
  createUser,
  findUser,
  findUserById,
  isRefreshJtiLive,
  issueTokenPair,
  nowInSeconds,
  readTokenClaims,
  revokeEveryRefreshJtiFor,
  revokeRefreshJti,
} from "./fixtures/users";

/**
 * The BFF, faked — for the jsdom suite only.
 *
 * `app/api/session/*` are Next route handlers, and a Vitest run has no Next
 * server: `sessionLogin()` and friends `fetch("/api/session/login")` into
 * nothing. These handlers stand in for that server so the session layer can be
 * unit-tested at its real seam (a `fetch` over the wire, cookie and all) rather
 * than by stubbing the client module, which would test the stub.
 *
 * They are deliberately **not** in `handlers` and **not** registered in
 * `mocks/browser.ts`. Under `next dev` the real route handlers exist and are the
 * thing being exercised; a worker handler on the same path would shadow them, and
 * the cookie mechanics — the security core of the phase — would silently stop
 * being covered by anything.
 *
 * The flow below mirrors `app/api/session/{login,register,refresh,logout}/route.ts`
 * closely enough that a change to one is a change to the other. Reproducing it is
 * the lesser evil: routing this through the real handlers would need a Next
 * request/response pair and `next/headers`, and the alternative — mocking
 * `session-client.ts` — would delete the exact boundary these tests exist for.
 */

/**
 * The `httpOnly` cookie, simulated. A real `Set-Cookie` would need a cookie jar
 * jsdom's `fetch` does not keep, and the property that matters here is not the
 * transport: it is that the refresh token lives somewhere the browser code cannot
 * read. A module-scoped variable no handler returns is exactly that.
 */
let refreshCookie: string | null = null;

function grant(accessToken: string, expiresIn: number): SessionGrantDto {
  return { accessToken, expiresIn };
}

/** The route handlers' own envelope — the same `{detail, code}` shape the backend uses. */
function sessionError(status: number, detail: string, code: string): HttpResponse<ErrorBodyDto> {
  return HttpResponse.json({ detail, code } satisfies ErrorBodyDto, { status });
}

function clearSession(): void {
  refreshCookie = null;
}

async function readBody(request: Request): Promise<Record<string, unknown>> {
  try {
    const parsed: unknown = await request.json();
    return typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function readString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export const sessionHandlers = [
  http.post(`*${SESSION_ROUTES.login}`, async ({ request }) => {
    const body = await readBody(request);
    const email = readString(body.email);
    const password = readString(body.password);

    if (email.length === 0 || password.length === 0) {
      return sessionError(400, "An email and a password are required.", "invalid_request");
    }

    const user = findUser(email);
    if (user === null || user.password !== password) {
      // Passed through from the backend verbatim, because the route handler does
      // exactly that — flattening it here would let a test pass against a banner
      // the real app never shows.
      return sessionError(401, "Invalid email or password", "InvalidCredentialsError");
    }

    const pair = issueTokenPair(user.userId);
    refreshCookie = pair.refresh_token;

    // The grant and nothing else. The route used to echo back the address the
    // caller had just typed, for want of anywhere to look it up; `/api/session/me`
    // is that place now.
    return HttpResponse.json(grant(pair.access_token, pair.expires_in));
  }),

  http.post(`*${SESSION_ROUTES.register}`, async ({ request }) => {
    const body = await readBody(request);
    const email = readString(body.email);
    const password = readString(body.password);
    const workspaceName = readString(body.workspaceName);

    if (email.length === 0 || password.length === 0 || workspaceName.length === 0) {
      return sessionError(
        400,
        "An email, a password and a workspace name are required.",
        "invalid_request",
      );
    }

    if (findUser(email) !== null) {
      return sessionError(409, `User with email ${email} already exists`, "UserAlreadyExistsError");
    }

    // Register *then* login, in one exchange, exactly as the route does.
    const user = createUser(email, password, workspaceName);
    const pair = issueTokenPair(user.userId);

    refreshCookie = pair.refresh_token;

    return HttpResponse.json(grant(pair.access_token, pair.expires_in));
  }),

  http.post(`*${SESSION_ROUTES.refresh}`, () => {
    if (refreshCookie === null) {
      // No cookie, but the caller believed there was a session — clear the hint
      // too, or the proxy gate keeps sending an expired user back to a dashboard
      // that immediately bounces them to `/login`.
      clearSession();
      return sessionError(401, "No session to refresh.", "no_session");
    }

    const claims = readTokenClaims(refreshCookie);
    if (claims === null || claims.tokenType !== "refresh") {
      clearSession();
      return sessionError(401, "Invalid token", "InvalidTokenError");
    }

    if (!isRefreshJtiLive(claims.jti)) {
      revokeEveryRefreshJtiFor(claims.userId);
      clearSession();
      return sessionError(401, "Token has been revoked", "RevokedTokenError");
    }

    revokeRefreshJti(claims.jti);
    const pair = issueTokenPair(claims.userId);
    // Rotation means the stored value is stale the instant the pair is minted; a
    // handler that forgot this line would work exactly once.
    refreshCookie = pair.refresh_token;

    return HttpResponse.json(grant(pair.access_token, pair.expires_in));
  }),

  /**
   * The identity proxy. Unlike its four neighbours it reads **no cookie** — the
   * bearer comes from the caller, exactly as the real route forwards it — which
   * is the property the route's missing CSRF guard rests on, so the fake must not
   * quietly acquire ambient authority the real one does not have.
   *
   * The claim checks and the 401 bodies mirror `handlers.ts`'s `/api/v1/auth/me`
   * rather than delegating to it, for the reason this file already gives: routing
   * through the real handler would need a Next request/response pair. The cost is
   * that the two have to be changed together.
   */
  http.get(`*${SESSION_ROUTES.me}`, ({ request }) => {
    const header = request.headers.get("authorization");
    const token = /^bearer\s+(.+)$/i.exec(header ?? "")?.[1];

    if (token === undefined) {
      return sessionError(401, "This request carried no access token.", "no_token");
    }

    const claims = readTokenClaims(token);
    if (claims === null) return sessionError(401, "Invalid token", "InvalidTokenError");
    if (claims.expiresAt <= nowInSeconds()) {
      return sessionError(401, "Token has expired", "ExpiredTokenError");
    }
    if (claims.tokenType !== "access") {
      return sessionError(401, "Expected an access token", "InvalidTokenError");
    }

    const user = findUserById(claims.userId);
    if (user === null) {
      return sessionError(401, "Token subject no longer exists", "InvalidTokenError");
    }

    return HttpResponse.json({
      user_id: user.userId,
      email: user.email,
      is_active: true,
      created_at: user.createdAt,
      last_login_at: user.lastLoginAt,
      workspaces: user.workspaces.map((membership) => ({
        workspace_id: membership.workspaceId,
        name: membership.name,
        role: membership.role,
        joined_at: membership.joinedAt,
      })),
    } satisfies MeResponseDto);
  }),

  http.post(`*${SESSION_ROUTES.logout}`, () => {
    if (refreshCookie !== null) {
      const claims = readTokenClaims(refreshCookie);
      if (claims !== null) revokeRefreshJti(claims.jti);
    }

    // Always 204, whatever the revocation did. A user who clicked "Log out" ends
    // up signed out of this browser regardless of what the backend says.
    clearSession();
    return new HttpResponse(null, { status: 204 });
  }),
];

/**
 * Drops the simulated cookie. The store in `fixtures/users` has its own
 * `resetAuthStore()`; both are module state, so a test that signs in leaves the
 * next one signed in unless each is reset.
 */
export function resetSessionState(): void {
  clearSession();
}
