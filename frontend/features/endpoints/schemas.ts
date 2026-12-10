import { z } from "zod";

import {
  MAX_EVENT_TYPES,
  MAX_EVENT_TYPE_LENGTH,
  MAX_IDEMPOTENCY_KEY_LENGTH,
  MAX_SECRET_LENGTH,
  MAX_URL_LENGTH,
  MIN_SECRET_LENGTH,
} from "@/lib/contract-limits";

/**
 * What the endpoint forms accept, and the sentences they say when they don't.
 *
 * The split from `lib/api/schemas/endpoints.ts` is by audience, not by
 * convenience: those schemas mirror the *wire*, so a contract drift fails at the
 * adapter and their messages are never read by a human. These mirror the *form*
 * — every message here is copy, shown under an input, in the app's voice.
 *
 * Client-side validation is a latency optimisation, never the authority. The
 * backend re-checks all of it, and when it disagrees its 422 still lands on the
 * right field through `lib/api/errors.ts`. The bounds are imported rather than
 * retyped so the copy below cannot drift from the rule it describes.
 */

export { MAX_EVENT_TYPES, MAX_URL_LENGTH, MIN_SECRET_LENGTH, MAX_SECRET_LENGTH };

/**
 * The backend's `EventType` value object, mirrored: **exactly two** non-empty
 * segments separated by a single dot.
 *
 * That is literally what `Endpoint.EventType.__post_init__` checks — `"." in
 * value and len(value.split(".")) == 2` — and mirroring it exactly is the point.
 * The phase plan writes the rule as `^[a-z0-9_]+(\.[a-z0-9_]+)+$`, which differs
 * from the shipped domain in both directions: it accepts
 * `invoice.payment.failed` (three segments, which the value object rejects) and
 * refuses `Order.Created` (which it accepts). A client that is *looser* than the
 * server turns a fast answer into a round-trip and a 422; a client that is
 * *stricter* refuses subscriptions that would have worked. Neither is a
 * validation this app is entitled to invent.
 *
 * The whitespace guard is the one addition, and it is not a rule so much as a
 * paste artefact filter: `order .created` satisfies the segment count and cannot
 * be what anybody meant.
 *
 * It is **not** in the wire schema, and that asymmetry is deliberate:
 * `openapi.json` declares only `maxLength: 255` on these strings, so enforcing
 * the shape at the adapter would make a contract error out of a form rule.
 */
export const EVENT_TYPE_PATTERN = /^[^\s.]+\.[^\s.]+$/;

export const EVENT_TYPE_HINT =
  "Use resource.action — one dot, two parts. Lowercase by convention: order.created, invoice.paid.";

export function isEventType(value: string): boolean {
  return value.length <= MAX_EVENT_TYPE_LENGTH && EVENT_TYPE_PATTERN.test(value);
}

/**
 * The private ranges the backend refuses, quoted for the hint the form shows.
 *
 * The browser never *checks* a URL against these — resolving a user-supplied
 * host from the client would be its own SSRF vector, and the answer would be
 * wrong anyway because the server resolves from somewhere else. This is copy,
 * and the 422 is the enforcement.
 */
export const SSRF_BLOCKED = [
  "localhost and 127.0.0.0/8",
  "private ranges (10/8, 172.16/12, 192.168/16)",
  "link-local and cloud metadata (169.254.169.254)",
] as const;

/** The literal hosts a developer actually types by mistake. Not a rule — a warning. */
const PRIVATE_HOSTS = new Set(["localhost", "127.0.0.1", "0.0.0.0", "::1", "169.254.169.254"]);

const PRIVATE_RANGES = [
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^169\.254\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
];

/**
 * "The server will probably refuse this" — a **warning**, never a rule.
 *
 * `Field.warning` exists for exactly this shape: described and announced, but the
 * value is still submittable and the control is not marked `aria-invalid`. That
 * distinction is the whole design. This app cannot know whether a URL resolves
 * to a private address — resolving a user-supplied host from the browser would
 * be the SSRF vector the backend's rules exist to close, and the answer would be
 * wrong anyway, because the server resolves from a different network. A hostname
 * that is *literally* `localhost` is the one case where saying so costs nothing
 * and saves a round-trip.
 *
 * So: pure string inspection, no fetch, no DNS, and the server keeps the last
 * word — a 422 still lands on this field through `lib/api/errors.ts`.
 */
export function looksPrivate(url: string): boolean {
  if (!URL.canParse(url)) return false;

  const host = new URL(url).hostname.replace(/^\[|\]$/g, "");

  if (PRIVATE_HOSTS.has(host) || host.endsWith(".localhost")) return true;

  return PRIVATE_RANGES.some((range) => range.test(host));
}

export interface EndpointFormValues {
  url: string;
  eventTypes: string[];
  /** Create only. Blank means "let the server generate one". */
  secret: string;
}

/**
 * `z.url()` and not a hand-rolled regex, plus an explicit scheme check.
 *
 * The scheme is the part worth being strict about on the client: `ftp://` or a
 * bare `example.com` is a mistake the user can fix instantly, where waiting for
 * the round-trip to say so is a second of confusion. Everything else about a
 * URL — where it resolves, whether that address is private — is a question only
 * the server can answer, and this schema deliberately does not try.
 */
const urlField = z
  .string()
  .min(1, "Enter the URL Hookforge should POST to.")
  .max(MAX_URL_LENGTH, `Use at most ${MAX_URL_LENGTH} characters.`)
  .refine((value) => /^https?:\/\//i.test(value), "Start with http:// or https://")
  .refine((value) => URL.canParse(value), "That is not a URL Hookforge can parse.");

const eventTypesField = z
  .array(z.string())
  .min(1, "Subscribe to at least one event type.")
  .max(MAX_EVENT_TYPES, `An endpoint can subscribe to at most ${MAX_EVENT_TYPES} event types.`)
  .refine((values) => values.every(isEventType), EVENT_TYPE_HINT);

/**
 * The secret is optional *and* bounded, which `z.union` is the wrong tool for:
 * the empty string has to pass, and `""` fails `min(16)`. A `superRefine` over
 * the raw string keeps one field with one message rather than a union whose
 * error reads as two failed alternatives.
 */
const secretField = z.string().superRefine((value, context) => {
  if (value.length === 0) return;

  if (value.length < MIN_SECRET_LENGTH) {
    context.addIssue({
      code: "custom",
      message: `Use at least ${MIN_SECRET_LENGTH} characters, or leave it blank to generate one.`,
    });
  }
  if (value.length > MAX_SECRET_LENGTH) {
    context.addIssue({
      code: "custom",
      message: `Use at most ${MAX_SECRET_LENGTH} characters.`,
    });
  }
});

export const endpointCreateFormSchema: z.ZodType<EndpointFormValues> = z.object({
  url: urlField,
  eventTypes: eventTypesField,
  secret: secretField,
});

/** The edit form, which has no secret field at all — the contract offers no rotation. */
export const endpointEditFormSchema = z.object({
  url: urlField,
  eventTypes: eventTypesField,
});

export interface SendTestEventValues {
  eventType: string;
  payload: string;
  idempotencyKey: string;
}

/**
 * The payload is validated as *text* that happens to parse, not as a parsed
 * object, so the message can name the real problem ("that is not valid JSON")
 * rather than whatever a downstream reader would have said about `undefined`.
 * `JSON.parse` in a `try`, never `eval`.
 */
export const sendTestEventSchema = z.object({
  eventType: z
    .string()
    .min(1, "Name the event you are sending.")
    .refine(isEventType, EVENT_TYPE_HINT),
  payload: z
    .string()
    .min(1, "Give the event a JSON body — `{}` is a valid one.")
    .refine(isJsonObject, "That is not valid JSON, or it is not a JSON object."),
  idempotencyKey: z
    .string()
    .max(MAX_IDEMPOTENCY_KEY_LENGTH, `Use at most ${MAX_IDEMPOTENCY_KEY_LENGTH} characters.`)
    .refine((value) => !/\s/.test(value), "An idempotency key cannot contain spaces."),
});

/**
 * The contract's `payload` is a JSON **object**, so an array or a bare number is
 * a 422 even though both are valid JSON. Checking it here is what turns that
 * into an inline message instead of a round-trip.
 */
export function isJsonObject(text: string): boolean {
  return parseJsonObject(text) !== null;
}

/** The parse itself, returning `null` rather than throwing so a caller can branch. */
export function parseJsonObject(text: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}
