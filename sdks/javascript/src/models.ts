/**
 * Public camelCase models + mappers from the snake_case wire shapes.
 *
 * The wire types come from the generated `types.ts` (openapi-typescript over the
 * committed `openapi.json`), so a server schema change that regenerates `types.ts`
 * turns a renamed/removed field into a compile error here — that is the drift gate for
 * the hand-written facade. The facade is the camelCase boundary (faza5 § JS SDK design);
 * timestamps are surfaced as ISO-8601 strings.
 */

import type { components } from "./types";

type S = components["schemas"];

export interface EventSendResult {
  messageId: string;
  deliveryIds: string[];
  duplicate: boolean;
}

export function toEventSendResult(data: unknown): EventSendResult {
  const w = data as S["EventSendResponse"];
  return {
    messageId: w.message_id,
    deliveryIds: w.delivery_ids,
    duplicate: w.duplicate,
  };
}

export interface Endpoint {
  id: string;
  url: string;
  eventTypes: string[];
  isActive: boolean;
  failureCount: number;
  createdAt: string;
}

function endpointFromWire(w: S["EndpointResponse"]): Endpoint {
  return {
    id: w.id,
    url: w.url,
    eventTypes: w.event_types,
    isActive: w.is_active,
    failureCount: w.failure_count,
    createdAt: w.created_at,
  };
}

export function toEndpoint(data: unknown): Endpoint {
  return endpointFromWire(data as S["EndpointResponse"]);
}

export function toEndpointList(data: unknown): Endpoint[] {
  return (data as S["EndpointResponse"][]).map(endpointFromWire);
}

export interface EndpointCreated extends Endpoint {
  secret: string;
}

export function toEndpointCreated(data: unknown): EndpointCreated {
  const w = data as S["EndpointCreatedResponse"];
  return { ...endpointFromWire(w), secret: w.secret };
}

export interface ApiKey {
  id: string;
  name: string;
  isActive: boolean;
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
}

function apiKeyFromWire(w: S["ApiKeyListItem"]): ApiKey {
  return {
    id: w.id,
    name: w.name,
    isActive: w.is_active,
    createdAt: w.created_at,
    lastUsedAt: w.last_used_at,
    expiresAt: w.expires_at,
  };
}

export function toApiKeyList(data: unknown): ApiKey[] {
  return (data as S["ApiKeyListItem"][]).map(apiKeyFromWire);
}

export interface ApiKeyCreated {
  id: string;
  name: string;
  rawKey: string;
  createdAt: string;
}

export function toApiKeyCreated(data: unknown): ApiKeyCreated {
  const w = data as S["ApiKeyResponse"];
  return { id: w.id, name: w.name, rawKey: w.raw_key, createdAt: w.created_at };
}

export interface Delivery {
  id: string;
  webhookMessageId: string;
  endpointId: string;
  status: string;
  attemptCount: number;
  nextRetryAt: string | null;
  completedAt: string | null;
  lastHttpStatus: number | null;
  lastLatencyMs: number | null;
}

function deliveryFromWire(w: S["DeliveryResponse"]): Delivery {
  return {
    id: w.id,
    webhookMessageId: w.webhook_message_id,
    endpointId: w.endpoint_id,
    status: w.status,
    attemptCount: w.attempt_count,
    nextRetryAt: w.next_retry_at,
    completedAt: w.completed_at,
    lastHttpStatus: w.last_http_status,
    lastLatencyMs: w.last_latency_ms,
  };
}

export function toDelivery(data: unknown): Delivery {
  return deliveryFromWire(data as S["DeliveryResponse"]);
}

export function toDeliveryList(data: unknown): Delivery[] {
  return (data as S["DeliveryResponse"][]).map(deliveryFromWire);
}

/**
 * A live delivery-status event pushed over `/ws/deliveries`. This is a distinct,
 * smaller envelope than {@link Delivery} (the WS route isn't in `openapi.json`, so it
 * has no generated wire type); mapped to camelCase so the stream honors the same facade
 * boundary as the REST methods.
 */
export interface DeliveryEvent {
  deliveryId: string;
  endpointId: string;
  status: string;
  latencyMs: number | null;
  error: string | null;
}

export function toDeliveryEvent(data: unknown): DeliveryEvent {
  const w = data as {
    delivery_id: string;
    endpoint_id: string;
    status: string;
    latency_ms: number | null;
    error: string | null;
  };
  return {
    deliveryId: w.delivery_id,
    endpointId: w.endpoint_id,
    status: w.status,
    latencyMs: w.latency_ms ?? null,
    error: w.error ?? null,
  };
}

export interface DeliveryAttempt {
  id: string;
  messageDeliveryId: string;
  attemptNumber: number;
  status: string;
  httpStatusCode: number | null;
  responseBody: string | null;
  latencyMs: number | null;
  attemptedAt: string;
}

function attemptFromWire(w: S["DeliveryAttemptResponse"]): DeliveryAttempt {
  return {
    id: w.id,
    messageDeliveryId: w.message_delivery_id,
    attemptNumber: w.attempt_number,
    status: w.status,
    httpStatusCode: w.http_status_code,
    responseBody: w.response_body,
    latencyMs: w.latency_ms,
    attemptedAt: w.attempted_at,
  };
}

export function toDeliveryAttemptList(data: unknown): DeliveryAttempt[] {
  return (data as S["DeliveryAttemptResponse"][]).map(attemptFromWire);
}

export interface ReplayResult {
  newDeliveryId: string;
  replayJobId: string;
}

export function toReplayResult(data: unknown): ReplayResult {
  const w = data as S["ReplayResponse"];
  return { newDeliveryId: w.new_delivery_id, replayJobId: w.replay_job_id };
}

export interface AnalyticsOverview {
  totalEvents: number;
  successRate: number;
  p50LatencyMs: number | null;
  p95LatencyMs: number | null;
  failedLast24h: number;
  endpointsActive: number;
  endpointsDisabled: number;
}

export function toAnalyticsOverview(data: unknown): AnalyticsOverview {
  const w = data as S["AnalyticsOverviewResponse"];
  return {
    totalEvents: w.total_events,
    successRate: w.success_rate,
    p50LatencyMs: w.p50_latency_ms,
    p95LatencyMs: w.p95_latency_ms,
    failedLast24h: w.failed_last_24h,
    endpointsActive: w.endpoints_active,
    endpointsDisabled: w.endpoints_disabled,
  };
}

export interface EndpointAnalytics {
  successRate: number;
  p50LatencyMs: number | null;
  p95LatencyMs: number | null;
  totalDeliveries: number;
  lastFailure: string | null;
  failureReasons: Record<string, number>;
}

export function toEndpointAnalytics(data: unknown): EndpointAnalytics {
  const w = data as S["EndpointAnalyticsResponse"];
  return {
    successRate: w.success_rate,
    p50LatencyMs: w.p50_latency_ms,
    p95LatencyMs: w.p95_latency_ms,
    totalDeliveries: w.total_deliveries,
    lastFailure: w.last_failure,
    failureReasons: w.failure_reasons,
  };
}

export interface AlertRule {
  id: string;
  endpointId: string | null;
  failureThreshold: number;
  windowMinutes: number;
  channel: string;
  destination: string;
  isActive: boolean;
  createdAt: string;
}

function alertRuleFromWire(w: S["AlertRuleResponse"]): AlertRule {
  return {
    id: w.id,
    endpointId: w.endpoint_id,
    failureThreshold: w.failure_threshold,
    windowMinutes: w.window_minutes,
    channel: w.channel,
    destination: w.destination,
    isActive: w.is_active,
    createdAt: w.created_at,
  };
}

export function toAlertRule(data: unknown): AlertRule {
  return alertRuleFromWire(data as S["AlertRuleResponse"]);
}

export function toAlertRuleList(data: unknown): AlertRule[] {
  return (data as S["AlertRuleResponse"][]).map(alertRuleFromWire);
}

export interface AlertNotification {
  id: string;
  alertRuleId: string;
  messageDeliveryId: string | null;
  status: string;
  sentAt: string;
}

function notificationFromWire(
  w: S["AlertNotificationResponse"],
): AlertNotification {
  return {
    id: w.id,
    alertRuleId: w.alert_rule_id,
    messageDeliveryId: w.message_delivery_id,
    status: w.status,
    sentAt: w.sent_at,
  };
}

export function toAlertNotificationList(data: unknown): AlertNotification[] {
  return (data as S["AlertNotificationResponse"][]).map(notificationFromWire);
}

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  tokenType: string;
  expiresIn: number;
}

export function toTokenPair(data: unknown): TokenPair {
  const w = data as S["TokenResponse"];
  return {
    accessToken: w.access_token,
    refreshToken: w.refresh_token,
    tokenType: w.token_type,
    expiresIn: w.expires_in,
  };
}

export interface RegisterResult {
  userId: string;
  workspaceId: string;
}

export function toRegisterResult(data: unknown): RegisterResult {
  const w = data as S["RegisterResponse"];
  return { userId: w.user_id, workspaceId: w.workspace_id };
}
