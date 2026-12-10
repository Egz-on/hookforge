import { setAccessGrant, type AccessGrant } from "./access-token";
import { invalidateWorkspaceWork } from "./active-workspace";
import { normalizeError } from "./errors";
import type { SessionGrantDto } from "./schemas/auth";
import { sessionLogout, sessionRefresh } from "./session-client";

/**
 * The refresh mutex — the single most important correctness detail in this phase.
 *
 * Every `/auth/refresh` mints a new refresh token and invalidates the one it was
 * given. So two overlapping refreshes are not merely wasteful: the second
 * presents a token the first already rotated away, the backend reads that as a
 * replayed (i.e. stolen) token, and its theft response revokes *every* session
 * for the user. One tab loading three queries against a stale access token is
 * enough to trigger it.
 *
 * The fix is a single in-flight promise. The first 401 starts the refresh; every
 * other caller — the other two queries, the proactive timer, the boot
 * rehydration — awaits the same promise and then retries its own request once.
 */

let inFlight: Promise<string> | null = null;
let sessionVersion = 0;

/** Changes when a session ends, even if the same user signs in again. */
export function getSessionVersion(): number {
  return sessionVersion;
}

const clearedListeners = new Set<() => void>();

/**
 * The lock's name is shared by every document on this origin, which is the
 * entire point — see `withCrossDocumentLock`.
 */
const REFRESH_LOCK = "hf.session.refresh";

/**
 * The `code` `guardSameOrigin` fails with. Matched rather than assumed from the
 * status, because 403 from the *backend* (a revoked token) really is a dead
 * session and must keep clearing it.
 */
const CSRF_REJECTED = "csrf_rejected";

/**
 * One refresh, however many callers. Returns the fresh access token, so a waiter
 * can retry immediately without re-reading the store and racing the write.
 */
export function getFreshAccessToken(): Promise<string> {
  // `??=` and the `finally` together are the whole in-document mutex: the
  // assignment happens synchronously, so a second caller in the same tick sees
  // the promise rather than starting a second refresh, and the slot is released
  // the moment the exchange settles — success or failure — so the *next* 401 can
  // refresh again.
  inFlight ??= withCrossDocumentLock(refreshOnce).finally(() => {
    inFlight = null;
  });

  return inFlight;
}

/**
 * The other half of the mutex, and the one that is easy to miss: a module-scope
 * promise is per *document*, so it serialises the three queries in one tab and
 * does nothing at all about the second tab.
 *
 * That gap is not a small one. Two documents booting together — a restored
 * window, a duplicated tab, two bookmarks — both find no access token in memory
 * and both refresh; both send the *same* `hf_rt`, because neither response's
 * `Set-Cookie` has landed yet. The backend reads the second one as a replayed
 * refresh token, which is its definition of theft: it revokes every session for
 * that user, on every device, and both tabs are signed out of a session that was
 * perfectly valid. (`revoke_all_for_user` in `auth_use_cases.refresh`.)
 *
 * `navigator.locks` is the browser's own cross-document mutex, keyed by name and
 * scoped to the origin. The waiting document does not skip its refresh — it
 * still needs an access token of its own — it simply runs *after* the first one,
 * by which time the cookie jar holds the rotated token and its exchange is a
 * legitimate second rotation rather than a replay.
 *
 * Absent in a non-secure context and in jsdom, where the fallback is the
 * per-document promise alone. That is the pre-existing behaviour, and it is
 * acceptable for the same reason the whole cookie design assumes HTTPS: on
 * `http://` to anything but localhost the refresh token is already exposed.
 */
async function withCrossDocumentLock(run: () => Promise<string>): Promise<string> {
  const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
  if (locks === undefined) return run();

  // Awaited rather than returned: `LockGrantedCallback<T>` is typed as returning
  // `T` rather than `T | PromiseLike<T>`, so TypeScript infers `T` as
  // `Promise<string>` and calls the result `Promise<Promise<string>>`. The
  // runtime flattens it; `await` is what makes the type agree.
  return await locks.request(REFRESH_LOCK, run);
}

async function refreshOnce(): Promise<string> {
  try {
    const grant = await sessionRefresh();
    return applySessionGrant(grant).token;
  } catch (cause) {
    const error = normalizeError(cause);

    // A rejected refresh means the cookie is expired, rotated away or revoked —
    // the session is genuinely over, so drop the token and tell the app.
    //
    // A *network* failure is deliberately not that: signing a user out because
    // their wifi dropped for two seconds would throw away a session that is
    // still perfectly valid, and the next call refreshes again anyway.
    //
    // Nor is `csrf_rejected`, which is the one 403 this app writes itself.
    // `guardSameOrigin` returns it *before* the route touches a cookie, so the
    // session it names is untouched and still valid — the request simply did not
    // look same-origin, which in practice means a proxy deployment without
    // `APP_ORIGIN` set. Treating it as a dead session would drop the token while
    // both cookies survive, and the gate would then bounce `/login` straight
    // back to `/dashboard` forever. It surfaces as `unavailable` instead, which
    // is retryable and true.
    if (error.kind === "auth" || (error.kind === "forbidden" && error.code !== CSRF_REJECTED)) {
      clearSession();
    }

    throw error;
  }
}

/**
 * The one place an access token enters memory. `expires_in` is relative and the
 * store is absolute, so the conversion happens here rather than at three call
 * sites that could each pick a different clock.
 */
export function applySessionGrant(grant: SessionGrantDto): AccessGrant {
  const next: AccessGrant = {
    token: grant.accessToken,
    expiresAt: Date.now() + grant.expiresIn * 1000,
  };

  setAccessGrant(next);
  return next;
}

/**
 * Ends the session: drops the in-memory token, clears the cookies, announces it.
 *
 * The cookies are not an afterthought, they are the half that used to be missed.
 * `hf_sess` is the only thing `proxy.ts`'s gate can read, so dropping the token
 * while the hint survives leaves the app redirecting to `/login` and the gate
 * redirecting straight back to `/dashboard` — an unbreakable loop that strands
 * the user in a console rendered for nobody, and rotates a refresh token on
 * every pass. Both cookies are `httpOnly`, so the BFF is the only thing that can
 * delete them.
 *
 * This used to document the opposite ("a logout round-trip there would be a
 * request whose only possible answer is another 401") and leave the job to the
 * subscriber, which never did it. The premise was wrong besides:
 * `POST /api/session/logout` answers 204 and clears the cookies on every path it
 * reaches, including one where the upstream revoke fails.
 *
 * Best-effort and unawaited — the local state must drop now, whatever the
 * network does. `revokeAtBff: false` is for the one caller that has already made
 * that call itself and awaited it: `SessionProvider.signOut`.
 */
export function clearSession({ revokeAtBff = true }: { revokeAtBff?: boolean } = {}): void {
  sessionVersion += 1;
  invalidateWorkspaceWork();
  setAccessGrant(null);

  if (revokeAtBff) revokeQuietly();

  // Copied before iterating: a listener that unsubscribes itself while being
  // notified would otherwise mutate the set mid-iteration.
  for (const listener of [...clearedListeners]) listener();
}

/**
 * The revoke, wrapped so it cannot break the teardown around it.
 *
 * `clearSession` is called from inside `catch` blocks on the session's failure
 * paths, and it must finish: the listeners below it are what tell the app the
 * session is gone. So this swallows a rejected promise *and* a synchronous
 * throw, and tolerates a `sessionLogout` that returns no promise at all — an
 * exception escaping here would be re-thrown from the middle of a failure
 * handler, replacing a handled sign-out with an unhandled error and leaving the
 * subscribers un-notified.
 */
function revokeQuietly(): void {
  try {
    void Promise.resolve(sessionLogout()).catch(() => undefined);
  } catch {
    // Nothing to do and nobody to tell: the cookies outlive the attempt, and the
    // local session is being dropped either way.
  }
}

export function subscribeToSessionCleared(listener: () => void): () => void {
  clearedListeners.add(listener);
  return () => clearedListeners.delete(listener);
}

/** Test seam: a leaked in-flight promise would make the next test observe the previous one's refresh. */
export function resetRefreshStateForTests(): void {
  sessionVersion += 1;
  inFlight = null;
  clearedListeners.clear();
}
