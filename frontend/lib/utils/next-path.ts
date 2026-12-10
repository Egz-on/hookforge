/**
 * Where a redirect is allowed to point.
 *
 * `?next=` is attacker-controlled by construction. The gate in `proxy.ts` writes
 * it, but anybody can hand a user a link carrying their own value, and a redirect
 * that echoes it back is a phishing hop hosted on our domain: the user checks the
 * origin before typing a password, sees ours, and lands on theirs.
 *
 * So a suspicious value is **rejected**, never repaired. Rewriting `//evil.com`
 * into something safe means guessing what the browser would have done with the
 * leftovers, and every open-redirect CVE of the last decade is a story about
 * losing that guess. The caller falls back to its own default instead.
 */

/** Where a signed-in user lands when no `next` survived validation. */
export const DEFAULT_APP_PATH = "/dashboard";

/** Where a signed-out user is sent. */
export const LOGIN_PATH = "/login";

/**
 * Longer than any route this app will have, short enough that a crafted value
 * cannot be used to push a `Location` header past a proxy's line limit.
 */
const MAX_LENGTH = 2048;

/**
 * A path, not a URL: one leading `/` that is not followed by another `/` or by a
 * `\`. Both exclusions are the same attack spelled differently — `//evil.com` is
 * protocol-relative, an entirely different origin wearing a path's clothes, and
 * every browser's URL parser folds `\` to `/`, so `/\evil.com` resolves to
 * exactly that. A scheme (`https://…`) fails the leading slash outright.
 */
const SAME_ORIGIN_PATH = /^\/(?![/\\])/;

export function safeNextPath(raw: string | null | undefined): string | null {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > MAX_LENGTH) return null;
  if (hasForbiddenCharacter(raw)) return null;
  if (!SAME_ORIGIN_PATH.test(raw)) return null;

  return raw;
}

/**
 * C0, DEL, the C1 range and the Unicode line separators. A newline in a redirect
 * target is response splitting; a tab or a NUL is how a prefix check gets walked
 * past, because browsers *strip* those characters before parsing a URL — `/\tevil`
 * and `/evil` are the same request to a browser and two different strings here.
 *
 * Scanned rather than matched against a character-class regex so the source
 * contains no invisible characters (and no `no-control-regex` suppression that
 * would have to be re-justified every time this file is read).
 */
function hasForbiddenCharacter(value: string): boolean {
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;
    if (code <= 0x1f) return true;
    if (code >= 0x7f && code <= 0x9f) return true;
    if (code === 0x2028 || code === 0x2029) return true;
  }

  return false;
}
