import type { WorkspaceRole } from "./capability";

/**
 * Framework-free view-models. These mirror the backend's `MessageDelivery`
 * states 1:1 but carry no DTO shape — the anti-corruption boundary lives here,
 * so components never see an API type.
 */

/**
 * The five pills a delivery can wear, of which the backend persists three.
 *
 * `retrying` is derived — a delivery in backoff is `pending` again, with
 * attempts behind it and a future `next_retry_at` — and `failed` is a status the
 * engine writes only transiently: by the time a row is saved it is either
 * `pending` (retries left) or `dead_letter` (none). Both are kept because both
 * are things the console can legitimately be handed, and because a state the UI
 * cannot name is a state it renders as nothing.
 *
 * `failed` and `dead_letter` share a colour and differ by label, which is the
 * whole of their visual difference and exactly what `StatusPill`'s label map is
 * for. `deriveDeliveryState` owns the rule; no component re-derives it.
 */
export type DeliveryState = "pending" | "retrying" | "success" | "failed" | "dead_letter";

export interface DeliveryEvent {
  readonly id: number;
  /** Index into the board's endpoint list. */
  readonly endpointIndex: number;
  readonly state: DeliveryState;
  /** Travel speed along the wire, in wire-segments per second. */
  readonly speed: number;
}

/** A delivery counts as landed if it eventually got a 2xx — including on retry. */
export function isLanded(state: DeliveryState): boolean {
  return state === "success" || state === "retrying";
}

/**
 * Timestamps are `Date`, not the contract's ISO strings. Components are what
 * format a time, and a component that has to remember to parse first is a
 * component that will one day render "2026-07-21T09:14:22.418Z" to a user.
 */

export interface Endpoint {
  readonly id: string;
  readonly url: string;
  readonly eventTypes: readonly string[];
  readonly isActive: boolean;
  /** Consecutive failures; the backend disables an endpoint once this runs away. */
  readonly failureCount: number;
  readonly createdAt: Date;
}

/**
 * What `POST /endpoints` hands back, and the only view-model in this app that
 * carries a credential.
 *
 * It is a distinct type from `Endpoint` rather than an optional field on it, for
 * the reason the backend keeps `EndpointCreatedResponse` distinct from
 * `EndpointResponse`: it makes writing a secret into a list — or into the query
 * cache — a type error rather than an oversight. The one legal destination is a
 * `useState` inside the reveal dialog, which drops it on unmount.
 */
export interface CreatedEndpoint {
  readonly endpoint: Endpoint;
  /**
   * The signing secret, present on the 201 body and nowhere else in the
   * contract. Every later read omits it, so once the dialog closes this value is
   * unrecoverable by design — the UI has to say so before it lets the user
   * dismiss it.
   */
  readonly secret: string;
}

/**
 * The answer to a test send, with the one fact the body cannot carry.
 *
 * `duplicate` is in the response and `accepted` is the HTTP status (202 new,
 * 200 idempotency hit). They should always agree; both are kept because the
 * distinction *is* the contract being taught here, and a body that said
 * `duplicate: false` under a 200 would be a backend bug worth seeing rather than
 * one worth silently averaging away.
 */
export interface EventSendOutcome {
  readonly messageId: string;
  readonly deliveryIds: readonly string[];
  readonly duplicate: boolean;
  /** True for 202 — a new message was dispatched. False for 200 — the key matched. */
  readonly accepted: boolean;
}

export interface Delivery {
  readonly id: string;
  readonly endpointId: string;
  /** The message this delivery is one endpoint's copy of. */
  readonly messageId: string;
  readonly state: DeliveryState;
  readonly attemptCount: number;
  readonly lastHttpStatus: number | null;
  readonly lastLatencyMs: number | null;
  readonly nextRetryAt: Date | null;
  readonly completedAt: Date | null;
}

export interface DeliveryAttempt {
  readonly id: string;
  readonly deliveryId: string;
  /** 1-based, as the backend numbers them. */
  readonly attemptNumber: number;
  readonly attemptedAt: Date;
  readonly httpStatusCode: number | null;
  readonly latencyMs: number | null;
  readonly responseBody: string | null;
  /**
   * The attempt's own outcome, kept as the contract's free-form string: an
   * attempt is not a delivery, so it must not borrow `DeliveryState` and imply a
   * retry schedule it does not have.
   */
  readonly status: string;
}

export interface Workspace {
  readonly id: string;
  /** The signed-in member's role in this workspace, verbatim from the contract. */
  readonly role: string;
  readonly memberId: string;
  readonly joinedAt: Date;
}

/**
 * One frame of the live wire — a delivery *outcome* as the stream tells it.
 *
 * Distinct from `DeliveryEvent`, which is the demo board's packet (an index
 * into an invented endpoint list); this one carries the real ids because the
 * dashboard must join it against real endpoints and real rows. The stream emits
 * only outcomes — `success | failed | dead_letter` — never `pending`: a
 * delivery that has not been attempted has nothing to announce. `failed` lives
 * ONLY here; by the time the row is readable over REST it is `pending` again
 * (rescheduled) or `dead_letter` (spent), which is why the live board may pulse
 * a red moment the deliveries list will never show.
 *
 * `receivedAt` is the *client's* clock at arrival — the frame carries no
 * timestamp, and the feed only needs an order to expire pulses by.
 */
export interface LiveDeliveryEvent {
  readonly deliveryId: string;
  readonly endpointId: string;
  readonly state: DeliveryState;
  readonly latencyMs: number | null;
  /** The engine's short reason ("http_500", "transport_error"), or null on success. */
  readonly error: string | null;
  readonly receivedAt: Date;
}

/**
 * The workspace's headline numbers, server-computed and authoritative.
 *
 * The two percentiles are `null` when nothing has completed yet — a rate can be
 * zero, but a latency nobody measured cannot, and the tiles render the
 * difference as "—". Anything chart-shaped is deliberately absent: the contract
 * has no time-series surface, so trends are derived client-side and labelled as
 * the sample they are.
 */
export interface AnalyticsOverview {
  readonly totalEvents: number;
  /** 0–100, as the backend computes it. */
  readonly successRate: number;
  readonly p50LatencyMs: number | null;
  readonly p95LatencyMs: number | null;
  readonly failedLast24h: number;
  readonly endpointsActive: number;
  readonly endpointsDisabled: number;
}

export interface EndpointAnalytics {
  readonly successRate: number;
  readonly p50LatencyMs: number | null;
  readonly p95LatencyMs: number | null;
  readonly totalDeliveries: number;
  /** Most recent failure ever, or null if the endpoint has never failed. */
  readonly lastFailure: Date | null;
  /** Reason → count, last 24h only (the sealed rollups carry no reasons). */
  readonly failureReasons: ReadonlyMap<string, number>;
}

/**
 * A failure-threshold alert rule. `endpointId: null` means the rule watches
 * every endpoint in the workspace, which is the create-time default and — the
 * contract's rule, restated — the one thing a PATCH can never change.
 */
export interface AlertRule {
  readonly id: string;
  readonly endpointId: string | null;
  readonly failureThreshold: number;
  readonly windowMinutes: number;
  /** The contract's free string; today the domain accepts only "email". */
  readonly channel: string;
  readonly destination: string;
  readonly isActive: boolean;
  readonly createdAt: Date;
}

/**
 * One row of the send/cooldown ledger. `deliveryId` is null for windowed
 * alerts — currently all of them — and `status` stays the contract's free
 * string ("sent" | "failed" today) for the same reason every response status
 * does.
 */
export interface AlertNotification {
  readonly id: string;
  readonly ruleId: string;
  readonly deliveryId: string | null;
  readonly status: string;
  readonly sentAt: Date;
}

/**
 * What a replay hands back: the clone's id and the job dispatching it. Not a
 * `Delivery` — the new row arrives through the list refetch, so nothing here
 * can go stale.
 */
export interface ReplayOutcome {
  readonly newDeliveryId: string;
  readonly replayJobId: string;
}

/**
 * A membership row read from the *roster's* point of view — the mirror of
 * `Workspace`, which reads the same wire shape from the signed-in user's side.
 * Here `role` is a `WorkspaceRole`, not the contract's free string: the members
 * table feeds this straight into pickers and gates, and `roleFromString` has
 * already floored anything unrecognised to `viewer` — least privilege being the
 * only safe reading of a word the client does not know.
 *
 * No email or name: `MemberResponse` carries only ids, so the row renders what
 * it has rather than pretending to a directory the contract does not offer.
 */
export interface Member {
  readonly workspaceId: string;
  readonly userId: string;
  readonly role: WorkspaceRole;
  readonly joinedAt: Date;
}

/**
 * A pending invitation. There is deliberately no `status` field: the backend
 * has no status column (revoke is a hard delete, expired rows keep listing), so
 * "expired" is derived by comparing `expiresAt` to the clock at render time —
 * state that would go stale the moment it was stored here.
 */
export interface Invitation {
  readonly id: string;
  readonly workspaceId: string;
  readonly email: string;
  readonly role: WorkspaceRole;
  readonly expiresAt: Date;
  readonly createdAt: Date;
}

/**
 * One row of the audit ledger. `action` and `resourceType` stay strings — the
 * vocabulary grows with every phase, and a ledger whose job is to show what
 * happened must not blank on a verb it has not met. `metadata` is the backend's
 * per-action JSON object, typed as unknowns because the audit drawer renders it
 * generically; a row whose metadata arrived malformed degrades to `{}` at the
 * mapper rather than taking the whole list down.
 */
export interface AuditEntry {
  readonly id: string;
  readonly workspaceId: string;
  readonly actorUserId: string;
  readonly action: string;
  readonly resourceType: string;
  readonly resourceId: string | null;
  readonly metadata: Readonly<Record<string, unknown>>;
  readonly ipAddress: string | null;
  readonly createdAt: Date;
}

/**
 * An API key as the list sees it — never a secret. `isActive` is the row's
 * whole revocation story: revoke is soft server-side, so a dead key stays
 * listed with this flag down, and `lastUsedAt`/`expiresAt` are null for a key
 * never used and a key that never expires respectively — facts, not zeros.
 */
export interface ApiKeySummary {
  readonly id: string;
  readonly name: string;
  readonly isActive: boolean;
  readonly createdAt: Date;
  readonly lastUsedAt: Date | null;
  readonly expiresAt: Date | null;
}

/**
 * What `POST /api-keys` hands back, and — with `CreatedEndpoint` — one of the
 * two view-models in this app that carry a credential. Transient by rule: it
 * lives only in a screen's local state (the reveal dialog's `useState`, dropped
 * on unmount) and never enters a cache — a distinct type from `ApiKeySummary`
 * so writing a raw key into a list is a type error rather than an oversight.
 * The wire never repeats `rawKey`, so once the dialog closes it is
 * unrecoverable by design, and the UI has to say so.
 */
export interface ApiKeySecret {
  readonly id: string;
  readonly name: string;
  readonly rawKey: string;
  readonly createdAt: Date;
}
