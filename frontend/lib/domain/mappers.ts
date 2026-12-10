import type {
  AlertNotificationDto,
  AlertRuleDto,
  AnalyticsOverviewDto,
  ApiKeyCreatedDto,
  ApiKeyDto,
  AuditLogItemDto,
  DeliveryAttemptDto,
  DeliveryDto,
  EndpointAnalyticsDto,
  EndpointCreatedDto,
  EndpointDto,
  EventSendResponseDto,
  InvitationDto,
  MemberDto,
  ReplayResponseDto,
} from "@/lib/api/dto";

import { roleFromString } from "./capability";
import type {
  AlertNotification,
  AlertRule,
  AnalyticsOverview,
  ApiKeySecret,
  ApiKeySummary,
  AuditEntry,
  CreatedEndpoint,
  Delivery,
  DeliveryAttempt,
  DeliveryState,
  Endpoint,
  EndpointAnalytics,
  EventSendOutcome,
  Invitation,
  Member,
  ReplayOutcome,
  Workspace,
} from "./types";

/**
 * The anti-corruption layer. A DTO goes in, a view-model comes out, and no DTO
 * type is exported past this file — so a wire field that gets renamed changes
 * these functions and nothing else.
 */

/**
 * The one place the whole UI agrees on a delivery's state.
 *
 * The contract persists three statuses (`pending | success | dead_letter`) and
 * the console shows five, so two of them are computed here and nowhere else. If
 * each component invented its own check the definition would drift, and a
 * delivery would be amber in a row and blue in the detail beside it.
 *
 * - `success` and `dead_letter` are the wire's own words, forwarded.
 * - `failed` is a status the engine writes only transiently — a saved row is
 *   either `pending` (retries left) or `dead_letter` (none) — so it is not
 *   expected on the wire. It is mapped rather than folded into `dead_letter`
 *   because "one attempt just failed" and "every attempt is spent" are not the
 *   same sentence to an operator, and quietly showing the terminal one would be
 *   worse than showing an unexpected state honestly.
 * - `retrying` means *in backoff*: attempts already spent **and** a retry
 *   scheduled for a moment that has not arrived. Both halves are required. A
 *   `pending` row whose `next_retry_at` is already in the past is not waiting on
 *   a timer, it is waiting on a worker — which is what `pending` means.
 *
 * The clock is a parameter with a default rather than a `Date.now()` inside,
 * because "in the future" is the one part of this rule that is not a pure
 * function of the row: tests pin it, and a caller rendering a list can pin it
 * once so every row in that list is judged against the same instant.
 *
 * > This tightened a Phase 1 rule that read `attempt_count > 0 ||
 * > next_retry_at !== null`. The `||` called a row with a *lapsed* retry time
 * > "retrying", which is the state the plan (faza3.md § *Delivery status model*)
 * > reserves for a delivery that is genuinely sitting out a backoff.
 */
export function deriveDeliveryState(
  dto: Pick<DeliveryDto, "status" | "attempt_count" | "next_retry_at">,
  now: number = Date.now(),
): DeliveryState {
  if (dto.status === "success") return "success";
  if (dto.status === "dead_letter") return "dead_letter";
  if (dto.status === "failed") return "failed";

  const scheduled = dto.next_retry_at === null ? null : Date.parse(dto.next_retry_at);
  // `Number.isNaN` rather than a truthiness check: an unparsable timestamp is a
  // contract problem the Zod edge already rejects, and treating the `NaN` it
  // would produce as "in the past" is at least the state that understates.
  const backingOff = scheduled !== null && !Number.isNaN(scheduled) && scheduled > now;

  return dto.attempt_count > 0 && backingOff ? "retrying" : "pending";
}

export function toDelivery(dto: DeliveryDto, now?: number): Delivery {
  return {
    id: dto.id,
    endpointId: dto.endpoint_id,
    messageId: dto.webhook_message_id,
    state: deriveDeliveryState(dto, now),
    attemptCount: dto.attempt_count,
    lastHttpStatus: dto.last_http_status,
    lastLatencyMs: dto.last_latency_ms,
    nextRetryAt: toDate(dto.next_retry_at),
    completedAt: toDate(dto.completed_at),
  };
}

export function toEndpoint(dto: EndpointDto): Endpoint {
  return {
    id: dto.id,
    url: dto.url,
    eventTypes: dto.event_types,
    isActive: dto.is_active,
    failureCount: dto.failure_count,
    createdAt: new Date(dto.created_at),
  };
}

/**
 * The 201 body, split into the part that may be cached and the part that may
 * not.
 *
 * Splitting it here rather than in the mutation is what makes the rule
 * mechanical: `toEndpoint(dto)` is built from an `EndpointDto`-shaped subset, so
 * the `Endpoint` this returns has no `secret` field to leak even if a caller
 * spreads it into the query cache. The secret leaves as its own string, which a
 * caller has to handle deliberately.
 */
export function toCreatedEndpoint(dto: EndpointCreatedDto): CreatedEndpoint {
  const { secret, ...endpoint } = dto;
  return { endpoint: toEndpoint(endpoint), secret };
}

/**
 * `accepted` comes from the HTTP status, not from the body, because that is
 * where the contract puts it: 202 is a new dispatch and 200 is an idempotency
 * hit, and both carry the same `EventSendResponse`. A panel that read only
 * `duplicate` would be reading the backend's summary of the thing rather than
 * the thing.
 */
export function toEventSendOutcome(dto: EventSendResponseDto, accepted: boolean): EventSendOutcome {
  return {
    messageId: dto.message_id,
    deliveryIds: dto.delivery_ids,
    duplicate: dto.duplicate,
    accepted,
  };
}

export function toAttempt(dto: DeliveryAttemptDto): DeliveryAttempt {
  return {
    id: dto.id,
    deliveryId: dto.message_delivery_id,
    attemptNumber: dto.attempt_number,
    attemptedAt: new Date(dto.attempted_at),
    httpStatusCode: dto.http_status_code,
    latencyMs: dto.latency_ms,
    responseBody: dto.response_body,
    status: dto.status,
  };
}

/**
 * A membership row read from the workspace's point of view: the console only
 * ever asks "which workspace am I in, and as what", so the workspace id leads
 * and the member is the qualifier.
 */
export function toWorkspace(dto: MemberDto): Workspace {
  return {
    id: dto.workspace_id,
    role: dto.role,
    memberId: dto.user_id,
    joinedAt: new Date(dto.created_at),
  };
}

export function toAnalyticsOverview(dto: AnalyticsOverviewDto): AnalyticsOverview {
  return {
    totalEvents: dto.total_events,
    successRate: dto.success_rate,
    p50LatencyMs: dto.p50_latency_ms,
    p95LatencyMs: dto.p95_latency_ms,
    failedLast24h: dto.failed_last_24h,
    endpointsActive: dto.endpoints_active,
    endpointsDisabled: dto.endpoints_disabled,
  };
}

/**
 * `failure_reasons` becomes a `Map` rather than staying a record: the chart
 * legend iterates it in insertion order and a plain object invites `for…in`
 * over keys the engine chose — which is data, not shape, and deserves a
 * collection that says so.
 */
export function toEndpointAnalytics(dto: EndpointAnalyticsDto): EndpointAnalytics {
  return {
    successRate: dto.success_rate,
    p50LatencyMs: dto.p50_latency_ms,
    p95LatencyMs: dto.p95_latency_ms,
    totalDeliveries: dto.total_deliveries,
    lastFailure: toDate(dto.last_failure),
    failureReasons: new Map(Object.entries(dto.failure_reasons)),
  };
}

export function toAlertRule(dto: AlertRuleDto): AlertRule {
  return {
    id: dto.id,
    endpointId: dto.endpoint_id,
    failureThreshold: dto.failure_threshold,
    windowMinutes: dto.window_minutes,
    channel: dto.channel,
    destination: dto.destination,
    isActive: dto.is_active,
    createdAt: new Date(dto.created_at),
  };
}

export function toAlertNotification(dto: AlertNotificationDto): AlertNotification {
  return {
    id: dto.id,
    ruleId: dto.alert_rule_id,
    deliveryId: dto.message_delivery_id,
    status: dto.status,
    sentAt: new Date(dto.sent_at),
  };
}

export function toReplayOutcome(dto: ReplayResponseDto): ReplayOutcome {
  return {
    newDeliveryId: dto.new_delivery_id,
    replayJobId: dto.replay_job_id,
  };
}

/**
 * The same wire shape `toWorkspace` reads, mapped from the roster's side — and
 * the one place a member's `role` string becomes a `WorkspaceRole`.
 * `roleFromString` floors anything unrecognised to `viewer`, so a role the
 * backend grows later renders as least privilege rather than crashing a table
 * or, worse, unlocking one.
 */
export function toMember(dto: MemberDto): Member {
  return {
    workspaceId: dto.workspace_id,
    userId: dto.user_id,
    role: roleFromString(dto.role),
    joinedAt: new Date(dto.created_at),
  };
}

export function toInvitation(dto: InvitationDto): Invitation {
  return {
    id: dto.id,
    workspaceId: dto.workspace_id,
    email: dto.email,
    role: roleFromString(dto.role),
    expiresAt: new Date(dto.expires_at),
    createdAt: new Date(dto.created_at),
  };
}

/**
 * `metadata` passes through `toMetadata` even though the Zod edge already
 * guarantees a record — see the note on that helper: the audit drawer renders
 * arbitrary metadata, and the ledger must not lose a page over one row's
 * payload.
 */
export function toAuditEntry(dto: AuditLogItemDto): AuditEntry {
  return {
    id: dto.id,
    workspaceId: dto.workspace_id,
    actorUserId: dto.actor_user_id,
    action: dto.action,
    resourceType: dto.resource_type,
    resourceId: dto.resource_id,
    metadata: toMetadata(dto.metadata),
    ipAddress: dto.ip_address,
    createdAt: new Date(dto.created_at),
  };
}

export function toApiKeySummary(dto: ApiKeyDto): ApiKeySummary {
  return {
    id: dto.id,
    name: dto.name,
    isActive: dto.is_active,
    createdAt: new Date(dto.created_at),
    lastUsedAt: toDate(dto.last_used_at),
    expiresAt: toDate(dto.expires_at),
  };
}

/**
 * The 201 body as the reveal dialog's transient value — the API-key sibling of
 * `toCreatedEndpoint`, minus the split: the create response carries no
 * list-shaped remainder worth caching (`is_active`, `last_used_at` and
 * `expires_at` are absent), so the row reaches the table through the list
 * refetch and this object dies with the dialog that showed it.
 */
export function toApiKeySecret(dto: ApiKeyCreatedDto): ApiKeySecret {
  return {
    id: dto.id,
    name: dto.name,
    rawKey: dto.raw_key,
    createdAt: new Date(dto.created_at),
  };
}

function toDate(value: string | null): Date | null {
  return value === null ? null : new Date(value);
}

/** Shared and frozen, so the degraded case cannot become a mutation vector. */
const EMPTY_METADATA: Readonly<Record<string, unknown>> = Object.freeze({});

/**
 * Defence for the render path. Upstream, `auditLogItemSchema` already rejects a
 * response whose `metadata` is not an object — but the audit drawer renders
 * whatever this returns generically, and this mapper also meets fixtures, cache
 * rehydrations and test doubles that never crossed that edge. A ledger row with
 * unreadable metadata is still a ledger row; degrading to `{}` keeps it on
 * screen where throwing would blank the list.
 */
function toMetadata(value: unknown): Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : EMPTY_METADATA;
}
