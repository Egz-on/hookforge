"use client";

import { useQueryClient } from "@tanstack/react-query";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";

import { getAccessGrant, subscribeToAccessGrant } from "@/lib/api/access-token";
import {
  applySessionGrant,
  clearSession,
  getFreshAccessToken,
  subscribeToSessionCleared,
} from "@/lib/api/auth-refresh";
import { MIN_REFRESH_DELAY_MS, REFRESH_SKEW_MS, REFRESH_SKEW_RATIO } from "@/lib/api/client-config";
import { normalizeError } from "@/lib/api/errors";
import type { SessionGrantDto } from "@/lib/api/schemas/auth";
import { sessionLogout } from "@/lib/api/session-client";
import {
  decodeAccessToken,
  type Session,
  type SessionStatus,
  type WorkspaceSummary,
} from "@/lib/domain/session";

import { useMe } from "../hooks/use-me";

/**
 * The session, as React sees it.
 *
 * The token itself is *not* held here. It lives in `lib/api/access-token`,
 * because the fetcher needs it outside of React and a token threaded through
 * props is a token some call site forgets to thread. This provider subscribes to
 * that store and adds the three things the store cannot know: when the app has
 * finished trying to rehydrate (`status`), who the user is, and when to refresh
 * next.
 *
 * "Who the user is" is a query, not a prop. The access JWT carries `sub`, `jti`,
 * `type`, `iat`, `exp` and nothing else, so the email and the workspaces come
 * from `GET /me` — which is why this provider owns that query rather than
 * receiving an identity from the server layout. It used to receive one, decoded
 * from a cookie the BFF wrote out of the address the user had typed; that cookie
 * is now a contentless marker and the guess is gone.
 *
 * Everything that changes the token — the boot rehydration, the proactive timer,
 * the fetcher's reactive 401 — goes through the same single-flight mutex in
 * `lib/api/auth-refresh`, so no two of them can rotate the refresh cookie at
 * once. This file schedules; it does not implement refreshing.
 */

export interface SessionContextValue {
  status: SessionStatus;
  session: Session | null;
  /**
   * Every workspace the signed-in user belongs to, straight from `/me`. It lives
   * on the session rather than on `WorkspaceContext` because membership is a fact
   * *about the identity* and arrives in the same response; the workspace context
   * owns the orthogonal question of which one is selected.
   */
  workspaces: readonly WorkspaceSummary[];
  /** True while `/me` is in flight — the session exists, its labels do not yet. */
  isIdentityLoading: boolean;
  /** Explicit logout owns navigation even if workspace cleanup remounts the shell. */
  isSigningOut: boolean;
  /** Login and register call this with the grant the BFF returned. */
  beginSession(grant: SessionGrantDto): void;
  /**
   * BFF logout, then drop the token and every cached query it authorised.
   * **Rejects** when the request never reached the BFF — nothing was cleared in
   * that case, so the caller must not report a sign-out.
   */
  signOut(): Promise<void>;
  /** Re-run the boot refresh. Only meaningful while `status === "unavailable"`. */
  retry(): void;
}

const SessionContext = createContext<SessionContextValue | null>(null);

/**
 * The server snapshot, and it must not read the browser store.
 *
 * `getAccessGrant()` is per-*document* state; on the server the same module scope
 * is shared by every concurrent render, so reading it during SSR is how one
 * visitor's token would end up in another visitor's HTML. React also demands that
 * this value be stable across the hydration render — returning `null` makes the
 * server and the first client render agree on "loading", and the real token
 * arrives one commit later when the boot refresh lands.
 */
const NO_SERVER_GRANT = () => null;

export function SessionProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();

  // Subscribed rather than mirrored into state: the fetcher can replace the token
  // mid-flight (a reactive 401 → refresh → retry), and a `useEffect` mirror would
  // render the old one for a paint. `getAccessGrant` returns the same object
  // reference until it actually changes, which is what keeps this from looping.
  const grant = useSyncExternalStore(subscribeToAccessGrant, getAccessGrant, NO_SERVER_GRANT);

  /**
   * Identity, gated on there being a token to ask with.
   *
   * `grant !== null` and not `status === "authenticated"`, which is computed
   * below out of this query's own inputs and would be a cycle. It is also the
   * condition that matters: `apiRequest` refreshes when memory holds no token, so
   * an ungated query would fire a refresh from `/login` on every cold visit to
   * the sign-in form.
   */
  const { email, workspaces, isLoading: isIdentityLoading } = useMe({ enabled: grant !== null });

  /**
   * Whether the app has finished finding out who is here.
   *
   * Seeded from the token store rather than from `false`, because a live token
   * already in memory means this document authenticated *before* this provider
   * mounted — the client navigation from `(auth)` into `(app)` moments after
   * login remounts the whole tree. There is nothing to rehydrate and nothing to
   * wait for, and starting at `false` would flash the loading shell at a user who
   * is demonstrably signed in.
   *
   * Safe on the server: nothing can write that store in a Node process (the
   * setter throws by design), so an SSR render always reads `null` and agrees
   * with the browser's first, pre-hydration render.
   */
  const [booted, setBooted] = useState(() => getAccessGrant() !== null);

  /** Set when a refresh failed for a reason that is not "there is nobody here". */
  const [unreachable, setUnreachable] = useState(false);
  const [isSigningOut, setIsSigningOut] = useState(false);

  const session = useMemo<Session | null>(() => {
    if (grant === null) return null;

    const claims = decodeAccessToken(grant.token);
    // A token this app cannot read is the same situation as no token: it can name
    // no user, so the shell must not render as though it can.
    if (claims === null) return null;

    return {
      userId: claims.userId,
      email,
      // The oldest membership, which is what `/me` sorts first. The *selected*
      // workspace is `WorkspaceProvider`'s, and this is only where it starts.
      workspaceId: workspaces[0]?.id ?? null,
      // The store's absolute deadline, not `expiresIn` arithmetic: re-deriving a
      // relative TTL on every render would restart the clock every time anything
      // above this re-rendered.
      expiresAt: new Date(grant.expiresAt),
    };
  }, [grant, email, workspaces]);

  /**
   * The boot rehydration: exactly one refresh per document.
   *
   * The access token died with the previous document, but the refresh cookie
   * outlived it — that exchange is the whole of "the session persists across
   * reloads". The ref guard is not defensive coding: React 19 StrictMode mounts,
   * unmounts and re-mounts every effect in development, and two refreshes here
   * would present the same refresh token twice, which the backend is entitled to
   * read as a stolen token and answer by revoking every session the user has.
   * Refs survive that remount; the effect body must therefore be the thing that
   * refuses to run twice.
   */
  const booting = useRef(false);

  /**
   * The rehydration itself, split out of the effect so the shell can ask for it
   * again: a boot that failed because the API was restarting has to be
   * retryable without a full reload, and the `booting` ref below would
   * otherwise refuse every later attempt forever.
   *
   * It writes no state synchronously — every `setState` here is inside a promise
   * callback. That is not incidental: `react-hooks/set-state-in-effect` is an
   * error in this repo, and it is right to be, because a synchronous write from
   * an effect body is a second render before the first has painted.
   */
  const rehydrate = useCallback(() => {
    void getFreshAccessToken()
      .catch((cause: unknown) => {
        const error = normalizeError(cause);

        // A *rejected* refresh is not an error path, it is the anonymous path:
        // no cookie, an expired one, or one already rotated away, and
        // `getFreshAccessToken` has cleared the session by the time this runs.
        //
        // Anything else — the API down, a timeout, a 502 from the BFF — is the
        // opposite situation. The refresh token is untouched and probably still
        // valid, so reporting "signed out" would be a lie *and* a trap: the hint
        // cookie the gate reads is still there, so `/login` would bounce
        // straight back here. `unavailable` is what lets the shell say so and
        // offer this function again.
        //
        // `csrf_rejected` belongs on that second branch even though it is a 403:
        // `guardSameOrigin` writes it before the route touches a cookie, so the
        // session survives it and the bounce described above is exactly what
        // reporting it as anonymous would cause. Kept in step with the matching
        // rule in `refreshOnce`.
        if (
          error.kind !== "auth" &&
          (error.kind !== "forbidden" || error.code === "csrf_rejected")
        ) {
          setUnreachable(true);
        }
      })
      .finally(() => setBooted(true));
  }, []);

  useEffect(() => {
    if (booting.current) return;
    booting.current = true;

    // Nothing to rehydrate: `booted` was seeded from this same store above, so
    // rotating here would spend a round-trip to arrive back where we already are.
    if (getAccessGrant() !== null) return;

    rehydrate();
  }, [rehydrate]);

  /**
   * The retry the shell offers while `status` is `unavailable`.
   *
   * Both resets happen here rather than inside `rehydrate`, and the second one
   * is the load-bearing one: with `booted` left true and `unreachable` freshly
   * cleared, the status would read `anonymous` for the whole length of the
   * retry — so the shell would redirect to `/login`, where the gate bounces it
   * straight back. That is the exact loop `unavailable` exists to prevent,
   * reintroduced inside its own remedy. `loading` is the honest reading anyway:
   * we are, once again, finding out who is here.
   */
  const retry = useCallback(() => {
    setUnreachable(false);
    setBooted(false);
    rehydrate();
  }, [rehydrate]);

  /**
   * The proactive refresh.
   *
   * Keyed on the grant, so every new token reschedules and the cleanup cancels
   * the previous timer — that is what stops a long session from accumulating one
   * pending timer per refresh, all firing at once. Unmount runs the same cleanup.
   *
   * The clamp matters more than it looks: a backend that hands back a small (or
   * negative) `expires_in` would otherwise schedule `setTimeout(…, 0)`, and each
   * refresh would immediately schedule the next — a refresh storm out of one
   * misconfigured TTL.
   *
   * The clamp alone was not enough, though, because a fixed 60s of headroom is
   * not headroom at all once the token lives for less than that: every delay
   * pinned to the 5s floor and each refresh rescheduled against it, so a short
   * `access_token_ttl` bought a rotation every five seconds, in every open tab,
   * forever — the same storm the floor was meant to prevent, one order of
   * magnitude slower. So the headroom is a *proportion* of what is left, capped
   * at the configured skew: 900s still refreshes a minute early, and 60s refreshes
   * twelve seconds early instead of continuously.
   */
  useEffect(() => {
    if (grant === null) return;

    const lifetime = grant.expiresAt - Date.now();
    const headroom = Math.min(REFRESH_SKEW_MS, lifetime * REFRESH_SKEW_RATIO);
    const delay = Math.max(lifetime - headroom, MIN_REFRESH_DELAY_MS);

    const timer = setTimeout(() => {
      // Unhandled here on purpose: a failed refresh already cleared the session
      // through the mutex, and this timer has no user to apologise to.
      void getFreshAccessToken().catch(() => undefined);
    }, delay);

    return () => clearTimeout(timer);
  }, [grant]);

  /**
   * The session can end somewhere this component cannot see: a second 401 after a
   * retry, or a refresh the mutex rejected. Both call `clearSession`, which drops
   * the token — but the cached `/me` answer is TanStack's, and a user menu still
   * showing an email after the session died is how someone concludes they are
   * signed in when they are not.
   *
   * `removeQueries` rather than `invalidateQueries`: invalidation marks the data
   * stale and keeps serving it until a refetch lands, and there is no token left
   * to refetch with. Every identity and workspace query is deleted, including in-flight requests.
   */
  useEffect(
    () =>
      subscribeToSessionCleared(() => {
        queryClient.clear();
        // A session that ended during boot has finished booting, whatever the
        // in-flight refresh goes on to do.
        setBooted(true);
        // The session was *refused*, not unreachable — that answer supersedes an
        // earlier transient failure, and leaving the flag set would offer a
        // retry for a session that is definitively over.
        setUnreachable(false);
      }),
    [queryClient],
  );

  const beginSession = useCallback((grantDto: SessionGrantDto) => {
    setIsSigningOut(false);
    applySessionGrant(grantDto);
    // No identity to adopt: the grant carries none, and the token names nobody.
    // The `/me` query un-gates itself the moment the store has a token, so the
    // email arrives one round-trip after the redirect rather than with it.
    setBooted(true);
  }, []);

  /**
   * Signing out, and why the failure is not swallowed.
   *
   * Both cookies are `httpOnly`, so **no client code can delete them** — the BFF
   * route is the only thing that can, and it clears them on every path it
   * reaches, including one where the backend revoke fails. So a rejected
   * `sessionLogout()` means the request never arrived, and nothing was cleared
   * anywhere: the refresh token is still live for its full seven days and the
   * next page load will silently restore the session.
   *
   * Dropping the in-memory state anyway and navigating to `/login` would report
   * a sign-out that did not happen — on a shared machine, to the person who
   * asked for one. So the throw propagates, the local state is left intact (the
   * user is still genuinely signed in), and `useLogout` says so.
   */
  const signOut = useCallback(async () => {
    setIsSigningOut(true);
    try {
      await sessionLogout();
    } catch (cause) {
      setIsSigningOut(false);
      throw cause;
    }

    // `revokeAtBff: false`: the await above *is* that call, and it has already
    // cleared both cookies. Letting `clearSession` fire its own would send a
    // second, redundant logout on every deliberate sign-out.
    clearSession({ revokeAtBff: false });
    // After the token is gone, never before: `clear()` cancels in-flight
    // queries, and one that survived would refetch with the credential we are
    // in the middle of revoking and repopulate the cache we just emptied. This
    // is also what takes the departing user's email with it — identity is a
    // cached query now, so emptying the cache is emptying the user menu.
    queryClient.clear();
  }, [queryClient]);

  const value = useMemo<SessionContextValue>(
    () => ({
      // Derived from `session`, not from the raw grant: an unreadable token is
      // not an authenticated session, and `booted` is what separates "we have not
      // tried yet" from "we tried and there is nobody here". `unreachable` is
      // checked before `booted` for the same reason it exists — a refresh we
      // could not complete must never be reported as an absent session.
      status:
        session !== null
          ? "authenticated"
          : unreachable
            ? "unavailable"
            : booted
              ? "anonymous"
              : "loading",
      session,
      workspaces,
      isIdentityLoading,
      isSigningOut,
      beginSession,
      signOut,
      retry,
    }),
    [
      session,
      workspaces,
      isIdentityLoading,
      isSigningOut,
      booted,
      unreachable,
      beginSession,
      signOut,
      retry,
    ],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error("useSession must be used inside <SessionProvider>.");
  return value;
}
