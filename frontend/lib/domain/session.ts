import type { WorkspaceRole } from "./capability";

/**
 * Who is signed in, as the UI understands it.
 *
 * It comes from two sources with different standing. `userId` and `expiresAt`
 * are read out of the access token's claims **without verifying the signature**,
 * because the browser has no key to check it with and no business making an
 * authorization decision anyway. `email` and the workspaces come from
 * `GET /api/v1/auth/me`, which the backend answered for this bearer — still not
 * an authorization decision here, but a fact this app was told rather than one it
 * inferred.
 */

/**
 * `unavailable` is the fourth state the phase plan did not name, and leaving it
 * out is what made a backend restart look like a sign-out.
 *
 * "We could not reach the service" is not "there is nobody here": the refresh
 * cookie is untouched and still valid, so the session is neither authenticated
 * *nor* anonymous. Collapsing it into `anonymous` sent the shell to `/login`,
 * where the gate — which reads the same cookie, still present — sent it straight
 * back, leaving a console rendered for nobody with no way out but a manual
 * reload. It is its own state so the shell can offer a retry instead.
 */
export type SessionStatus = "loading" | "authenticated" | "anonymous" | "unavailable";

/**
 * The query-key namespace identity lives under (`["session", "me"]` today).
 *
 * A named constant here rather than a string in each consumer, because three
 * places have to agree on it and two of them may not import each other:
 * `use-me.ts` builds the key, `WorkspaceProvider` exempts the namespace when a
 * switch invalidates everything else, and the 403 recovery in `features/toast`
 * invalidates exactly this namespace so a stale role re-derives. The dependency
 * rules put this one string in the only layer all three can reach.
 */
export const SESSION_KEY_NAMESPACE = "session";

export interface AccessTokenClaims {
  readonly userId: string;
  /** The token's own id. Useful in a bug report; never sent anywhere. */
  readonly jti: string | null;
  readonly tokenType: string | null;
  readonly issuedAt: Date | null;
  readonly expiresAt: Date | null;
}

export interface Session {
  readonly userId: string;
  /**
   * The address the account is registered under, as `/me` reports it. It is
   * **not** in the token — the access JWT carries `sub`, `jti`, `type`, `iat` and
   * `exp` and nothing else — so it is `null` for exactly as long as that query
   * has not answered.
   */
  readonly email: string | null;
  /**
   * The caller's *default* workspace: the first membership `/me` returned, which
   * the backend sorts by `joined_at` and breaks ties on by name.
   *
   * Not the workspace a request is scoped to. That is the switcher's selection,
   * it lives in `WorkspaceProvider`, and this is only where it starts. `null`
   * while `/me` is in flight, and also for a user with no memberships at all —
   * a real state, since the last one can be removed without deactivating them.
   */
  readonly workspaceId: string | null;
  /** When the in-memory access token lapses. The proactive refresh is scheduled off this. */
  readonly expiresAt: Date;
}

/**
 * A workspace as the switcher renders it.
 *
 * `name` is a real name now. It was `label` while the contract exposed no way to
 * read one back — `workspace_name` went out with a registration and no endpoint
 * ever returned it — so the only honest thing this app could say about a
 * workspace was a string derived from its id, and calling that field `name` would
 * have invited a component to present a guess as a fact. `/me` returns the name
 * the user chose, so the guess is gone and so is the euphemism.
 *
 * `role` arrived with Phase 6. It was on the `/me` wire from the start and the
 * mapper dropped it; now it is the input `roleToCapabilities` gates the console
 * with. It is a *snapshot* — the backend re-resolves the caller's role on every
 * request, so this value can be stale the moment an admin elsewhere changes it,
 * which is exactly why nothing here treats it as authorization (see
 * `lib/domain/capability.ts`).
 */
export interface WorkspaceSummary {
  readonly id: string;
  readonly name: string;
  readonly role: WorkspaceRole;
}

/**
 * Reads the claims out of a JWT without verifying it.
 *
 * Returns `null` rather than throwing for anything malformed. A token this app
 * cannot read is the same situation as no token at all — the session is not
 * usable — and a throw here would take down whatever rendered the user menu.
 */
export function decodeAccessToken(token: string): AccessTokenClaims | null {
  const payload = readJwtPayload(token);
  if (payload === null) return null;

  const userId = payload.sub;
  if (typeof userId !== "string" || userId.length === 0) return null;

  return {
    userId,
    jti: typeof payload.jti === "string" ? payload.jti : null,
    tokenType: typeof payload.type === "string" ? payload.type : null,
    issuedAt: toDate(payload.iat),
    expiresAt: toDate(payload.exp),
  };
}

function toDate(value: unknown): Date | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  // JWT times are seconds since the epoch; `new Date(seconds)` would put every
  // token in January 1970 and make the session look permanently expired.
  return new Date(value * 1000);
}

function readJwtPayload(token: string): Record<string, unknown> | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;

  const payload = parts[1];
  if (payload === undefined || payload.length === 0) return null;

  try {
    const json = decodeBase64Url(payload);
    const parsed: unknown = JSON.parse(json);
    return typeof parsed === "object" && parsed !== null
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    // Not base64, not JSON, or truncated — all the same answer to the caller.
    return null;
  }
}

/**
 * base64url, not base64: JWT segments use `-`/`_` and drop the padding, which
 * `atob` rejects outright. Decoded through `TextDecoder` rather than by reading
 * the binary string directly, because `atob` yields one char per *byte* and an
 * email with a non-ASCII character would come back mojibake.
 */
function decodeBase64Url(segment: string): string {
  const base64 = segment.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), "=");

  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));

  return new TextDecoder().decode(bytes);
}
