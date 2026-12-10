/**
 * The numeric bounds `openapi.json` declares, quoted once.
 *
 * They are needed on both sides of a boundary that has no edge between them:
 * the wire schemas in `lib/api/schemas` validate against them, and the *form*
 * schemas in `features/endpoints` phrase their copy from them ("use at least 16
 * characters"). `lib/api` may not import a feature and a feature may not import
 * `lib/api`, so a constant both need has to live in the one layer both are
 * allowed to read.
 *
 * Inert by construction — numbers and nothing else. That is what makes it safe
 * for a module this widely reachable, and it is why the rule *behind* each bound
 * (what a legal URL is, what a legal event type looks like) stays in the schema
 * that enforces it rather than moving here with the number.
 */

/** `EndpointCreate.url`: 1–2048 characters. */
export const MAX_URL_LENGTH = 2048;

/** `EndpointCreate.event_types`: at most 100 items, each at most 255 characters. */
export const MAX_EVENT_TYPES = 100;
export const MAX_EVENT_TYPE_LENGTH = 255;

/**
 * `EndpointCreate.secret`: 16–256 characters *when provided*. Omitting it is
 * how a caller asks the server to generate one, which is the common path.
 */
export const MIN_SECRET_LENGTH = 16;
export const MAX_SECRET_LENGTH = 256;

/** `EventSendRequest.idempotency_key`: 1–255 characters when provided. */
export const MAX_IDEMPOTENCY_KEY_LENGTH = 255;

/** `AlertRuleCreate.failure_threshold`: 1–100 000 failures. */
export const MIN_FAILURE_THRESHOLD = 1;
export const MAX_FAILURE_THRESHOLD = 100_000;

/** `AlertRuleCreate.window_minutes`: 1 minute to one week. */
export const MIN_WINDOW_MINUTES = 1;
export const MAX_WINDOW_MINUTES = 10_080;

/** `AlertRuleCreate.channel`: 1–32 characters — a free string, not an enum. */
export const MAX_CHANNEL_LENGTH = 32;

/** `AlertRuleCreate.destination`: 1–320 characters (RFC 5321's address ceiling). */
export const MAX_DESTINATION_LENGTH = 320;

/** `GET /alert-notifications`: `limit` 1–200, defaulting to 50 like the deliveries list. */
export const MAX_NOTIFICATIONS_PAGE_SIZE = 200;

/** `CreateApiKeyRequest.name`: 1–255 characters. */
export const MAX_API_KEY_NAME_LENGTH = 255;

/** `CreateInvitationRequest.email`: at most 320 characters (RFC 5321's address ceiling). */
export const MAX_INVITE_EMAIL_LENGTH = 320;

/** `GET /workspaces/{id}/audit-logs`: `limit` 1–200, defaulting to 50 like every other ledger. */
export const MAX_AUDIT_PAGE_SIZE = 200;
