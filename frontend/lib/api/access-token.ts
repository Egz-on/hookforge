/**
 * The in-memory access token.
 *
 * A module holder rather than React state, because the fetcher is not a React
 * component and must not have to be handed a token by one — every call site
 * threading a token through props is a call site that can forget. `SessionProvider`
 * subscribes to this store; it does not own it.
 *
 * Memory is the entire security argument for this file. A token in
 * `localStorage` outlives the tab and any XSS can read it at leisure; this one
 * dies with the document, so its 15-minute TTL is the whole exposure window. The
 * price — it is gone after a reload — is what the boot silent-refresh pays.
 */

export interface AccessGrant {
  readonly token: string;
  /** Epoch milliseconds. Absolute, so a suspended laptop cannot make it look fresh. */
  readonly expiresAt: number;
}

let grant: AccessGrant | null = null;

const listeners = new Set<() => void>();

/**
 * Module scope is per *process* on the server and per *document* in the browser.
 * That difference is the whole hazard: a token written here during an SSR render
 * would be visible to the next visitor's render in the same Node process. The
 * store is browser-only by construction, and this is the guard that says so out
 * loud rather than leaving it to a comment nobody reads.
 *
 * Server components therefore always see `null` — an SSR pass renders the
 * loading state, and the client rehydrates through the refresh cookie.
 */
function assertBrowser(action: string): void {
  if (typeof window === "undefined") {
    throw new Error(
      `${action} was called on the server. The access token is per-document state and must never be held in a shared server module.`,
    );
  }
}

/**
 * Clearing is exempt from that guard. `clearSession()` is reachable from the
 * fetcher's terminal-401 path, which a Phase 3 server render can walk into, and
 * writing `null` into a store that is already empty is harmless — throwing there
 * would turn a handled auth failure into an unhandled server exception.
 */
function isClearingOnServer(next: AccessGrant | null): boolean {
  return next === null && typeof window === "undefined";
}

export function getAccessGrant(): AccessGrant | null {
  // Expiry is checked on read as well as on the timer below: a tab that slept
  // through its own deadline would otherwise hand out a token that expired an
  // hour ago and take a guaranteed 401 for it — a suspended machine does not run
  // timers on time, so the timer alone cannot be trusted to have fired.
  //
  // It *drops* the grant rather than filtering it out of the return value, and
  // that is what makes this safe to use as a `useSyncExternalStore` snapshot:
  // filtering left `grant` set, so the function was a clock reading, returning a
  // value that changed with no notification and no way for React to learn of it.
  // Dropping latches — once null, every later read agrees — so two calls within
  // one render can never disagree in a way that survives to the next.
  if (grant !== null && grant.expiresAt <= Date.now()) grant = null;

  return grant;
}

/** The token itself, or `null` when there is none or it has already lapsed. */
export function getAccessToken(): string | null {
  return getAccessGrant()?.token ?? null;
}

export function setAccessGrant(next: AccessGrant | null): void {
  if (isClearingOnServer(next)) return;
  assertBrowser("setAccessGrant");
  if (grant === next) return;

  grant = next;
  scheduleExpiry(next);
  for (const listener of listeners) listener();
}

let expiryTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * Announces the one change this store makes on its own.
 *
 * `useSyncExternalStore` learns about a new snapshot only through `subscribe`,
 * so a grant that lapses in the background is a change React is never told
 * about: `SessionProvider` goes on reporting `authenticated` with an
 * `expiresAt` in the past, and `useMe` stays enabled, while the fetcher beside
 * it already reads `null` and refreshes. The two disagree until something else
 * happens to re-render.
 *
 * The proactive refresh in `SessionProvider` normally lands a minute before this
 * fires, so in a healthy session the timer is cancelled and replaced rather than
 * reached. It is what happens when that refresh *fails* — or never ran, because
 * the tab was asleep — that this exists for.
 */
function scheduleExpiry(next: AccessGrant | null): void {
  if (expiryTimer !== null) {
    clearTimeout(expiryTimer);
    expiryTimer = null;
  }

  if (next === null) return;

  expiryTimer = setTimeout(
    () => {
      expiryTimer = null;
      // Re-read rather than assume: `getAccessGrant` is what applies the
      // deadline, and a grant replaced since this was scheduled has its own.
      if (getAccessGrant() === null) {
        for (const listener of listeners) listener();
      }
    },
    Math.max(next.expiresAt - Date.now(), 0),
  );
}

/**
 * `useSyncExternalStore`-shaped, so the provider can read this without an effect
 * — the token can change from outside React (the fetcher's reactive refresh), and
 * an effect-based mirror would render one paint behind it.
 */
export function subscribeToAccessGrant(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Test seam. Production code has no reason to drop subscribers wholesale. */
export function resetAccessGrantForTests(): void {
  grant = null;
  listeners.clear();
  // The expiry timer too: left running it would fire into the *next* test's
  // listeners, which is the kind of cross-test leak that shows up as one
  // unrelated spec failing only when the whole suite runs.
  if (expiryTimer !== null) {
    clearTimeout(expiryTimer);
    expiryTimer = null;
  }
}
