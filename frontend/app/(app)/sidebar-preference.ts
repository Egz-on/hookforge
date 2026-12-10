/**
 * The sidebar width, stored where the *server* can read it.
 *
 * Framework-free on purpose: `layout.tsx` reads it during a server render and
 * `shell-root.tsx` writes it from the browser, so nothing here may touch React,
 * and the DOM only inside the writer.
 *
 * It used to be `usePersistedPreference("hf.sidebar", …)`, and that hook is
 * structurally unable to get this right. `useSyncExternalStore` must hand React
 * `getServerSnapshot` for the hydration render, which is the fallback — so a user
 * whose stored width is `collapsed` hydrates *expanded* and is corrected in the
 * render after. React schedules that before paint, but `Sidebar` animates its
 * width over 200ms and swaps element types between the two states, so the wrong
 * value is on screen for a fifth of a second and the correction is a real DOM
 * replacement. `localStorage` cannot be read any earlier than that, by anyone.
 *
 * The alternative the phase notes assumed was a second inline boot script, the
 * way the theme does it. Three things are wrong with that here and none of them
 * apply to the theme:
 *
 *   - The strict CSP tier would need a second sha256 in `script-src` — one more
 *     thing that must stay in step with the source it hashes.
 *   - It could not feed React. The server snapshot would *still* be the fallback,
 *     so the script would have to stamp an attribute the stylesheet reads and the
 *     width would then live in two places, one of which React does not know
 *     about.
 *   - It would ship in the shared root layout, i.e. on the marketing pages, which
 *     have no sidebar.
 *
 * A cookie removes the problem instead of hashing around it: the server already
 * knows the width, renders it, and there is nothing left to correct. It costs a
 * few bytes on every request to this origin — which is the honest price, and the
 * reason `hf_ws` was deleted rather than kept when nothing read it.
 */

/** `hf_`-prefixed like the session cookies, so one glance at a jar groups them. */
export const SIDEBAR_COOKIE = "hf_sidebar";

export type SidebarWidth = "collapsed" | "expanded";

/**
 * Words rather than `"true"`/`"false"`. The value is visible in devtools and in a
 * bug report, and `hf_sidebar=collapsed` says what it means where
 * `hf_sidebar=true` needs the reader to guess which way round it is.
 */
export const DEFAULT_SIDEBAR_WIDTH: SidebarWidth = "expanded";

/**
 * A year, not the seven days the refresh cookie gets. This is a preference, and a
 * preference that expires alongside the session is one the user re-makes every
 * time they come back from a holiday. (Chrome caps cookie lifetime at 400 days
 * regardless; a year sits under that in every browser without special-casing.)
 */
export const SIDEBAR_COOKIE_MAX_AGE_SECONDS = 31_536_000;

/**
 * Anything that is not one of the two words is the default — an edited cookie, a
 * value written by an older build, or no cookie at all. There is nothing to
 * protect here: the worst a forged value buys is a nav of the other width.
 */
export function sidebarWidthFrom(value: string | null | undefined): SidebarWidth {
  return value === "collapsed" || value === "expanded" ? value : DEFAULT_SIDEBAR_WIDTH;
}

/**
 * The `Set-Cookie` line, as a pure function of the width and the page's scheme —
 * split from the write below so both attribute branches are assertable, which
 * `document.cookie` alone is not: jsdom reports back only `name=value`, so a test
 * that wrote through it could never tell `Secure` from its absence.
 *
 * Deliberately **not** `httpOnly`: the server only ever reads this cookie, and
 * the toggle that changes it runs in the page. It is a UI preference and not a
 * credential — there is nothing in it worth hiding from a script that is already
 * running in this origin.
 *
 * `Path=/` because the layout that reads it is mounted under every console route,
 * and a cookie scoped narrower would be invisible to exactly the request that
 * needs it. `SameSite=Lax` to match the session cookies: it is not a credential,
 * but there is no reason for it to ride a cross-site request either.
 *
 * `Secure` follows the page's own scheme rather than `NODE_ENV`, for the reason
 * `session-cookies.ts` gives at length: the e2e suite runs a production build
 * over plain HTTP on 127.0.0.1, and a `Secure` cookie there is dropped by the
 * browser without a word — here that would be a nav that silently forgets its
 * width, in the one suite that exists to prove it does not.
 */
export function sidebarCookieLine(width: SidebarWidth, protocol: string): string {
  const attributes = [
    "Path=/",
    `Max-Age=${SIDEBAR_COOKIE_MAX_AGE_SECONDS}`,
    "SameSite=Lax",
    ...(protocol === "https:" ? ["Secure"] : []),
  ];

  return `${SIDEBAR_COOKIE}=${width}; ${attributes.join("; ")}`;
}

/**
 * No `try`/`catch`, and no in-memory fallback of the kind `usePersistedPreference`
 * carries: assigning to `document.cookie` with cookies blocked does not throw, it
 * silently does nothing, and the caller holds the width in React state either way
 * — so a blocked jar costs the user the memory of the choice and never the
 * ability to make it.
 */
export function writeSidebarWidth(width: SidebarWidth): void {
  document.cookie = sidebarCookieLine(width, window.location.protocol);
}
