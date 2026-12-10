/**
 * The two error types and the translation between them.
 *
 * `ApiError` is what the transport shell throws: a status, the backend's
 * machine-readable `code`, and whatever body came with it. `AppError` is what
 * the rest of the app catches: a `kind` a component can branch on, and — for a
 * failed form — a map of field names to messages.
 *
 * The split matters because the two answer different questions. "What did the
 * wire say" is a transport fact; "is this the user's fault, ours, or the
 * network's" is a product decision, and it is made exactly once, here. Nothing
 * above this file may look at a status code.
 */

/** `status` when no HTTP exchange happened at all — the request never got a response. */
export const NO_RESPONSE = 0;

/**
 * The transport-level error. `code` is the backend's discriminator from the
 * uniform `{detail, code}` envelope, synthesised for the cases where no envelope
 * exists (transport failure, a proxy's HTML error page).
 */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly detail: string;
  /**
   * The parsed error body, when there was one. `normalizeError` needs it: the
   * contract declares 422 as `HTTPValidationError` (a `detail` *array* of
   * `loc`/`msg` pairs), which the flat `{detail, code}` envelope cannot carry.
   */
  readonly body: unknown;
  /** Seconds from the `Retry-After` header, already resolved from either legal format. */
  readonly retryAfterSeconds: number | null;

  constructor(
    status: number,
    code: string,
    detail: string,
    options?: { cause?: unknown; body?: unknown; retryAfterSeconds?: number | null },
  ) {
    super(`${status} ${code}: ${detail}`, { cause: options?.cause });
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.detail = detail;
    this.body = options?.body;
    this.retryAfterSeconds = options?.retryAfterSeconds ?? null;
  }
}

/**
 * The one axis the UI branches on.
 *
 * `conflict` and `unknown` are not in the phase plan's list, and both are here
 * because the backend produces them: registering an existing email is a
 * `409 UserAlreadyExistsError` (a real, user-fixable outcome that is neither a
 * validation error nor a server fault), and a caller who belongs to several
 * workspaces without naming one gets a `400`. Folding either into `server` would
 * tell a user to try again later about something retrying cannot fix.
 */
export type AppErrorKind =
  | "validation"
  | "auth"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "rate_limit"
  | "network"
  | "contract"
  | "server"
  | "unknown";

export interface AppErrorOptions {
  status?: number;
  code?: string;
  /**
   * Field name → message, the name camel-cased to match what the forms and the
   * Zod schemas call it (see `fieldFromLoc`). Only ever non-empty for
   * `kind: "validation"` — and for the domain errors in `FIELD_BY_CODE`, which
   * carry a field without carrying a 422.
   */
  fields?: Record<string, string>;
  retryAfterMs?: number | null;
  cause?: unknown;
}

/**
 * A class rather than a bag of interfaces, because this is thrown: `Error`
 * subclassing is what gives it a stack, what makes it survive a `Promise`
 * rejection intact, and what lets `instanceof` work in a `catch` that could
 * receive literally anything. `kind` is still a discriminant — `if (error.kind
 * === "validation")` narrows the same way a union would.
 */
export class AppError extends Error {
  readonly kind: AppErrorKind;
  readonly status: number;
  readonly code: string;
  /** The human-readable sentence. Safe to show; never contains a token (see `scrub`). */
  readonly detail: string;
  readonly fields: Readonly<Record<string, string>>;
  readonly retryAfterMs: number | null;

  constructor(kind: AppErrorKind, detail: string, options: AppErrorOptions = {}) {
    super(`${kind}: ${detail}`, { cause: options.cause });
    this.name = "AppError";
    this.kind = kind;
    this.status = options.status ?? NO_RESPONSE;
    this.code = options.code ?? kind;
    this.detail = detail;
    this.fields = Object.freeze({ ...options.fields });
    this.retryAfterMs = options.retryAfterMs ?? null;
  }

  /** True when the form should render `fields` rather than a banner. */
  get hasFieldErrors(): boolean {
    return Object.keys(this.fields).length > 0;
  }
}

export function isAppError(value: unknown): value is AppError {
  return value instanceof AppError;
}

/**
 * The field errors a form renders, from anything that was thrown.
 *
 * `normalizeError` is total and has already done the work — it recovers a
 * `loc`-based 422, the joined-string variant the app's own validation handler
 * emits, and the domain codes whose field is implied by the exception class — so
 * this is only the read, plus a copy so a caller can hold it in state without
 * aliasing a frozen object.
 *
 * It lives here rather than in a feature because every mutation in the app needs
 * it and no feature owns it, and because the alternative — each hook reaching
 * for `normalizeError(cause).fields` — is one hook away from surfacing
 * `AppError.detail` as a field message instead.
 */
export function fieldErrorsOf(cause: unknown): Record<string, string> {
  return { ...normalizeError(cause).fields };
}

/**
 * Status → kind. Everything unmapped below 500 is `unknown` rather than
 * `server`: a 4xx is by definition something about *this* request, and telling
 * the user the service is broken would be a lie they cannot act on.
 */
const KIND_BY_STATUS: Record<number, AppErrorKind> = {
  400: "unknown",
  401: "auth",
  403: "forbidden",
  404: "not_found",
  409: "conflict",
  410: "not_found",
  422: "validation",
  429: "rate_limit",
};

/**
 * The backend raises typed domain errors whose HTTP body carries no `loc` at all
 * — `{"detail": "Password must be at least 8 characters", "code":
 * "WeakPasswordError"}`. The field is implied by the exception class, so this is
 * the only place that can recover it, and without it a password rule would land
 * in a form-level banner while the field it is about stays unmarked.
 */
const FIELD_BY_CODE: Record<string, string> = {
  InvalidEmailError: "email",
  WeakPasswordError: "password",
  UserAlreadyExistsError: "email",
  // The alert domain validates channel/destination itself (the wire schema
  // deliberately does not), so its 422s arrive as these codes, field implied.
  InvalidAlertChannelError: "channel",
  InvalidAlertDestinationError: "destination",
};

/**
 * Transport codes minted by the fetcher when no response exists. `no_origin` is
 * deliberately absent: it is a configuration fault whose own message says how to
 * fix it, and calling it a network error would put it behind a retry that can
 * never succeed.
 */
const NETWORK_CODES = new Set(["timeout", "network_error", "request_aborted"]);

/**
 * The only 5xx codes whose `detail` is allowed through to the screen — see
 * `fromApiError`. Each sentence was written for a user rather than describing a
 * service's internals:
 *
 * - this app's own BFF route handlers (`app/api/session/**`);
 * - the backend's `EmailDeliveryError` (503), a fixed sentence saying email
 *   delivery is not configured or unavailable — it never carries SMTP details,
 *   and it tells an admin what to fix, which our generic copy cannot.
 */
const USER_FACING_5XX_CODES = new Set([
  "register_login_failed",
  "upstream_contract",
  "upstream_unavailable",
  "EmailDeliveryError",
]);

/**
 * Anything that came out of a `catch` becomes an `AppError`.
 *
 * Deliberately total: it takes `unknown` and always returns, because the
 * alternative is every call site guarding against the one failure mode nobody
 * predicted (a string throw, a rejected `undefined`, an `AggregateError` from a
 * dropped socket) and getting `error.message` of `undefined` in front of a user.
 */
export function normalizeError(cause: unknown): AppError {
  if (isAppError(cause)) return cause;

  if (cause instanceof ApiError) return fromApiError(cause);

  // A Zod failure is a contract failure: the request succeeded, the shape did
  // not match, and no amount of retrying will change that. Detected structurally
  // rather than with `instanceof z.ZodError` so this module stays free of a
  // runtime dependency on the validator — a schema parsed by a different Zod
  // copy (two versions in the tree) would fail the instance check silently.
  if (isZodLikeError(cause)) {
    return new AppError("contract", "The server sent data this app cannot read.", {
      code: "contract_mismatch",
      cause,
    });
  }

  if (cause instanceof Error) {
    return new AppError("unknown", "Something went wrong.", { code: cause.name, cause });
  }

  return new AppError("unknown", "Something went wrong.", { cause });
}

function fromApiError(error: ApiError): AppError {
  if (error.status === NO_RESPONSE) {
    const kind: AppErrorKind = NETWORK_CODES.has(error.code) ? "network" : "unknown";
    return new AppError(kind, error.detail, {
      status: error.status,
      code: error.code,
      cause: error,
    });
  }

  if (error.status >= 500) {
    // The backend's 500 body is deliberately opaque (`"Internal server error"`),
    // so there is nothing more useful to show than our own sentence — *unless*
    // the 5xx came from this app's own BFF, whose codes are listed below and
    // whose sentences were written for the person reading them. Discarding those
    // is how "your account was created, but signing in failed" became "the
    // service is having trouble", which sends the user back to the register form
    // to collide with their own new account.
    //
    // A 503 may still carry `Retry-After`, and that is worth keeping either way —
    // it is the one thing a server having trouble can usefully tell a client.
    const detail = USER_FACING_5XX_CODES.has(error.code)
      ? error.detail
      : "The service is having trouble. Try again in a moment.";

    return new AppError("server", detail, {
      status: error.status,
      code: error.code,
      retryAfterMs: error.retryAfterSeconds === null ? null : error.retryAfterSeconds * 1000,
      cause: error,
    });
  }

  const kind = KIND_BY_STATUS[error.status] ?? "unknown";

  return new AppError(kind, error.detail, {
    status: error.status,
    code: error.code,
    fields: fieldsFrom(error),
    retryAfterMs: error.retryAfterSeconds === null ? null : error.retryAfterSeconds * 1000,
    cause: error,
  });
}

/**
 * Three body shapes produce field errors, and the backend can send any of them:
 *
 *  1. `{"detail": [{"loc": ["body","email"], "msg": "…"}]}` — the contract's
 *     `HTTPValidationError`, which is what `openapi.json` declares for 422.
 *  2. `{"detail": "body.email: value is not a valid email; body.password: …"}` —
 *     what the app's own validation handler actually emits, having joined the
 *     same list into one string. The contract and the implementation disagree,
 *     so both are read.
 *  3. `{"detail": "Password must be at least 8 characters", "code":
 *     "WeakPasswordError"}` — a domain rule, where the field is in the code.
 */
function fieldsFrom(error: ApiError): Record<string, string> {
  const detail = readDetail(error.body);

  if (Array.isArray(detail)) {
    return fieldsFromLocList(detail);
  }

  if (typeof detail === "string") {
    const parsed = fieldsFromJoinedDetail(detail);
    if (Object.keys(parsed).length > 0) return parsed;
  }

  const field = FIELD_BY_CODE[error.code];
  return field ? { [field]: error.detail } : {};
}

function readDetail(body: unknown): unknown {
  if (typeof body !== "object" || body === null) return undefined;
  return (body as { detail?: unknown }).detail;
}

function fieldsFromLocList(detail: unknown[]): Record<string, string> {
  const fields: Record<string, string> = {};

  for (const entry of detail) {
    if (typeof entry !== "object" || entry === null) continue;
    const { loc, msg } = entry as { loc?: unknown; msg?: unknown };
    if (!Array.isArray(loc) || typeof msg !== "string") continue;

    const field = fieldFromLoc(loc);
    // First message wins: a field with two failing rules should report the one
    // the backend checked first, not the last one to overwrite it.
    if (field && !(field in fields)) fields[field] = msg;
  }

  return fields;
}

/**
 * `["body", "email"]` → `email`. The leading segment names the request part
 * (`body`, `query`, `path`) and array indices are positions, not fields, so the
 * name is the last *string* segment — which for a nested `["body", "items", 0,
 * "url"]` is still the leaf the form has an input for.
 *
 * The name is camel-cased on the way out, and this is the only place in the app
 * where that happens. Both wire shapes reach a field name through here, so
 * `workspace_name` from the contract's loc array and `workspace_name` from the
 * joined string come out spelled the way the form, the Zod schema and the DTO
 * mapper already agree on, and no component has to know the backend speaks
 * snake_case.
 *
 * Applied here rather than over `fieldsFrom`'s finished map for two reasons.
 * `FIELD_BY_CODE`'s values are names *this file* chose, not wire keys, and
 * running a wire transform across them would silently rewrite a future entry
 * that wanted an underscore. And converting before the `!(field in fields)`
 * check is what keeps "first message wins" true: a body naming one field under
 * both spellings collapses to a single key holding the first message, where
 * re-keying the finished map would let both spellings survive the dedupe and
 * then collide in insertion order — last wins, the opposite rule.
 */
function fieldFromLoc(loc: unknown[]): string | null {
  for (let index = loc.length - 1; index >= 0; index -= 1) {
    const segment = loc[index];
    if (typeof segment === "string" && segment !== "body") return toCamelCase(segment);
  }
  return null;
}

/**
 * The shape a pydantic field name actually takes: lowercase words joined by
 * single underscores. Deliberately strict — it is the guard that decides what
 * `toCamelCase` is willing to touch.
 */
const SNAKE_CASE_KEY = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$/;

/**
 * `workspace_name` → `workspaceName`. Anything that is not the pattern above is
 * returned byte for byte: a leading or trailing underscore, a doubled one, an
 * already-camelCase name, a SHOUTING one. The backend sends none of those, and a
 * key nothing recognises is better left legible than half-converted — an
 * unrendered `WORKSPACE_NAME` in a bug report can be matched against the response
 * that produced it, where a `WORKSPACENAME` this function invented cannot.
 *
 * Idempotent either way: a converted key has no underscore left to convert, and
 * an unrecognised one is unchanged.
 */
function toCamelCase(key: string): string {
  if (!SNAKE_CASE_KEY.test(key)) return key;
  return key.replace(/_([a-z0-9])/g, (_match, char: string) => char.toUpperCase());
}

/**
 * The request parts a pydantic `loc` can begin with. The joined detail is that
 * list flattened with dots, so the prefix is the one thing that distinguishes a
 * location from a sentence — see `fieldsFromJoinedDetail`.
 */
const LOC_PREFIXES = new Set(["body", "query", "path", "header", "cookie"]);

/** `"body.email: bad; body.password: short"` → `{ email: "bad", password: "short" }`. */
function fieldsFromJoinedDetail(detail: string): Record<string, string> {
  const fields: Record<string, string> = {};

  for (const segment of detail.split("; ")) {
    const separator = segment.indexOf(": ");
    if (separator === -1) continue;

    const path = segment.slice(0, separator);
    const message = segment.slice(separator + 2).trim();
    // A location, not prose: `Too many requests: slow down` must not become a
    // field called "Too many requests".
    if (!/^[A-Za-z_][\w.[\]]*$/.test(path) || message.length === 0) continue;

    // …and the shape test alone is not enough, because a one-word head passes
    // it: `"Unauthorized: the token has expired"` would become a field called
    // "Unauthorized". Nothing renders that input, so the sentence disappears
    // and the form-level banner — the only place it could have been shown —
    // stays empty. Requiring the `body.`/`query.` anchor is what tells the two
    // apart, and every joined detail the backend emits carries one.
    const location = path.split(".");
    if (location.length < 2 || !LOC_PREFIXES.has(location[0] ?? "")) continue;

    const field = fieldFromLoc(location);
    if (field && !(field in fields)) fields[field] = message;
  }

  return fields;
}

function isZodLikeError(cause: unknown): boolean {
  return (
    cause instanceof Error &&
    (cause.name === "ZodError" || Array.isArray((cause as { issues?: unknown }).issues))
  );
}

/**
 * `Retry-After` is either a delay in seconds or an HTTP date, and a server is
 * free to choose. Both are read; anything else yields `null` rather than a
 * `NaN` that would become an instant retry loop three frames later.
 */
export function parseRetryAfter(value: string | null, now: number = Date.now()): number | null {
  if (value === null) return null;

  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) return Number(trimmed);

  const at = Date.parse(trimmed);
  if (Number.isNaN(at)) return null;

  // A date already in the past means "now"; a negative delay would be read as
  // "retry before you asked".
  return Math.max(0, Math.round((at - now) / 1000));
}
