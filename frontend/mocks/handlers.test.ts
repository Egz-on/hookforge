import { beforeEach, describe, expect, it } from "vitest";

import { decodeAccessToken } from "@/lib/domain/session";

import { API_KEY_IDS } from "./fixtures/api-keys";
import { seedAuditRows } from "./fixtures/audit-logs";
import { INVITATION_IDS, invitationFixtures, invitationTokenFor } from "./fixtures/invitations";
import { SEEDED_USER, issueTokenPair, resetAuthStore } from "./fixtures/users";
import { resetSessionState } from "./session-handlers";

/**
 * The mock's own test.
 *
 * Everything else in the phase is asserted *through* these handlers, so a
 * handler that quietly disagreed with the backend would make the whole suite a
 * statement about the mock. This file pins the four behaviours the session layer
 * is built on: register creates, login authenticates, refresh **rotates**, and a
 * replayed refresh token is treated as theft.
 */

interface Exchange {
  status: number;
  body: Record<string, unknown> | null;
}

async function post(path: string, body?: unknown): Promise<Exchange> {
  const response = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });

  const text = await response.text();
  return { status: response.status, body: text.length > 0 ? JSON.parse(text) : null };
}

function readString(body: Record<string, unknown> | null, key: string): string {
  const value = body?.[key];
  return typeof value === "string" ? value : "";
}

/** The backend's own `/me`, as opposed to the BFF's proxy of it further down. */
async function backendMe(accessToken: string | null): Promise<Exchange> {
  const response = await fetch("/api/v1/auth/me", {
    headers: accessToken === null ? {} : { authorization: `Bearer ${accessToken}` },
  });

  const text = await response.text();
  return { status: response.status, body: text.length > 0 ? JSON.parse(text) : null };
}

const NEW_ACCOUNT = {
  email: "grace@hookforge.dev",
  password: "hopper-navy-1947",
  workspace_name: "Compiler Lab",
};

beforeEach(() => {
  // Both stores are module state. Without this, the account one test registers is
  // still registered for the next, and the duplicate-email case would pass or
  // fail depending on the order the files happened to run in.
  resetAuthStore();
  resetSessionState();
});

describe("auth handlers", () => {
  it("registers an account and answers with ids but no tokens", async () => {
    const { status, body } = await post("/api/v1/auth/register", NEW_ACCOUNT);

    expect(status).toBe(201);
    // `RegisterResponse` carries only these two, which is exactly why the BFF has
    // to chain a login onto it.
    expect(Object.keys(body ?? {}).sort()).toEqual(["user_id", "workspace_id"]);
  });

  it("rejects a second registration of the same email as a conflict", async () => {
    await post("/api/v1/auth/register", NEW_ACCOUNT);
    const { status, body } = await post("/api/v1/auth/register", NEW_ACCOUNT);

    expect(status).toBe(409);
    expect(body?.code).toBe("UserAlreadyExistsError");
  });

  it("rejects a short password at the edge, the way the body schema does", async () => {
    const { status, body } = await post("/api/v1/auth/register", {
      ...NEW_ACCOUNT,
      password: "short",
    });

    expect(status).toBe(422);
    // `RegisterRequest` declares the same 8..128 bounds the `Password` value
    // object checks, so pydantic rejects first and the domain's own
    // `WeakPasswordError` never reaches the wire from this endpoint.
    expect(body?.code).toBe("ValidationError");
    expect(body?.detail).toBe("body.password: String should have at least 8 characters");
  });

  it("gives the same answer for an unknown email and a wrong password", async () => {
    const unknown = await post("/api/v1/auth/login", {
      email: "nobody@hookforge.dev",
      password: SEEDED_USER.password,
    });
    const wrong = await post("/api/v1/auth/login", {
      email: SEEDED_USER.email,
      password: "not-the-password",
    });

    expect(unknown.status).toBe(401);
    expect(wrong.status).toBe(401);
    expect(unknown.body).toEqual(wrong.body);
    expect(wrong.body?.code).toBe("InvalidCredentialsError");
  });

  it("mints an access token the app's own decoder can read", async () => {
    await post("/api/v1/auth/register", NEW_ACCOUNT);
    const { body } = await post("/api/v1/auth/login", NEW_ACCOUNT);

    const claims = decodeAccessToken(readString(body, "access_token"));

    // The point of the assertion is the shape, not the value: `decodeAccessToken`
    // returns `null` for anything that is not a three-segment base64url JWT, and
    // a mock minting an opaque string would make every session look unreadable.
    expect(claims).not.toBeNull();
    expect(claims?.tokenType).toBe("access");
    expect(body?.expires_in).toBe(900);
  });

  it("rotates the refresh token — the presented one dies with the exchange", async () => {
    await post("/api/v1/auth/register", NEW_ACCOUNT);
    const first = await post("/api/v1/auth/login", NEW_ACCOUNT);

    const original = readString(first.body, "refresh_token");
    const rotated = await post("/api/v1/auth/refresh", { refresh_token: original });

    expect(rotated.status).toBe(200);
    expect(readString(rotated.body, "refresh_token")).not.toBe(original);
    expect(readString(rotated.body, "access_token")).not.toBe(
      readString(first.body, "access_token"),
    );
  });

  it("treats a replayed refresh token as theft and revokes every session", async () => {
    await post("/api/v1/auth/register", NEW_ACCOUNT);
    const { body } = await post("/api/v1/auth/login", NEW_ACCOUNT);

    const original = readString(body, "refresh_token");
    const rotated = await post("/api/v1/auth/refresh", { refresh_token: original });
    const live = readString(rotated.body, "refresh_token");

    const replayed = await post("/api/v1/auth/refresh", { refresh_token: original });
    expect(replayed.status).toBe(401);
    expect(replayed.body?.code).toBe("RevokedTokenError");

    // The token that was still good a moment ago is now dead too. This is the
    // whole reason the refresh mutex exists: two overlapping refreshes would
    // trigger exactly this and log a legitimate user out mid-session.
    const afterTheft = await post("/api/v1/auth/refresh", { refresh_token: live });
    expect(afterTheft.status).toBe(401);
    expect(afterTheft.body?.code).toBe("RevokedTokenError");
  });

  it("revokes on logout and answers 204", async () => {
    await post("/api/v1/auth/register", NEW_ACCOUNT);
    const { body } = await post("/api/v1/auth/login", NEW_ACCOUNT);
    const refreshToken = readString(body, "refresh_token");

    const loggedOut = await post("/api/v1/auth/logout", { refresh_token: refreshToken });
    expect(loggedOut.status).toBe(204);
    expect(loggedOut.body).toBeNull();

    const afterLogout = await post("/api/v1/auth/refresh", { refresh_token: refreshToken });
    expect(afterLogout.status).toBe(401);
    expect(afterLogout.body?.code).toBe("RevokedTokenError");
  });

  it("refuses an access token where a refresh token belongs", async () => {
    const { body } = await post("/api/v1/auth/login", {
      email: SEEDED_USER.email,
      password: SEEDED_USER.password,
    });

    const { status, body: failure } = await post("/api/v1/auth/refresh", {
      refresh_token: readString(body, "access_token"),
    });

    expect(status).toBe(401);
    expect(failure?.code).toBe("InvalidTokenError");
  });

  it("answers /me with the identity and every membership, unscoped", async () => {
    const { body } = await post("/api/v1/auth/login", {
      email: SEEDED_USER.email,
      password: SEEDED_USER.password,
    });

    // No `X-Workspace-Id`, deliberately: `/me` is what a client reads *before* it
    // can choose one, so a handler that required the header would make the answer
    // depend on the question.
    const { status, body: me } = await backendMe(readString(body, "access_token"));

    expect(status).toBe(200);
    expect(me?.email).toBe(SEEDED_USER.email);
    // Both memberships. A fixture that returned only the registration workspace
    // would make every multi-workspace assertion in the app untestable.
    expect(me?.workspaces).toEqual([
      {
        workspace_id: "c72b04f9-1d63-4e8a-b095-6f3d81a7c250",
        name: "Analytical Engine",
        role: "owner",
        joined_at: "2026-01-14T09:12:00.000Z",
      },
      {
        workspace_id: "5a1f7d38-2c94-4b17-8e60-9d4a3b2c1e05",
        name: "Signal Room",
        role: "member",
        joined_at: "2026-03-02T14:05:00.000Z",
      },
    ]);
  });

  it("names the workspace a registration created", async () => {
    await post("/api/v1/auth/register", NEW_ACCOUNT);
    const { body } = await post("/api/v1/auth/login", NEW_ACCOUNT);

    const { body: me } = await backendMe(readString(body, "access_token"));
    const membership = (me?.workspaces as { name: string; role: string }[])[0];

    // The name the user typed, read back — which nothing in the contract could do
    // before `/me`, and which is why the switcher used to label a workspace with
    // the first eight characters of its id.
    expect(membership?.name).toBe(NEW_ACCOUNT.workspace_name);
    expect(membership?.role).toBe("owner");
  });

  it.each([
    ["no Authorization header", null, "http_401"],
    ["a token this mock did not mint", "not.a.token", "InvalidTokenError"],
  ])("401s /me given %s", async (_label, token, code) => {
    const { status, body } = await backendMe(token);

    expect(status).toBe(401);
    expect(body?.code).toBe(code);
  });

  it("401s /me for a refresh token presented as a bearer", async () => {
    const { body } = await post("/api/v1/auth/login", {
      email: SEEDED_USER.email,
      password: SEEDED_USER.password,
    });

    const { status, body: failure } = await backendMe(readString(body, "refresh_token"));

    expect(status).toBe(401);
    expect(failure?.code).toBe("InvalidTokenError");
  });

  it("401s /me when the token outlived the user it names", async () => {
    await post("/api/v1/auth/register", NEW_ACCOUNT);
    const { body } = await post("/api/v1/auth/login", NEW_ACCOUNT);

    // The store is emptied back to its seed, so the account this token names is
    // gone while the token itself is still perfectly valid. The backend answers
    // 401 rather than 404: the credential is what is wrong, and 401 is the only
    // status that makes a client discard it.
    resetAuthStore();

    const { status, body: failure } = await backendMe(readString(body, "access_token"));

    expect(status).toBe(401);
    expect(failure?.code).toBe("InvalidTokenError");
  });
});

/** `/me` is the one GET among the session routes, and the one that takes a bearer. */
async function getMe(accessToken: string | null): Promise<Exchange> {
  const response = await fetch("/api/session/me", {
    headers: accessToken === null ? {} : { authorization: `Bearer ${accessToken}` },
  });

  const text = await response.text();
  return { status: response.status, body: text.length > 0 ? JSON.parse(text) : null };
}

describe("session handlers", () => {
  it("returns the grant shape and never the refresh token", async () => {
    const { status, body } = await post("/api/session/login", {
      email: SEEDED_USER.email,
      password: SEEDED_USER.password,
    });

    expect(status).toBe(200);
    // Two keys, and no `identity`: the route used to echo back the address the
    // caller had typed, for want of anywhere to look one up. `/api/session/me`
    // is that place, so a grant is a grant.
    expect(Object.keys(body ?? {}).sort()).toEqual(["accessToken", "expiresIn"]);
    // The omission is the entire point of the BFF: the refresh token stops at the
    // server. Asserting it makes a future change that starts leaking one fail a
    // test rather than a security review.
    expect(JSON.stringify(body)).not.toContain("refresh");
  });

  it("keeps the identity readable across a rotation", async () => {
    const registered = await post("/api/session/register", {
      email: NEW_ACCOUNT.email,
      password: NEW_ACCOUNT.password,
      workspaceName: NEW_ACCOUNT.workspace_name,
    });

    const refreshed = await post("/api/session/refresh");
    expect(refreshed.status).toBe(200);

    // The refresh exchange knows nothing about the user, and no longer has to:
    // it used to carry an identity across every rotation, because losing it
    // blanked the user menu every fifteen minutes. The rotated token answers the
    // same `/me` as the one it replaced, which is what makes that unnecessary.
    expect(refreshed.body).not.toHaveProperty("identity");

    const before = await getMe(readString(registered.body, "accessToken"));
    const after = await getMe(readString(refreshed.body, "accessToken"));

    expect(before.body).toEqual(after.body);
    expect(after.body?.email).toBe(NEW_ACCOUNT.email);
  });

  /**
   * The property the real route's missing CSRF guard rests on: `/me` reads no
   * cookie, so the fake must not quietly acquire ambient authority the real one
   * does not have. A session is live at this point — the login above set the
   * simulated cookie — and the call still fails without a bearer.
   */
  it("401s without a bearer even while a session cookie exists", async () => {
    await post("/api/session/login", {
      email: SEEDED_USER.email,
      password: SEEDED_USER.password,
    });

    const { status, body } = await getMe(null);

    expect(status).toBe(401);
    expect(body?.code).toBe("no_token");
  });

  it("401s a refresh token presented as a bearer", async () => {
    // The two tokens are interchangeable strings to anything that does not read
    // `type`, so a route that accepted either would give a fifteen-minute
    // credential the reach of a seven-day one.
    const { body } = await post("/api/v1/auth/login", {
      email: SEEDED_USER.email,
      password: SEEDED_USER.password,
    });

    const { status } = await getMe(readString(body, "refresh_token"));

    expect(status).toBe(401);
  });

  it("401s a refresh with no session rather than minting one", async () => {
    const { status, body } = await post("/api/session/refresh");

    expect(status).toBe(401);
    expect(body?.code).toBe("no_session");
  });

  it("clears the simulated cookie on logout", async () => {
    await post("/api/session/login", {
      email: SEEDED_USER.email,
      password: SEEDED_USER.password,
    });

    expect((await post("/api/session/logout")).status).toBe(204);
    expect((await post("/api/session/refresh")).status).toBe(401);
  });
});

/**
 * ─── Phase 6: the management surface ────────────────────────────────────────
 *
 * The first handlers with a real role model, so what these tests pin is the
 * *authorization chain* — 401 → 404 → 403 in that order, with the backend's
 * exact envelopes — plus the two flows whose whole meaning is a sequence of
 * states: an invitation that is redeemed once, and a member removal that
 * cascades. Every membership below the seeded ones is minted through the same
 * two routes a person would use (invite, accept), because that keeps the tests
 * honest about which paths can even produce a viewer or an admin.
 */

/** `SEEDED_USER`'s two memberships, by name — the same ids the `/me` test pins. */
const OWNER_WORKSPACE = "c72b04f9-1d63-4e8a-b095-6f3d81a7c250";
const MEMBER_WORKSPACE = "5a1f7d38-2c94-4b17-8e60-9d4a3b2c1e05";

/** Comfortably past the eight-character minimum, like the e2e credentials mint. */
const INVITEE_PASSWORD = "petal-motor-9188";

interface WireExchange {
  status: number;
  // `any`, deliberately and only here (the lint rule is off for test files):
  // these assertions walk list bodies and nested fields, and per-field casts
  // would bury what each test is about.
  body: any;
}

async function call(
  method: string,
  path: string,
  init: { token?: string; workspaceId?: string; body?: unknown } = {},
): Promise<WireExchange> {
  const response = await fetch(path, {
    method,
    headers: {
      ...(init.body === undefined ? null : { "content-type": "application/json" }),
      ...(init.token === undefined ? null : { authorization: `Bearer ${init.token}` }),
      ...(init.workspaceId === undefined ? null : { "x-workspace-id": init.workspaceId }),
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });

  const text = await response.text();
  return { status: response.status, body: text.length > 0 ? JSON.parse(text) : null };
}

async function logIn(email: string, password: string): Promise<string> {
  const { body } = await post("/api/v1/auth/login", { email, password });
  return readString(body, "access_token");
}

function seededToken(): Promise<string> {
  return logIn(SEEDED_USER.email, SEEDED_USER.password);
}

/** A fresh workspace whose owner this test controls outright. */
async function registerOwner(): Promise<{ token: string; workspaceId: string; userId: string }> {
  const { body } = await post("/api/v1/auth/register", NEW_ACCOUNT);
  return {
    token: await logIn(NEW_ACCOUNT.email, NEW_ACCOUNT.password),
    workspaceId: readString(body, "workspace_id"),
    userId: readString(body, "user_id"),
  };
}

/**
 * Invite → accept, returning the new member's user id. Registration only mints
 * owners, so this is the sole route to a below-owner membership — which is the
 * point: a helper that poked the store directly would bypass exactly the flow
 * under test.
 */
async function addMember(
  token: string,
  workspaceId: string,
  email: string,
  role: string,
): Promise<string> {
  const invited = await call("POST", `/api/v1/workspaces/${workspaceId}/invitations`, {
    token,
    body: { email, role },
  });
  expect(invited.status).toBe(201);

  const accepted = await call("POST", "/api/v1/invitations/accept", {
    body: {
      token: invitationTokenFor(invited.body.invitation_id as string),
      password: INVITEE_PASSWORD,
    },
  });
  expect(accepted.status).toBe(200);

  return accepted.body.user_id as string;
}

describe("member handlers", () => {
  it("403s the members list for a caller whose role is member", async () => {
    const token = await seededToken();

    const { status, body } = await call("GET", `/api/v1/workspaces/${MEMBER_WORKSPACE}/members`, {
      token,
    });

    expect(status).toBe(403);
    // The whole envelope, because `normalizeError` renders both halves: the
    // sentence names the missing role, the code picks the error kind.
    expect(body).toEqual({
      detail: "This action requires the 'admin' role or higher",
      code: "InsufficientRoleError",
    });
  });

  it("404s a non-member as though the workspace did not exist", async () => {
    const token = await seededToken();

    const { status, body } = await call(
      "GET",
      "/api/v1/workspaces/0b6f2a94-3c81-4e57-9d20-5a7e8c1f6b43/members",
      { token },
    );

    // Never 403: a non-member must not learn that the workspace exists, so the
    // detail is literally "Workspace not found" — not a member-shaped message.
    expect(status).toBe(404);
    expect(body).toEqual({ detail: "Workspace not found", code: "NotAMemberError" });
  });

  it("lists member rows dated by their join, not by the user", async () => {
    const token = await seededToken();

    const { status, body } = await call("GET", `/api/v1/workspaces/${OWNER_WORKSPACE}/members`, {
      token,
    });

    expect(status).toBe(200);
    expect(body).toEqual([
      {
        workspace_id: OWNER_WORKSPACE,
        user_id: SEEDED_USER.userId,
        role: "owner",
        created_at: "2026-01-14T09:12:00.000Z",
      },
    ]);
  });

  it("409s a role change that targets the owner", async () => {
    const { token, workspaceId, userId } = await registerOwner();

    const { status, body } = await call(
      "PATCH",
      `/api/v1/workspaces/${workspaceId}/members/${userId}`,
      { token, body: { role: "member" } },
    );

    expect(status).toBe(409);
    expect(body).toEqual({
      detail: "The workspace owner cannot be removed, demoted, or reassigned",
      code: "CannotRemoveOwnerError",
    });
  });

  it("409s granting the owner role through a role change", async () => {
    const { token, workspaceId } = await registerOwner();
    const memberId = await addMember(token, workspaceId, "lin@hookforge.dev", "member");

    const { status, body } = await call(
      "PATCH",
      `/api/v1/workspaces/${workspaceId}/members/${memberId}`,
      { token, body: { role: "owner" } },
    );

    // The other half of the single-owner invariant: the owner is untouchable
    // above, and here nobody else can be *made* one.
    expect(status).toBe(409);
    expect(body).toEqual({
      detail: "The owner role cannot be assigned via a role change",
      code: "CannotRemoveOwnerError",
    });
  });

  it("removes a member and cascades onto their pending invitations", async () => {
    const { token, workspaceId } = await registerOwner();
    const memberId = await addMember(token, workspaceId, "pat@hookforge.dev", "member");

    // A second, still-pending invite for the same address — differently cased
    // on purpose, because the cascade's casefold matching is a security path:
    // a still-valid emailed link must not let a removed member rejoin.
    await call("POST", `/api/v1/workspaces/${workspaceId}/invitations`, {
      token,
      body: { email: "Pat@hookforge.dev", role: "admin" },
    });

    const removed = await call("DELETE", `/api/v1/workspaces/${workspaceId}/members/${memberId}`, {
      token,
    });
    expect(removed.status).toBe(204);

    const invitations = await call("GET", `/api/v1/workspaces/${workspaceId}/invitations`, {
      token,
    });
    expect(invitations.body).toEqual([]);

    const members = await call("GET", `/api/v1/workspaces/${workspaceId}/members`, { token });
    expect(members.body.map((row: { user_id: string }) => row.user_id)).not.toContain(memberId);
  });
});

describe("invitation handlers", () => {
  it("201s a create with the reference and never the token", async () => {
    const { token, workspaceId } = await registerOwner();

    const { status, body } = await call("POST", `/api/v1/workspaces/${workspaceId}/invitations`, {
      token,
      body: { email: "dana@hookforge.dev", role: "member" },
    });

    expect(status).toBe(201);
    // Exactly these four keys: the raw token travels by email only, so its
    // absence from the create response is a contract fact, not an oversight.
    expect(Object.keys(body ?? {}).sort()).toEqual([
      "email",
      "expires_at",
      "invitation_id",
      "role",
    ]);
    // Not by value either — the mock's derivable token must not leak through.
    expect(JSON.stringify(body)).not.toContain("inv-tok-");
  });

  it("404s an accept whose token resolves to nothing", async () => {
    const { status, body } = await call("POST", "/api/v1/invitations/accept", {
      body: { token: invitationTokenFor("ffffffff-0000-4000-8000-000000000000") },
    });

    // Revoked answers identically: the row was hard deleted, so "never
    // existed" and "was revoked" are one 404 by construction.
    expect(status).toBe(404);
    expect(body).toEqual({ detail: "Invitation not found", code: "InvitationNotFoundError" });
  });

  it("410s an expired invitation with the backend's sentence", async () => {
    const expired = invitationFixtures.find((row) => row.id === INVITATION_IDS.expiredMiriam);

    const { status, body } = await call("POST", "/api/v1/invitations/accept", {
      body: { token: invitationTokenFor(INVITATION_IDS.expiredMiriam) },
    });

    expect(status).toBe(410);
    expect(body?.code).toBe("InvitationExpiredError");
    // The exact template — id and timestamp inline — because the accept page
    // shows this sentence to a person holding a dead link.
    expect(body?.detail).toBe(
      `Invitation ${INVITATION_IDS.expiredMiriam} expired at ${expired?.expires_at}`,
    );
  });

  it("422s a brand-new invitee who supplies no password", async () => {
    const { token, workspaceId } = await registerOwner();
    const invited = await call("POST", `/api/v1/workspaces/${workspaceId}/invitations`, {
      token,
      body: { email: "noor@hookforge.dev", role: "member" },
    });

    const accepted = await call("POST", "/api/v1/invitations/accept", {
      body: { token: invitationTokenFor(invited.body.invitation_id as string) },
    });

    // `WeakPasswordError`, not a pydantic loc-list: the edge allows a null
    // password (existing users never need one), so the refusal is the use
    // case's — and this sentence is the accept page's cue to show the field.
    expect(accepted.status).toBe(422);
    expect(accepted.body).toEqual({
      detail: "A password is required to create your account",
      code: "WeakPasswordError",
    });
  });

  it("creates the account and membership on a passworded accept", async () => {
    const { token, workspaceId } = await registerOwner();
    const invited = await call("POST", `/api/v1/workspaces/${workspaceId}/invitations`, {
      token,
      body: { email: "noor@hookforge.dev", role: "admin" },
    });

    const accepted = await call("POST", "/api/v1/invitations/accept", {
      body: {
        token: invitationTokenFor(invited.body.invitation_id as string),
        password: INVITEE_PASSWORD,
      },
    });

    expect(accepted.status).toBe(200);
    expect(accepted.body.workspace_id).toBe(workspaceId);
    expect(accepted.body.role).toBe("admin");

    // Proven through another route, not by trusting the response: the members
    // list an admin reads now carries the new membership...
    const members = await call("GET", `/api/v1/workspaces/${workspaceId}/members`, { token });
    expect(
      members.body.map((row: { user_id: string; role: string }) => [row.user_id, row.role]),
    ).toContainEqual([accepted.body.user_id, "admin"]);

    // ...and the account is real enough to sign in with the password it chose,
    // which the accept response deliberately did not do for it (no tokens).
    expect(await logIn("noor@hookforge.dev", INVITEE_PASSWORD)).not.toBe("");
  });

  it("ignores the password entirely for an existing account", async () => {
    const { token, workspaceId } = await registerOwner();
    // Differently cased on purpose: identity is the invite's email, matched
    // case-insensitively against the directory.
    const invited = await call("POST", `/api/v1/workspaces/${workspaceId}/invitations`, {
      token,
      body: { email: "ADA@hookforge.dev", role: "viewer" },
    });

    const accepted = await call("POST", "/api/v1/invitations/accept", {
      body: {
        token: invitationTokenFor(invited.body.invitation_id as string),
        password: "not-adas-password",
      },
    });

    // Not verified, not stored: the wrong password neither blocked the accept
    // nor overwrote the real one.
    expect(accepted.status).toBe(200);
    expect(accepted.body.user_id).toBe(SEEDED_USER.userId);
    expect(accepted.body.role).toBe("viewer");
    expect(await logIn(SEEDED_USER.email, SEEDED_USER.password)).not.toBe("");
  });

  it("answers a second accept with the current role, never a downgrade", async () => {
    const { token, workspaceId } = await registerOwner();
    const memberId = await addMember(token, workspaceId, "mia@hookforge.dev", "admin");

    // A second invitation for the same address at a *lower* role, to make a
    // downgrade observable if the handler ever performed one. (The same-token
    // path is asserted separately below — redeemed rows survive, faithfully.)
    const again = await call("POST", `/api/v1/workspaces/${workspaceId}/invitations`, {
      token,
      body: { email: "mia@hookforge.dev", role: "viewer" },
    });
    const accepted = await call("POST", "/api/v1/invitations/accept", {
      body: { token: invitationTokenFor(again.body.invitation_id as string) },
    });

    expect(accepted.status).toBe(200);
    expect(accepted.body.user_id).toBe(memberId);
    expect(accepted.body.role).toBe("admin");
  });

  /**
   * Production keeps the redeemed row — the member unique-key, not a status
   * flag, is what makes redemption idempotent — so a second click on the same
   * emailed link must be a clean 200 with the current role, never a 404. The
   * mock deleting on accept was an early divergence this pins against.
   */
  it("answers the same token twice — a redeemed link stays a clean 200", async () => {
    const { token, workspaceId } = await registerOwner();
    const invite = await call("POST", `/api/v1/workspaces/${workspaceId}/invitations`, {
      token,
      body: { email: "noor@hookforge.dev", role: "member" },
    });
    const acceptToken = invitationTokenFor(invite.body.invitation_id as string);

    const first = await call("POST", "/api/v1/invitations/accept", {
      body: { token: acceptToken, password: "signal-room-2026" },
    });
    const second = await call("POST", "/api/v1/invitations/accept", {
      body: { token: acceptToken },
    });

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(second.body.user_id).toBe(first.body.user_id);
    expect(second.body.role).toBe("member");
  });
});

describe("audit log handlers", () => {
  it("filters by action, resource type and time window", async () => {
    const token = await seededToken();
    const base = `/api/v1/workspaces/${OWNER_WORKSPACE}/audit-logs`;

    const byAction = await call("GET", `${base}?action=invitation.created`, { token });
    expect(byAction.status).toBe(200);
    expect(byAction.body.map((row: { action: string }) => row.action)).toEqual([
      "invitation.created",
      "invitation.created",
    ]);

    const byResource = await call("GET", `${base}?resource_type=workspace_member`, { token });
    expect(byResource.body.map((row: { action: string }) => row.action)).toEqual([
      "member.removed",
      "member.role_changed",
      "invitation.accepted",
    ]);

    // `since` inclusive, `until` exclusive — the repository's exact bounds,
    // pinned by aiming both edges at seeded timestamps.
    const windowed = await call(
      "GET",
      `${base}?since=2026-07-15T11:20:00.000Z&until=2026-07-28T09:30:00.000Z`,
      { token },
    );
    expect(windowed.body.map((row: { created_at: string }) => row.created_at)).toEqual([
      "2026-07-22T16:45:00.000Z",
      "2026-07-15T11:20:00.000Z",
    ]);
  });

  it("paginates newest-first with offset and limit", async () => {
    const { token, workspaceId } = await registerOwner();
    // A fresh workspace, so the seeded history is the *whole* ledger and every
    // page boundary is known in advance.
    const seeded = seedAuditRows(workspaceId, 5);

    const base = `/api/v1/workspaces/${workspaceId}/audit-logs`;

    const firstPage = await call("GET", `${base}?limit=2`, { token });
    expect(firstPage.status).toBe(200);
    expect(firstPage.body.map((row: { id: string }) => row.id)).toEqual([
      seeded[0]?.id,
      seeded[1]?.id,
    ]);

    const secondPage = await call("GET", `${base}?limit=2&offset=2`, { token });
    expect(secondPage.body.map((row: { id: string }) => row.id)).toEqual([
      seeded[2]?.id,
      seeded[3]?.id,
    ]);
  });
});

describe("api key handlers", () => {
  it("hands the raw key back exactly once", async () => {
    const token = await seededToken();

    const created = await call("POST", "/api/v1/api-keys", {
      token,
      workspaceId: OWNER_WORKSPACE,
      body: { name: "Reporting job" },
    });

    expect(created.status).toBe(201);
    expect(created.body.raw_key).toMatch(/^hf_live_[0-9a-f]{32}$/);

    const listed = await call("GET", "/api/v1/api-keys", { token, workspaceId: OWNER_WORKSPACE });
    expect(listed.body.find((row: { id: string }) => row.id === created.body.id)).toMatchObject({
      name: "Reporting job",
      is_active: true,
    });
    // Neither the field nor the value: the list path must never carry the
    // secret, and this is the assertion that keeps a "reveal again" feature
    // unimplementable against the mock.
    expect(JSON.stringify(listed.body)).not.toContain("raw_key");
    expect(JSON.stringify(listed.body)).not.toContain(created.body.raw_key);
  });

  it("soft-revokes: the flag flips and the row stays listed", async () => {
    const token = await seededToken();

    const revoked = await call("DELETE", `/api/v1/api-keys/${API_KEY_IDS.ci}`, {
      token,
      workspaceId: OWNER_WORKSPACE,
    });
    expect(revoked.status).toBe(204);

    const listed = await call("GET", "/api/v1/api-keys", { token, workspaceId: OWNER_WORKSPACE });
    expect(listed.body.find((row: { id: string }) => row.id === API_KEY_IDS.ci)).toMatchObject({
      is_active: false,
    });

    // Foreign and missing both 404 — key ids are not probeable across
    // workspaces, and a revoke is not idempotent-silent like an endpoint delete.
    const missing = await call("DELETE", "/api/v1/api-keys/0e59c1f8-7a24-4b63-8d05-2f91c6e73a48", {
      token,
      workspaceId: OWNER_WORKSPACE,
    });
    expect(missing.status).toBe(404);
    expect(missing.body?.code).toBe("ApiKeyNotFoundError");
  });

  it("403s a viewer JWT on create but lets it read the list", async () => {
    const { token, workspaceId } = await registerOwner();
    await addMember(token, workspaceId, "vera@hookforge.dev", "viewer");
    const viewerToken = await logIn("vera@hookforge.dev", INVITEE_PASSWORD);

    const refused = await call("POST", "/api/v1/api-keys", {
      token: viewerToken,
      workspaceId,
      body: { name: "Should never exist" },
    });
    expect(refused.status).toBe(403);
    expect(refused.body).toEqual({
      detail: "This action requires the 'admin' role or higher",
      code: "InsufficientRoleError",
    });

    // The read gate is membership alone: the list carries no secrets, so a
    // viewer sees it — empty here, because this workspace has minted no keys.
    const listed = await call("GET", "/api/v1/api-keys", { token: viewerToken, workspaceId });
    expect(listed.status).toBe(200);
    expect(listed.body).toEqual([]);
  });

  it("404s a token whose subject is gone — this path never looks the user up", async () => {
    // A well-signed token for a subject the store has never held. The backend's
    // `get_current_workspace` (auth.py `_resolve_membership`) does no user
    // lookup on the bearer path: a dead subject simply resolves zero
    // memberships, which is the anti-enumeration NotAMemberError 404 — not the
    // 401 `/auth/me` answers the same ghost with (that route's use case does
    // look the user up).
    const ghost = issueTokenPair("f4c1d9e2-3b58-47a6-9e01-8d2c5b7a4f36").access_token;

    const withHeader = await call("GET", "/api/v1/api-keys", {
      token: ghost,
      workspaceId: OWNER_WORKSPACE,
    });
    expect(withHeader.status).toBe(404);
    expect(withHeader.body?.code).toBe("NotAMemberError");

    const withoutHeader = await call("GET", "/api/v1/api-keys", { token: ghost });
    expect(withoutHeader.status).toBe(404);
    expect(withoutHeader.body?.code).toBe("NotAMemberError");
  });
});
