import type { TokenResponseDto } from "@/lib/api/dto";

/**
 * The fake account directory and the token mint.
 *
 * Unlike the delivery fixtures, this one is *mutable*: registering creates a
 * user, refreshing rotates a token, logging out revokes one. Auth is a state
 * machine, and a mock that answered from a frozen array could not tell a valid
 * refresh from a replayed one — which is the single behaviour the session layer
 * most needs a fake for.
 *
 * Module scope is the store. Every consumer (the Vitest node server, the
 * `next dev` instrumentation server, the browser worker) imports the same
 * module, so the handlers close over one directory rather than three that drift.
 */

/**
 * One row of `GET /auth/me`'s `workspaces`. It is a *membership*, not a
 * workspace: the role and the join date belong to the pair, which is why the
 * backend returns them inline rather than making a client join two lists.
 */
export interface MockMembership {
  readonly workspaceId: string;
  readonly name: string;
  /** A plain string, as the contract has it — responses never narrow the role enum. */
  readonly role: string;
  /** ISO-8601, the format `datetime` serialises to. `/me` sorts on it. */
  readonly joinedAt: string;
}

export interface MockUser {
  readonly userId: string;
  /**
   * The workspace registration created — the one and only id `RegisterResponse`
   * names. Kept beside `workspaces` rather than derived from it because the
   * register handler has to answer with exactly this one, and `workspaces[0]`
   * would be a re-derivation that a re-sorted fixture could silently change.
   */
  readonly workspaceId: string;
  readonly email: string;
  /**
   * Plaintext, deliberately. The real backend stores a bcrypt hash; hashing here
   * would protect nothing and would make it impossible to read which fixture is
   * which from the file that defines them.
   */
  readonly password: string;
  readonly createdAt: string;
  readonly lastLoginAt: string | null;
  /**
   * Every membership, oldest first — the order `AuthUseCases.me` sorts into
   * (`joined_at`, then name). Handlers return it as-is, so a test that asserts on
   * the first entry is asserting on the same thing the app calls the default.
   */
  readonly workspaces: readonly MockMembership[];
}

/**
 * The account the demo and the e2e specs sign in with when nobody registered
 * first — and the only fixture with **two** memberships.
 *
 * That second workspace is not decoration. A switcher with one entry cannot be
 * distinguished from a switcher that ignores its input, so every assertion about
 * selecting, persisting and re-scoping needs an account that has something to
 * select between. Registration mints one workspace, so no flow can produce this
 * state; the fixture has to.
 */
export const SEEDED_USER: MockUser = {
  userId: "3d9a5c17-84e0-4b62-9f31-7c05a2e6d418",
  workspaceId: "c72b04f9-1d63-4e8a-b095-6f3d81a7c250",
  email: "ada@hookforge.dev",
  password: "signal-room-2026",
  createdAt: "2026-01-14T09:12:00.000Z",
  lastLoginAt: "2026-07-25T08:41:00.000Z",
  workspaces: [
    {
      workspaceId: "c72b04f9-1d63-4e8a-b095-6f3d81a7c250",
      name: "Analytical Engine",
      role: "owner",
      joinedAt: "2026-01-14T09:12:00.000Z",
    },
    {
      workspaceId: "5a1f7d38-2c94-4b17-8e60-9d4a3b2c1e05",
      name: "Signal Room",
      role: "member",
      joinedAt: "2026-03-02T14:05:00.000Z",
    },
  ],
};

/**
 * `settings.access_token_ttl` in the backend's defaults. It is the number the
 * proactive refresh timer schedules against, so a mock that invented its own
 * would make every timing test measure the mock instead of the app.
 */
export const ACCESS_TOKEN_TTL_SECONDS = 900;

/** `settings.refresh_token_ttl` — seven days, matching `REFRESH_COOKIE_MAX_AGE_SECONDS`. */
export const REFRESH_TOKEN_TTL_SECONDS = 604_800;

export interface MockTokenClaims {
  readonly userId: string;
  readonly jti: string;
  readonly tokenType: string;
  /** Seconds since the epoch, as JWT carries them — not milliseconds. */
  readonly issuedAt: number;
  readonly expiresAt: number;
}

/**
 * Keyed by the address exactly as it was given. The backend looks a user up with
 * a plain equality match on the stored column, so `Ada@…` and `ada@…` are two
 * different accounts there; a helpfully case-insensitive mock would hide that,
 * and the first bug report would be a user who cannot sign into the account they
 * just made.
 */
const users = new Map<string, MockUser>();

/** The same rows, keyed by `sub` — see `findUserById`. Written by every path that writes `users`. */
const usersById = new Map<string, MockUser>();

/** Live refresh jtis, jti → owner. Absence is what "already rotated or revoked" means. */
const liveRefreshJtis = new Map<string, string>();

let minted = 0;

/**
 * Ids are a counter rather than `crypto.randomUUID()`: a failing test should
 * print the same id on every run, and `randomUUID` is absent or guarded in some
 * of the four environments these handlers run in. The shape is a real v4 —
 * version nibble `4`, variant `8` — because `RegisterResponse` is parsed with
 * `z.uuid()` and a plausible-looking non-UUID would be dropped as a contract
 * failure at exactly the point the workspace id is learned.
 */
function nextId(): string {
  minted += 1;
  return `9e0c0000-0000-4000-8000-${minted.toString(16).padStart(12, "0")}`;
}

export function findUser(email: string): MockUser | null {
  return users.get(email) ?? null;
}

/**
 * The lookup `/auth/me` needs, and the reason it is a second index rather than a
 * scan: the bearer names a `sub` and nothing else, so every identity read is by
 * id, and a linear search over a `Map` keyed by email would be the mock quietly
 * modelling a database the backend does not have.
 */
export function findUserById(userId: string): MockUser | null {
  return usersById.get(userId) ?? null;
}

export function createUser(email: string, password: string, workspaceName: string): MockUser {
  // Register creates the workspace and the owner membership in the same
  // transaction, so a user without a workspace is not a state this mock can
  // reach — the same reason the register response can promise both ids.
  const workspaceId = nextId();
  const now = new Date().toISOString();

  const user: MockUser = {
    userId: nextId(),
    workspaceId,
    email,
    password,
    createdAt: now,
    // Registration chains a login, so this is overwritten a moment later. Seeded
    // rather than left null so the field is never `null` for a *registered*
    // session, which is the only kind this mock can produce.
    lastLoginAt: now,
    // `owner`, because that is the role the backend's register use case grants
    // the creator. A mock that said `member` would let a future role check pass
    // here and fail against the real API.
    workspaces: [{ workspaceId, name: workspaceName, role: "owner", joinedAt: now }],
  };

  users.set(email, user);
  usersById.set(user.userId, user);
  return user;
}

/**
 * ─── Phase 6: the membership surface ────────────────────────────────────────
 *
 * The members/invitations handlers read and write *memberships*, which this
 * store has carried since Phase 2 but never mutated after creation. Every
 * helper below goes through `replaceUser`, because `MockUser` is deliberately
 * readonly: a membership change is a new user object in both indexes, never an
 * in-place write — which is also what keeps `SEEDED_USER` itself pristine for
 * `resetAuthStore()` to restore.
 */

/** Both halves of a member row: the identity and the membership that scopes it. */
export interface WorkspaceMemberRecord {
  readonly user: MockUser;
  readonly membership: MockMembership;
}

/**
 * Every membership in a workspace, joined-oldest first — the repository's
 * `order_by(created_at)`, so the members screen and a spec agree on row order
 * without either sorting for itself.
 */
export function listWorkspaceMembers(workspaceId: string): WorkspaceMemberRecord[] {
  const records: WorkspaceMemberRecord[] = [];

  for (const user of usersById.values()) {
    const membership = user.workspaces.find((entry) => entry.workspaceId === workspaceId);
    if (membership !== undefined) records.push({ user, membership });
  }

  return records.sort((a, b) => a.membership.joinedAt.localeCompare(b.membership.joinedAt));
}

/**
 * The caller's standing in a workspace, or `null` for a non-member — the one
 * bit the 404-versus-403 split in `requireWorkspaceRole` turns on.
 */
export function roleInWorkspace(userId: string, workspaceId: string): string | null {
  const user = usersById.get(userId);
  return user?.workspaces.find((entry) => entry.workspaceId === workspaceId)?.role ?? null;
}

/**
 * Case-insensitive, unlike `findUser` above — and both are faithful. Login
 * matches the stored column exactly, so `Ada@…` and `ada@…` are different
 * accounts there. The invitation flow `casefold()`s on purpose: the invite may
 * be differently-cased than the account it targets, and the accept and the
 * removal cascade must find it anyway (that cascade is a security path).
 */
export function findUserByEmailInsensitive(email: string): MockUser | null {
  const target = email.toLowerCase();

  for (const user of usersById.values()) {
    if (user.email.toLowerCase() === target) return user;
  }
  return null;
}

/** Rewrites a user in both indexes — the split-brain guard every mutation shares. */
function replaceUser(next: MockUser): void {
  users.set(next.email, next);
  usersById.set(next.userId, next);
}

/**
 * What to call a workspace only an id names. Memberships carry the name, so
 * any existing member's row answers; the fallback exists because a membership
 * can be attached to a workspace whose every member has left — the mock keeps
 * no workspace table, on purpose, because the backend's `/me` is also the only
 * place the console ever learns a name from.
 */
function workspaceNameOf(workspaceId: string): string {
  for (const user of usersById.values()) {
    const membership = user.workspaces.find((entry) => entry.workspaceId === workspaceId);
    if (membership !== undefined) return membership.name;
  }
  return `Workspace ${workspaceId.slice(0, 8)}`;
}

/**
 * The accept flow's membership insert. Idempotence lives in the caller (the
 * handler answers with the *current* role when one exists); this helper is the
 * plain attach, appended last because `joinedAt: now` keeps the oldest-first
 * ordering `/me` promises.
 */
export function attachMembership(
  userId: string,
  workspaceId: string,
  role: string,
  name = workspaceNameOf(workspaceId),
): MockMembership | null {
  const user = usersById.get(userId);
  if (user === undefined) return null;

  const membership: MockMembership = {
    workspaceId,
    name,
    role,
    joinedAt: new Date().toISOString(),
  };

  replaceUser({ ...user, workspaces: [...user.workspaces, membership] });
  return membership;
}

/** The role change — `joinedAt` survives, because a promotion is not a re-join. */
export function updateMembershipRole(
  userId: string,
  workspaceId: string,
  role: string,
): MockMembership | null {
  const user = usersById.get(userId);
  const existing = user?.workspaces.find((entry) => entry.workspaceId === workspaceId);
  if (user === undefined || existing === undefined) return null;

  const updated: MockMembership = { ...existing, role };
  replaceUser({
    ...user,
    workspaces: user.workspaces.map((entry) => (entry === existing ? updated : entry)),
  });
  return updated;
}

/**
 * Detaches a membership; the user row itself survives, exactly as the backend
 * deletes from `workspace_members` and never from `users` — a removed member
 * can still sign in, and sees every workspace but this one.
 */
export function removeMembership(userId: string, workspaceId: string): boolean {
  const user = usersById.get(userId);
  if (user === undefined) return false;

  const remaining = user.workspaces.filter((entry) => entry.workspaceId !== workspaceId);
  if (remaining.length === user.workspaces.length) return false;

  replaceUser({ ...user, workspaces: remaining });
  return true;
}

/**
 * The account the accept flow creates for a brand-new invitee. Unlike
 * `createUser` above, no workspace is minted: the invitee joins one that
 * already exists, with the invite's role rather than `owner`. `workspaceId`
 * (the "registration workspace" field) is the invited workspace because it is
 * the only workspace this user has any relationship to; `lastLoginAt` stays
 * null because accepting is not logging in — the response mints no tokens, and
 * a fixture that pretended otherwise would hide exactly the redirect-to-login
 * step the accept page has to implement.
 */
export function createInvitedUser(
  email: string,
  password: string,
  workspaceId: string,
  role: string,
): MockUser {
  const now = new Date().toISOString();

  const user: MockUser = {
    userId: nextId(),
    workspaceId,
    email,
    password,
    createdAt: now,
    lastLoginAt: null,
    workspaces: [{ workspaceId, name: workspaceNameOf(workspaceId), role, joinedAt: now }],
  };

  replaceUser(user);
  return user;
}

/**
 * Mints an access + refresh pair and records the refresh jti as live, exactly as
 * `_issue_token_pair` stores it against its own TTL. Both the login and the
 * refresh path go through here, which is what makes rotation observable: the
 * pair handed back is always new, and only the newest refresh jti is in the map.
 */
export function issueTokenPair(userId: string): TokenResponseDto {
  const refreshJti = nextId();

  liveRefreshJtis.set(refreshJti, userId);

  return {
    access_token: mintToken(userId, nextId(), "access", ACCESS_TOKEN_TTL_SECONDS),
    refresh_token: mintToken(userId, refreshJti, "refresh", REFRESH_TOKEN_TTL_SECONDS),
    token_type: "bearer",
    expires_in: ACCESS_TOKEN_TTL_SECONDS,
  };
}

export function isRefreshJtiLive(jti: string): boolean {
  return liveRefreshJtis.has(jti);
}

export function revokeRefreshJti(jti: string): void {
  liveRefreshJtis.delete(jti);
}

/**
 * The theft response. A validly-signed refresh token whose jti is gone was
 * already rotated away, so somebody is holding a copy — the backend answers by
 * killing every session the user has, not just the presented one. Modelling only
 * the single-token rejection would let a test pass against a mock that is
 * kinder than production.
 */
export function revokeEveryRefreshJtiFor(userId: string): void {
  for (const [jti, owner] of liveRefreshJtis) {
    if (owner === userId) liveRefreshJtis.delete(jti);
  }
}

/**
 * Reads a token this module minted. Returns `null` for anything unreadable,
 * which is the mock's stand-in for a failed signature check: the real service
 * cannot tell a forged token from a corrupted one either, and both come back as
 * `InvalidTokenError`.
 */
export function readTokenClaims(token: string): MockTokenClaims | null {
  const parts = token.split(".");
  if (parts.length !== 3 || parts[2] !== SIGNATURE) return null;

  const payload = parts[1];
  if (payload === undefined) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(decodeBase64Url(payload));
  } catch {
    return null;
  }

  if (typeof parsed !== "object" || parsed === null) return null;
  const { sub, jti, type, iat, exp } = parsed as Record<string, unknown>;

  if (typeof sub !== "string" || typeof jti !== "string" || typeof type !== "string") return null;
  if (typeof iat !== "number" || typeof exp !== "number") return null;

  return { userId: sub, jti, tokenType: type, issuedAt: iat, expiresAt: exp };
}

/** Seconds, because every claim in a JWT is. */
export function nowInSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

/**
 * Empties the directory and re-seeds it. Tests call this between cases: the
 * store is module state, so a user registered by one test is still registered
 * for the next one, and the duplicate-email case would then pass or fail
 * depending on file order.
 */
export function resetAuthStore(): void {
  users.clear();
  usersById.clear();
  liveRefreshJtis.clear();
  minted = 0;
  users.set(SEEDED_USER.email, SEEDED_USER);
  // Both indexes, or `/auth/me` would 401 for the seeded account while `/login`
  // happily issued it a token — the exact split-brain a second index invites.
  usersById.set(SEEDED_USER.userId, SEEDED_USER);
}

resetAuthStore();

/**
 * A constant where a real signature would be, and it is never checked as a
 * signature — only as a marker that this module minted the token.
 *
 * Signing would need a key and an HMAC, and nothing on this side of the wire has
 * either: the frontend cannot verify a token (it has no secret) and has no
 * business trying, which is why `decodeAccessToken` in `lib/domain/session.ts`
 * reads the claims unverified and says so. What the app *does* require is that
 * the token is a genuine three-segment base64url JWT whose middle segment is
 * JSON — that decoder returns `null` for anything else, and a session built on
 * an unreadable token is treated as no session at all.
 */
const SIGNATURE = "hookforge-mock-signature-unverified";

function mintToken(userId: string, jti: string, type: string, ttlSeconds: number): string {
  const issuedAt = nowInSeconds();

  const header = encodeBase64Url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = encodeBase64Url(
    // Exactly the claim set `JwtTokenService._encode` writes — `sub`, `jti`,
    // `type`, `iat`, `exp` and nothing else. The absent ones matter as much as
    // the present ones: no `workspace_id` and no `email` is *why* the console has
    // to ask `/auth/me` who is calling instead of reading it off the token.
    JSON.stringify({ sub: userId, jti, type, iat: issuedAt, exp: issuedAt + ttlSeconds }),
  );

  return `${header}.${payload}.${SIGNATURE}`;
}

/**
 * base64url by hand rather than `Buffer.from(…, "base64url")`, because this
 * module is loaded in a browser too (the MSW worker) where `Buffer` does not
 * exist. `btoa` takes one character per byte, so the string is encoded to UTF-8
 * first — otherwise an email with an accent in it would produce a token whose
 * payload no longer round-trips through `TextDecoder`.
 */
function encodeBase64Url(value: string): string {
  const bytes = new TextEncoder().encode(value);

  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);

  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function decodeBase64Url(segment: string): string {
  const base64 = segment.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), "=");

  const binary = atob(padded);
  return new TextDecoder().decode(Uint8Array.from(binary, (character) => character.charCodeAt(0)));
}
