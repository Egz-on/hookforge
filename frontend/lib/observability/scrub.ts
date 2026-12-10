/**
 * The telemetry scrubber — what stands between "observability" and "an
 * exfiltration channel we run ourselves".
 *
 * Sentry sees whatever an event carries: request headers, breadcrumb URLs,
 * exception messages that interpolated a variable someone shouldn't have. This
 * console handles four things that must never leave the origin — bearer
 * tokens, API keys (`raw_key` is shown once and then must not exist anywhere),
 * invite tokens (a capability URL: whoever holds it can join the workspace),
 * and user emails (PII). `beforeSend`/`beforeBreadcrumb` route every outbound
 * event through here, and the unit tests treat this file as the contract.
 *
 * Two complementary strategies, because each covers the other's blind spot:
 *
 *   1. **Key-based**: any property whose *name* says secret (`authorization`,
 *      `token`, `raw_key`, …) is replaced wholesale — no pattern can miss a
 *      value it never inspects.
 *   2. **Pattern-based**: any *string* anywhere is searched for the shapes our
 *      secrets actually take (JWTs, `hf_key_…`, `whsec_…`, emails, `/invite/…`
 *      paths) — a secret interpolated into an exception message has no helpful
 *      key beside it.
 *
 * Deliberately dependency-free and structural (no `@sentry/*` types): the
 * scrubber is pure data-in data-out, which is what lets a unit test feed it a
 * hand-written event without dragging an SDK into jsdom. The SDK's own types
 * are structurally compatible where it is applied.
 */

/** Replaces a value whose key alone marks it as secret. */
const REDACTED = "[redacted]";

/**
 * Property names that are secrets *by definition*, lowercased for the
 * comparison. `password` and `secret` never appear in this app's telemetry
 * paths today — they are listed anyway, because this file's failure mode is
 * "a field was added and nobody came back here".
 */
const SENSITIVE_KEYS: ReadonlySet<string> = new Set([
  "authorization",
  "cookie",
  "set-cookie",
  "x-api-key",
  "token",
  "access_token",
  "accesstoken",
  "refresh_token",
  "raw_key",
  "rawkey",
  "secret",
  "password",
]);

/**
 * The shapes our secrets take on the wire. Order matters only for readability;
 * every pattern runs over every string.
 *
 * The JWT pattern matches the whole three-segment token rather than any `eyJ`
 * fragment, so a legitimate word that happens to start a base64 blob is left
 * alone. The invite path collapses the token *segment* and keeps the route —
 * "someone opened an invite link" is signal, the capability itself is not.
 */
const STRING_PATTERNS: ReadonlyArray<[RegExp, string]> = [
  [/\beyJ[\w-]+\.[\w-]+\.[\w-]+\b/g, REDACTED],
  // The REAL prefixes, verified against the backend's generators: API keys are
  // `hf_live_` (api_key_generator.py) and invite tokens `hf_inv_`
  // (invitation_token_generator.py) — both followed by token_urlsafe output,
  // fully covered by [\w-]. `hf_key_` stays as well: it is the mock's shape,
  // and dev/e2e telemetry should scrub its fixtures just as production scrubs
  // the live ones. Matching only the mock shape was this file's original sin —
  // a scrubber whose whole test suite exercised a prefix no backend ever mints.
  [/\bhf_(?:live|inv|key)_[\w-]+\b/g, REDACTED],
  [/\bwhsec_[\w-]+\b/g, REDACTED],
  [/(\/invite\/)[^/?#\s"']+/g, "$1[token]"],
  [/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, "[email]"],
];

/** How deep the walker follows nested objects before giving up on a branch. */
const MAX_DEPTH = 8;

export function scrubString(value: string): string {
  let scrubbed = value;
  for (const [pattern, replacement] of STRING_PATTERNS) {
    scrubbed = scrubbed.replace(pattern, replacement);
  }
  return scrubbed;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The generic walker: key-based redaction first, then pattern scrubbing on
 * every string that survives. Arrays and plain objects are copied, never
 * mutated — an SDK event is not ours to edit in place — and anything deeper
 * than `MAX_DEPTH` is dropped rather than trusted (a structure that deep in a
 * telemetry event is nobody's debugging aid).
 */
export function scrubValue(value: unknown, depth: number = 0): unknown {
  if (typeof value === "string") return scrubString(value);
  if (Array.isArray(value)) {
    if (depth >= MAX_DEPTH) return undefined;
    return value.map((entry) => scrubValue(entry, depth + 1));
  }
  if (isPlainObject(value)) {
    if (depth >= MAX_DEPTH) return undefined;
    const scrubbed: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      scrubbed[key] = SENSITIVE_KEYS.has(key.toLowerCase())
        ? REDACTED
        : scrubValue(entry, depth + 1);
    }
    return scrubbed;
  }
  return value;
}

/**
 * Generic over `T extends object` rather than over a structural event
 * interface: the SDK's `ErrorEvent`/`Breadcrumb` types carry no index
 * signature, so a hand-written shape with one would *reject* exactly the
 * values `beforeSend` receives. The internal view below names only the fields
 * this file treats specially; everything else rides through the walker.
 */
interface EventInternals {
  request?: { data?: unknown; [key: string]: unknown };
  user?: { id?: string | number; [key: string]: unknown };
}

export function scrubBreadcrumb<T extends object>(breadcrumb: T): T {
  return scrubValue(breadcrumb) as T;
}

/**
 * The `beforeSend` hook. Three targeted rules run before the generic walk:
 *
 * - `request.data` is dropped wholesale. A request body is *made of* the
 *   things this file exists to strip (payloads, credentials, form fields), and
 *   a scrubbed body is still a body — the only safe payload is none.
 * - `user` keeps `id` alone. The id is how two events about one account are
 *   correlated; the email is PII that adds nothing to a stack trace.
 * - Everything else — headers, URLs, breadcrumbs, exception messages, extra,
 *   tags — goes through the walker, which redacts by key and scrubs by shape.
 */
export function scrubEvent<T extends object>(event: T): T {
  const draft: EventInternals = { ...event };

  if (draft.request !== undefined) {
    draft.request = { ...draft.request };
    delete draft.request.data;
  }

  if (draft.user !== undefined) {
    draft.user = draft.user.id === undefined ? {} : { id: draft.user.id };
  }

  return scrubValue(draft) as T;
}
