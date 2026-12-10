import { http, HttpResponse } from "msw";

import type {
  AlertNotificationDto,
  AlertRuleCreateDto,
  AlertRuleUpdateDto,
  AnalyticsOverviewDto,
  DeliveryDto,
  EndpointAnalyticsDto,
  ErrorBodyDto,
  InvitationAcceptedDto,
  InvitationCreatedDto,
  MeResponseDto,
  MemberDto,
  RegisterResponseDto,
  ReplayResponseDto,
  WorkspaceMembershipDto,
} from "@/lib/api/dto";

import { listAlertNotificationRows } from "./fixtures/alert-notifications";
import { createApiKeyRow, listApiKeyRows, revokeApiKeyRow } from "./fixtures/api-keys";
import { appendAuditRow, listAuditRows } from "./fixtures/audit-logs";
import {
  createAlertRuleRow,
  deleteAlertRuleRow,
  findAlertRuleRow,
  listAlertRuleRows,
  updateAlertRuleRow,
} from "./fixtures/alert-rules";
import { attemptFixtures } from "./fixtures/attempts";
import {
  deliveryCreatedAt,
  findDeliveryRow,
  listDeliveryRows,
  replayDeliveryRow,
} from "./fixtures/deliveries";
import {
  createEndpointRow,
  deleteEndpointRow,
  findEndpointRow,
  listEndpointRows,
  updateEndpointRow,
} from "./fixtures/endpoints";
import { sendEventRow } from "./fixtures/events";
import {
  createInvitationRow,
  deleteInvitationRow,
  deleteInvitationsForEmail,
  findInvitationRow,
  findInvitationRowByToken,
  listInvitationRows,
} from "./fixtures/invitations";
import {
  attachMembership,
  createInvitedUser,
  createUser,
  findUser,
  findUserByEmailInsensitive,
  findUserById,
  isRefreshJtiLive,
  issueTokenPair,
  listWorkspaceMembers,
  nowInSeconds,
  readTokenClaims,
  removeMembership,
  revokeEveryRefreshJtiFor,
  revokeRefreshJti,
  roleInWorkspace,
  updateMembershipRole,
  type MockMembership,
  type MockTokenClaims,
} from "./fixtures/users";

/**
 * The one fake source, shared by `next dev`, Storybook and the Vitest node
 * server. Three separate mocks drift; one request-level mock means a story, a
 * test and the running app all observe the same bytes.
 *
 * Handlers return DTOs untouched — validating and mapping to view-models is the
 * app's job, and a mock that pre-digested its payload would hide exactly the
 * step this phase is meant to prove.
 */

/** Leading `*` so a relative request and an absolute `NEXT_PUBLIC_API_BASE_URL` both match. */
const API = "*/api/v1";

function notFound(detail: string): HttpResponse<ErrorBodyDto> {
  return HttpResponse.json({ detail, code: "not_found" } satisfies ErrorBodyDto, { status: 404 });
}

function unprocessable(detail: string): HttpResponse<ErrorBodyDto> {
  return HttpResponse.json({ detail, code: "validation_error" } satisfies ErrorBodyDto, {
    status: 422,
  });
}

/**
 * The contract's `DeliveryStatusFilter` — narrower than the UI's `DeliveryState`,
 * which also has `retrying` and `failed`. FastAPI rejects anything outside this
 * set at the edge, so the mock has to as well: a filter that 200s here and 422s
 * in production is a green test that proves the opposite of what it claims.
 */
const STATUS_FILTER = new Set(["pending", "success", "dead_letter"]);

/** FastAPI parses `endpoint_id` as a UUID at the edge; a malformed one 422s before the route runs. */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Contract `date-time` params: absent is null, unparsable is the 422 FastAPI would send. */
function readInstant(raw: string | null): number | null | "invalid" {
  if (raw === null) return null;
  const ms = Date.parse(raw);
  return Number.isNaN(ms) ? "invalid" : ms;
}

/** Contract bounds from `openapi.json`: integers, `limit` 1–200, `offset` ≥ 0. */
function readBound(
  raw: string | null,
  fallback: number,
  min: number,
  max: number,
): number | "invalid" {
  if (raw === null) return fallback;
  if (!/^\d+$/.test(raw)) return "invalid";
  const value = Number(raw);
  return value < min || value > max ? "invalid" : value;
}

/**
 * The auth half of the mock, and the reason it is worth this much care: the
 * session layer's whole correctness argument — rotation, single-flight, the
 * theft response — is only testable against a backend that actually rotates.
 * Every status and every `code` below is the one `src/presentation/` produces,
 * because `normalizeError` branches on them and a mock that invented a friendlier
 * envelope would turn a green suite into a claim about the mock.
 */

/** The uniform `{detail, code}` body, where `code` is the raised exception's class name. */
function domainError(status: number, detail: string, code: string): HttpResponse<ErrorBodyDto> {
  return HttpResponse.json({ detail, code } satisfies ErrorBodyDto, { status });
}

/**
 * FastAPI validates the body *before* the router runs, so a bad password never
 * reaches the use case: `_validation_handler` joins every pydantic failure into
 * one string (`"body.password: String should have at least 8 characters"`) under
 * the code `ValidationError`. `normalizeError` splits that back apart into field
 * errors, so reproducing the exact format is what makes a mocked 422 land on the
 * input it is about instead of in a form-level banner.
 *
 * The consequence is that the domain's own `WeakPasswordError` and
 * `InvalidEmailError` are unreachable through `/auth/register`: `RegisterRequest`
 * declares `EmailStr` and the *same* `Security.MIN/MAX_PASSWORD_LENGTH` bounds
 * the `Password` value object checks, so the edge always rejects first.
 */
function validationFailure(problems: string[]): HttpResponse<ErrorBodyDto> {
  return domainError(422, problems.join("; "), "ValidationError");
}

const REQUIRED = "Field required";
const NOT_A_STRING = "Input should be a valid string";
const NOT_AN_EMAIL = "value is not a valid email address: An email address must have an @-sign.";

/**
 * A stand-in for `email-validator`, which pydantic's `EmailStr` delegates to. It
 * is deliberately looser than the real thing: the mock's job is to reject what is
 * obviously not an address so the 422 path is exercisable, not to relitigate
 * RFC 5322 in a fixture.
 */
function isEmailAddress(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

interface StringRule {
  min?: number;
  max?: number;
  email?: boolean;
}

/** Pydantic's own messages, verbatim, because `AppError.detail` puts them on screen. */
function stringProblem(value: unknown, loc: string, rule: StringRule = {}): string | null {
  if (value === undefined || value === null) return `${loc}: ${REQUIRED}`;
  if (typeof value !== "string") return `${loc}: ${NOT_A_STRING}`;
  if (rule.email === true && !isEmailAddress(value)) return `${loc}: ${NOT_AN_EMAIL}`;
  if (rule.min !== undefined && value.length < rule.min) {
    const unit = rule.min === 1 ? "character" : "characters";
    return `${loc}: String should have at least ${rule.min} ${unit}`;
  }
  if (rule.max !== undefined && value.length > rule.max) {
    return `${loc}: String should have at most ${rule.max} characters`;
  }
  return null;
}

/** A body that is not an object fails every field check, which is what FastAPI reports too. */
async function readBody(request: Request): Promise<Record<string, unknown>> {
  try {
    const parsed: unknown = await request.json();
    return typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** The read that tells the compiler what `stringProblem` already proved. */
function readString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function isProblem(problem: string | null): problem is string {
  return problem !== null;
}

/**
 * `EndpointCreate` / `EndpointUpdate`, checked the way FastAPI checks them.
 *
 * One function for both because the constraints are identical and only the
 * *presence* rule differs — `EndpointCreate` requires `url` and `event_types`,
 * `EndpointUpdate` requires nothing. Two copies would eventually disagree about
 * the 255-character item limit, which is exactly the sort of drift that makes a
 * green suite a claim about the mock.
 *
 * `additionalProperties: false` is modelled too: both schemas declare it, so a
 * stray key is a 422 rather than a field the server ignores — and the client's
 * outbound Zod parse is the thing that is supposed to catch it first.
 */
const ENDPOINT_KEYS = new Set(["url", "event_types", "secret", "is_active"]);
const MAX_EVENT_TYPES = 100;

function endpointBodyProblems(
  body: Record<string, unknown>,
  { requireAll }: { requireAll: boolean },
): string[] {
  const problems: (string | null)[] = [];

  for (const key of Object.keys(body)) {
    if (!ENDPOINT_KEYS.has(key)) problems.push(`body.${key}: Extra inputs are not permitted`);
  }

  if (requireAll || body.url !== undefined) {
    problems.push(stringProblem(body.url, "body.url", { min: 1, max: 2048 }));
  }

  if (requireAll || body.event_types !== undefined) {
    problems.push(eventTypesProblem(body.event_types));
  }

  // Create-only, and only when given: a blank/absent secret means "generate one".
  if (typeof body.secret === "string") {
    problems.push(stringProblem(body.secret, "body.secret", { min: 16, max: 256 }));
  }

  if (body.is_active !== undefined && body.is_active !== null) {
    if (typeof body.is_active !== "boolean") {
      problems.push("body.is_active: Input should be a valid boolean");
    }
  }

  return problems.filter(isProblem);
}

function eventTypesProblem(value: unknown): string | null {
  if (value === undefined || value === null) return "body.event_types: Field required";
  if (!Array.isArray(value)) return "body.event_types: Input should be a valid list";
  if (value.length > MAX_EVENT_TYPES) {
    return `body.event_types: List should have at most ${MAX_EVENT_TYPES} items after validation, not ${value.length}`;
  }

  for (const [index, item] of value.entries()) {
    const problem = stringProblem(item, `body.event_types.${index}`, { max: 255 });
    if (problem !== null) return problem;
  }

  return null;
}

/**
 * The backend's SSRF refusal, in the sentence its handler produces.
 *
 * Cruder than the real rule on purpose — the backend resolves the host and
 * inspects the address, which is not something a fixture can or should do. What
 * this covers is the set of literals a developer actually types by mistake, and
 * what it *buys* is that the console's 422-onto-the-`url`-field mapping is
 * exercised rather than assumed.
 */
const BLOCKED_URL_MESSAGE =
  "Value error, URL resolves to a private, loopback or link-local address";

const BLOCKED_HOSTS = new Set(["localhost", "127.0.0.1", "0.0.0.0", "::1", "169.254.169.254"]);

function isBlockedUrl(value: string): boolean {
  if (!URL.canParse(value)) return false;

  const { hostname } = new URL(value);
  const host = hostname.replace(/^\[|\]$/g, "");

  if (BLOCKED_HOSTS.has(host)) return true;
  if (host.endsWith(".localhost")) return true;

  return (
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host)
  );
}

/**
 * The analytics rollups, computed from the live delivery store rather than
 * frozen literals — so a test that replays a dead-letter or sends an event
 * watches the overview *move*, which is exactly the reconcile behaviour the
 * live dashboard exists to prove. Semantics mirror the backend's use case:
 * success rate over completed outcomes, percentiles over measured latencies,
 * reasons derived from the last HTTP status.
 */
function measuredLatencies(rows: DeliveryDto[]): number[] {
  return rows
    .map((row) => row.last_latency_ms)
    .filter((latency): latency is number => latency !== null)
    .sort((a, b) => a - b);
}

function nearestRank(sorted: number[], fraction: number): number | null {
  if (sorted.length === 0) return null;
  const rank = Math.min(sorted.length - 1, Math.max(0, Math.ceil(fraction * sorted.length) - 1));
  return sorted[rank] ?? null;
}

function analyticsOverviewBody(): AnalyticsOverviewDto {
  const rows = listDeliveryRows();
  const endpoints = listEndpointRows();
  const completed = rows.filter((row) => row.status === "success" || row.status === "dead_letter");
  const succeeded = completed.filter((row) => row.status === "success");
  const dayAgo = Date.now() - 24 * 60 * 60_000;
  const latencies = measuredLatencies(completed);

  return {
    total_events: new Set(rows.map((row) => row.webhook_message_id)).size,
    success_rate: completed.length === 0 ? 0 : (succeeded.length / completed.length) * 100,
    p50_latency_ms: nearestRank(latencies, 0.5),
    p95_latency_ms: nearestRank(latencies, 0.95),
    failed_last_24h: rows.filter(
      (row) =>
        row.status === "dead_letter" &&
        row.completed_at !== null &&
        Date.parse(row.completed_at) >= dayAgo,
    ).length,
    endpoints_active: endpoints.filter((endpoint) => endpoint.is_active).length,
    endpoints_disabled: endpoints.filter((endpoint) => !endpoint.is_active).length,
  };
}

/**
 * The ANALYTICS reason vocabulary, exactly as the backend's recorder buckets
 * it (`sqlalchemy_message_delivery_repository`): coarse classes, not statuses.
 * Distinct from the live stream's `error` field, which does say "http_500" —
 * two vocabularies for two surfaces, and a mock that blurred them would let a
 * chart legend pass against words production never sends.
 */
function failureReason(row: DeliveryDto): string {
  if (row.last_http_status === null) return "transport_error";
  if (row.last_http_status >= 500) return "5xx";
  if (row.last_http_status >= 400) return "4xx";
  return "other";
}

function endpointAnalyticsBody(endpointId: string): EndpointAnalyticsDto {
  const rows = listDeliveryRows().filter((row) => row.endpoint_id === endpointId);
  const completed = rows.filter((row) => row.status === "success" || row.status === "dead_letter");
  const succeeded = completed.filter((row) => row.status === "success");
  const failures = completed.filter((row) => row.status === "dead_letter");
  const latencies = measuredLatencies(completed);

  const reasons: Record<string, number> = {};
  for (const row of failures) {
    const reason = failureReason(row);
    reasons[reason] = (reasons[reason] ?? 0) + 1;
  }

  const failureTimes = failures
    .map((row) => row.completed_at)
    .filter((at): at is string => at !== null)
    .sort();

  return {
    success_rate: completed.length === 0 ? 0 : (succeeded.length / completed.length) * 100,
    p50_latency_ms: nearestRank(latencies, 0.5),
    p95_latency_ms: nearestRank(latencies, 0.95),
    total_deliveries: rows.length,
    last_failure: failureTimes.at(-1) ?? null,
    failure_reasons: reasons,
  };
}

/**
 * `AlertRuleCreate` / `AlertRuleUpdate`, checked in the backend's two layers
 * and in its order: pydantic first (presence, bounds, `extra="forbid"` → the
 * joined `ValidationError` string), then the domain's own channel/destination
 * rules, which answer with their *exception-class* codes — the codes
 * `lib/api/errors` maps back onto form fields. Collapsing the two layers into
 * one would let the console pass against a friendlier envelope than the one
 * production sends.
 */
const ALERT_RULE_KEYS = new Set([
  "failure_threshold",
  "window_minutes",
  "channel",
  "destination",
  "endpoint_id",
]);
const ALERT_RULE_PATCH_KEYS = new Set([
  "failure_threshold",
  "window_minutes",
  "channel",
  "destination",
  "is_active",
]);

function integerProblem(
  value: unknown,
  loc: string,
  { min, max, required }: { min: number; max: number; required: boolean },
): string | null {
  if (value === undefined || value === null) return required ? `${loc}: ${REQUIRED}` : null;
  if (typeof value !== "number" || !Number.isInteger(value)) {
    return `${loc}: Input should be a valid integer`;
  }
  if (value < min) return `${loc}: Input should be greater than or equal to ${min}`;
  if (value > max) return `${loc}: Input should be less than or equal to ${max}`;
  return null;
}

function alertRuleBodyProblems(
  body: Record<string, unknown>,
  { requireAll }: { requireAll: boolean },
): string[] {
  const allowed = requireAll ? ALERT_RULE_KEYS : ALERT_RULE_PATCH_KEYS;
  const problems: (string | null)[] = [];

  for (const key of Object.keys(body)) {
    if (!allowed.has(key)) problems.push(`body.${key}: Extra inputs are not permitted`);
  }

  problems.push(
    integerProblem(body.failure_threshold, "body.failure_threshold", {
      min: 1,
      max: 100_000,
      required: requireAll,
    }),
    integerProblem(body.window_minutes, "body.window_minutes", {
      min: 1,
      max: 10_080,
      required: requireAll,
    }),
  );

  if (requireAll || (body.channel !== undefined && body.channel !== null)) {
    problems.push(stringProblem(body.channel, "body.channel", { min: 1, max: 32 }));
  }
  if (requireAll || (body.destination !== undefined && body.destination !== null)) {
    problems.push(stringProblem(body.destination, "body.destination", { min: 1, max: 320 }));
  }
  if (requireAll && body.endpoint_id !== undefined && body.endpoint_id !== null) {
    if (typeof body.endpoint_id !== "string" || !UUID_RE.test(body.endpoint_id)) {
      problems.push("body.endpoint_id: Input should be a valid UUID");
    }
  }
  if (!requireAll && body.is_active !== undefined && body.is_active !== null) {
    if (typeof body.is_active !== "boolean") {
      problems.push("body.is_active: Input should be a valid boolean");
    }
  }

  return problems.filter(isProblem);
}

/**
 * The domain's second layer. Only "email" exists in the MVP's `AlertChannel`
 * enum, and the destination must read as an address — both answered with the
 * exception-class code, not a pydantic loc-list.
 */
function alertDomainFailure(body: Record<string, unknown>): HttpResponse<ErrorBodyDto> | null {
  if (typeof body.channel === "string" && body.channel !== "email") {
    return domainError(
      422,
      `Unsupported alert channel: ${body.channel}`,
      "InvalidAlertChannelError",
    );
  }
  if (typeof body.destination === "string" && !isEmailAddress(body.destination)) {
    return domainError(
      422,
      "Destination must be a valid email address",
      "InvalidAlertDestinationError",
    );
  }
  return null;
}

type RefreshClaims =
  { ok: true; claims: MockTokenClaims } | { ok: false; failure: HttpResponse<ErrorBodyDto> };

/**
 * Decode, then check the type, then consult the store — the order
 * `AuthUseCases.refresh` and `.logout` share. It matters: a token that is
 * expired *and* revoked reports as expired, because `TokenService.decode` raises
 * before the store is ever asked.
 */
function readRefreshClaims(token: string): RefreshClaims {
  const claims = readTokenClaims(token);
  if (claims === null) {
    return { ok: false, failure: domainError(401, "Invalid token", "InvalidTokenError") };
  }
  if (claims.expiresAt <= nowInSeconds()) {
    return { ok: false, failure: domainError(401, "Token has expired", "ExpiredTokenError") };
  }
  if (claims.tokenType !== "refresh") {
    return {
      ok: false,
      failure: domainError(401, "Expected a refresh token", "InvalidTokenError"),
    };
  }
  return { ok: true, claims };
}

/**
 * The bearer, checked the way `_jwt_only_user` checks it.
 *
 * The order is the backend's and it is observable: `TokenService.decode` raises
 * before anything looks at the token's `type`, so a token that is both expired
 * and of the wrong type reports as expired. The `Bearer ` prefix is matched
 * case-insensitively because the HTTP scheme token is, and a client that sent
 * `bearer …` would otherwise get a 401 the real API does not send.
 *
 * A **refresh** token presented here is rejected, and that case is worth having:
 * the two tokens are interchangeable strings to anything that does not read
 * `type`, so a route that accepted either would hand a fifteen-minute credential
 * the reach of a seven-day one.
 */
function readBearer(request: Request): MockTokenClaims | HttpResponse<ErrorBodyDto> {
  const header = request.headers.get("authorization");
  const token = /^bearer\s+(.+)$/i.exec(header ?? "")?.[1];

  if (token === undefined) {
    // `http_401` and not a domain code: the caller never got as far as the route,
    // so this is FastAPI's own security dependency answering.
    return HttpResponse.json({ detail: "Not authenticated", code: "http_401" } as ErrorBodyDto, {
      status: 401,
      headers: { "www-authenticate": "Bearer" },
    });
  }

  const claims = readTokenClaims(token);
  if (claims === null) return domainError(401, "Invalid token", "InvalidTokenError");
  if (claims.expiresAt <= nowInSeconds()) {
    return domainError(401, "Token has expired", "ExpiredTokenError");
  }
  if (claims.tokenType !== "access") {
    return domainError(401, "Expected an access token", "InvalidTokenError");
  }

  return claims;
}

function isFailure<T>(value: T | HttpResponse<ErrorBodyDto>): value is HttpResponse<ErrorBodyDto> {
  return value instanceof HttpResponse;
}

/**
 * Phase 6's role model, and the first time the mock has one at all: the
 * management routes answer differently to an owner, an admin, a member and a
 * viewer, so "which membership is calling" stops being simulation detail and
 * becomes the thing under test. The vocabulary and its ordering are the
 * backend's `Role` enum verbatim — `viewer < member < admin < owner` — and
 * every gate in this phase is an admin floor, so the rank collapses to one
 * predicate rather than a lattice the mock does not need.
 */
const ROLE_VALUES = new Set(["owner", "admin", "member", "viewer"]);

/** Pydantic's enum rejection for `Role`, in the member-declaration order it reports. */
const ROLE_ENUM_MESSAGE = "Input should be 'owner', 'admin', 'member' or 'viewer'";

function roleProblem(value: unknown, loc: string): string | null {
  if (value === undefined || value === null) return `${loc}: ${REQUIRED}`;
  if (typeof value !== "string" || !ROLE_VALUES.has(value)) return `${loc}: ${ROLE_ENUM_MESSAGE}`;
  return null;
}

function isAdminOrAbove(role: string): boolean {
  return role === "admin" || role === "owner";
}

interface WorkspaceCaller {
  readonly claims: MockTokenClaims;
  readonly role: string;
}

/**
 * `require_workspace_role`'s first two steps: bearer, then membership in the
 * *path* workspace. The order is observable and deliberate — a non-member gets
 * 404 `"Workspace not found"`, never 403, because a caller outside the
 * workspace must not learn that it exists (the same anti-enumeration rule the
 * resource lookups follow). 403 is reserved for a verified member whose role
 * is too low, which is the next helper's job.
 *
 * The API-key rejection (403 `"This action requires a user (JWT); API keys are
 * not permitted"`) is not modelled, for the replay handler's reason: the
 * browser session is always a JWT, so the status is unreachable from here — a
 * test that wants it overrides the handler.
 */
function requireWorkspaceMember(
  request: Request,
  workspaceId: string,
): WorkspaceCaller | HttpResponse<ErrorBodyDto> {
  const claims = readBearer(request);
  if (isFailure(claims)) return claims;

  const role = roleInWorkspace(claims.userId, workspaceId);
  if (role === null) return domainError(404, "Workspace not found", "NotAMemberError");

  return { claims, role };
}

/**
 * The full 401 → 404 → 403 chain the members, invitations and audit routes
 * share. Every Phase 6 management gate is `require_workspace_role(Role.ADMIN)`,
 * so the floor is baked in rather than parameterised — a second level would be
 * the mock speculating about routes that do not exist.
 */
function requireWorkspaceRole(
  request: Request,
  workspaceId: string,
): WorkspaceCaller | HttpResponse<ErrorBodyDto> {
  const caller = requireWorkspaceMember(request, workspaceId);
  if (isFailure(caller)) return caller;

  if (!isAdminOrAbove(caller.role)) {
    return domainError(
      403,
      "This action requires the 'admin' role or higher",
      "InsufficientRoleError",
    );
  }

  return caller;
}

interface HeaderScopedCaller {
  readonly claims: MockTokenClaims;
  readonly workspaceId: string;
  readonly role: string;
}

/**
 * `get_current_workspace`, for the api-keys routes — the one Phase 6 resource
 * scoped by the `X-Workspace-Id` **header** rather than the path. The backend's
 * resolution (auth.py `_resolve_membership`), kept exactly: header names a
 * workspace → the caller must be a member of it (404 otherwise, same
 * anti-enumeration 404 as above); no header and one membership → that
 * membership; no header and several → 400, because guessing between them would
 * scope a write to a workspace the caller never chose; no header and none →
 * the NotAMemberError 404 again. The 400 is FastAPI's own `HTTPException`,
 * hence `http_400` and not an exception-class code.
 */
function resolveHeaderWorkspace(request: Request): HeaderScopedCaller | HttpResponse<ErrorBodyDto> {
  const claims = readBearer(request);
  if (isFailure(claims)) return claims;

  // No user-existence gate, faithfully: the backend's bearer path never looks
  // the subject up (`_resolve_membership` queries memberships only), so a
  // token that outlived its user is simply a caller with zero memberships and
  // falls into the 404s below — not the 401 `/auth/me`'s use case raises.
  const memberships = findUserById(claims.userId)?.workspaces ?? [];

  const header = request.headers.get("x-workspace-id");
  if (header !== null) {
    const membership = memberships.find((entry) => entry.workspaceId === header);
    if (membership === undefined) {
      return domainError(404, "Workspace not found", "NotAMemberError");
    }
    return { claims, workspaceId: header, role: membership.role };
  }

  const [only] = memberships;
  if (memberships.length === 1 && only !== undefined) {
    return { claims, workspaceId: only.workspaceId, role: only.role };
  }

  if (memberships.length > 1) {
    return HttpResponse.json(
      {
        detail: "You belong to multiple workspaces; set the X-Workspace-Id header",
        code: "http_400",
      } satisfies ErrorBodyDto,
      { status: 400 },
    );
  }

  // Zero memberships and no header: `_resolve_membership` answers the same
  // NotAMemberError 404 as an unknown workspace — anti-enumeration again.
  return domainError(404, "Workspace not found", "NotAMemberError");
}

/**
 * The wire shape of a member row. `created_at` is the membership's join date —
 * the pair's timestamp, not the user's — which is why the store hands back the
 * membership rather than making the handler re-derive it.
 */
function memberBody(workspaceId: string, userId: string, membership: MockMembership): MemberDto {
  return {
    workspace_id: workspaceId,
    user_id: userId,
    role: membership.role,
    created_at: membership.joinedAt,
  } satisfies MemberDto;
}

export const handlers = [
  http.get(`${API}/deliveries`, ({ request }) => {
    const params = new URL(request.url).searchParams;
    const status = params.get("status");
    const endpointId = params.get("endpoint_id");

    const limit = readBound(params.get("limit"), 50, 1, 200);
    if (limit === "invalid") return unprocessable("limit must be an integer between 1 and 200.");
    const offset = readBound(params.get("offset"), 0, 0, Number.MAX_SAFE_INTEGER);
    if (offset === "invalid") return unprocessable("offset must be an integer of at least 0.");

    if (status !== null && !STATUS_FILTER.has(status)) {
      return unprocessable("Input should be 'pending', 'success' or 'dead_letter'.");
    }
    if (endpointId !== null && !UUID_RE.test(endpointId)) {
      return unprocessable("Input should be a valid UUID.");
    }
    const since = readInstant(params.get("since"));
    if (since === "invalid") return unprocessable("Input should be a valid datetime.");
    const until = readInstant(params.get("until"));
    if (until === "invalid") return unprocessable("Input should be a valid datetime.");

    let rows: DeliveryDto[] = listDeliveryRows();
    if (status !== null) rows = rows.filter((row) => row.status === status);
    if (endpointId !== null) rows = rows.filter((row) => row.endpoint_id === endpointId);
    // Bounds match the repository: `since` inclusive, `until` exclusive, both on
    // the joined *event*'s created_at (the delivery row carries no timestamp).
    if (since !== null) {
      rows = rows.filter((row) => Date.parse(deliveryCreatedAt(row.id) ?? "") >= since);
    }
    if (until !== null) {
      rows = rows.filter((row) => Date.parse(deliveryCreatedAt(row.id) ?? "") < until);
    }
    rows = rows.slice(offset, offset + limit);

    return HttpResponse.json(rows);
  }),

  http.get(`${API}/deliveries/:deliveryId`, ({ params }) => {
    const delivery = findDeliveryRow(String(params.deliveryId));
    return delivery ? HttpResponse.json(delivery) : notFound("Delivery not found.");
  }),

  http.get(`${API}/deliveries/:deliveryId/attempts`, ({ params }) => {
    const deliveryId = String(params.deliveryId);
    if (findDeliveryRow(deliveryId) === null) {
      return notFound("Delivery not found.");
    }
    // A delivery that has not been dispatched yet has no attempts, not a 404.
    return HttpResponse.json(attemptFixtures[deliveryId] ?? []);
  }),

  http.post(`${API}/deliveries/:deliveryId/replay`, ({ params }) => {
    const result = replayDeliveryRow(String(params.deliveryId));

    // 404 for foreign-or-missing, 409 for a row that still has retries ahead of
    // it — the two sentences the replay dialog has to render distinctly. The
    // JWT-only 403 is not modelled: the browser session is always a JWT, so the
    // API-key rejection is unreachable from here; a test that wants the 403
    // overrides this handler.
    if (result.outcome === "not_found") return notFound("Delivery not found.");
    if (result.outcome === "not_replayable") {
      return domainError(
        409,
        "Only failed or dead-letter deliveries can be replayed",
        "DeliveryNotReplayableError",
      );
    }

    return HttpResponse.json(
      {
        new_delivery_id: result.newDeliveryId,
        replay_job_id: crypto.randomUUID(),
      } satisfies ReplayResponseDto,
      { status: 202 },
    );
  }),

  http.get(`${API}/analytics/overview`, () => HttpResponse.json(analyticsOverviewBody())),

  http.get(`${API}/analytics/endpoints/:endpointId`, ({ params }) => {
    const endpointId = String(params.endpointId);
    if (!UUID_RE.test(endpointId)) return unprocessable("Input should be a valid UUID.");
    // Foreign and missing collapse to 404, as everywhere: analytics must not be
    // an enumeration oracle for endpoint ids.
    if (findEndpointRow(endpointId) === null) return notFound("Endpoint not found.");
    return HttpResponse.json(endpointAnalyticsBody(endpointId));
  }),

  http.get(`${API}/alert-rules`, () => HttpResponse.json(listAlertRuleRows())),

  http.get(`${API}/alert-rules/:alertRuleId`, ({ params }) => {
    const rule = findAlertRuleRow(String(params.alertRuleId));
    return rule ? HttpResponse.json(rule) : notFound("Alert rule not found.");
  }),

  http.post(`${API}/alert-rules`, async ({ request }) => {
    const body = await readBody(request);

    const problems = alertRuleBodyProblems(body, { requireAll: true });
    if (problems.length > 0) return validationFailure(problems);

    const domainFailure = alertDomainFailure(body);
    if (domainFailure !== null) return domainFailure;

    // The backend's layering, preserved: channel/destination 422s fire first,
    // then `AlertRuleUseCases.create` verifies a non-null scope targets an
    // owned, existing endpoint — missing and foreign both answer 404
    // (anti-enumeration), which the create form must surface as more than a
    // silent success.
    if (typeof body.endpoint_id === "string" && findEndpointRow(body.endpoint_id) === null) {
      return notFound("Endpoint not found.");
    }

    return HttpResponse.json(createAlertRuleRow(body as unknown as AlertRuleCreateDto), {
      status: 201,
    });
  }),

  http.patch(`${API}/alert-rules/:alertRuleId`, async ({ request, params }) => {
    const body = await readBody(request);

    const problems = alertRuleBodyProblems(body, { requireAll: false });
    if (problems.length > 0) return validationFailure(problems);

    // Existence before domain validation — `AlertRuleUseCases.update` fetches
    // the owned rule first, so a stale edit of a deleted rule answers 404 even
    // when the patch also carries a bad destination. A mock that validated
    // first would teach the stale-edit path the opposite outcome.
    if (findAlertRuleRow(String(params.alertRuleId)) === null) {
      return notFound("Alert rule not found.");
    }

    const domainFailure = alertDomainFailure(body);
    if (domainFailure !== null) return domainFailure;

    const updated = updateAlertRuleRow(
      String(params.alertRuleId),
      body as unknown as AlertRuleUpdateDto,
    );
    return updated ? HttpResponse.json(updated) : notFound("Alert rule not found.");
  }),

  http.delete(`${API}/alert-rules/:alertRuleId`, ({ params }) => {
    // Unlike the endpoint delete, the contract declares a 404 here — the rule's
    // absence is reported, not absorbed.
    return deleteAlertRuleRow(String(params.alertRuleId))
      ? new HttpResponse(null, { status: 204 })
      : notFound("Alert rule not found.");
  }),

  http.get(`${API}/alert-notifications`, ({ request }) => {
    const params = new URL(request.url).searchParams;

    const limit = readBound(params.get("limit"), 50, 1, 200);
    if (limit === "invalid") return unprocessable("limit must be an integer between 1 and 200.");
    const offset = readBound(params.get("offset"), 0, 0, Number.MAX_SAFE_INTEGER);
    if (offset === "invalid") return unprocessable("offset must be an integer of at least 0.");

    const rows: AlertNotificationDto[] = listAlertNotificationRows();
    return HttpResponse.json(rows.slice(offset, offset + limit));
  }),

  http.get(`${API}/endpoints`, () => HttpResponse.json(listEndpointRows())),

  http.get(`${API}/endpoints/:endpointId`, ({ params }) => {
    const endpoint = findEndpointRow(String(params.endpointId));
    // 404 rather than 403 for a foreign id — the backend does the same, so that
    // a caller cannot enumerate other workspaces' endpoints by status code.
    return endpoint ? HttpResponse.json(endpoint) : notFound("Endpoint not found.");
  }),

  http.post(`${API}/endpoints`, async ({ request }) => {
    const body = await readBody(request);

    const problems = endpointBodyProblems(body, { requireAll: true });
    if (problems.length > 0) return validationFailure(problems);

    /**
     * The SSRF rule, modelled — because the console's whole `SsrfHint` story is
     * "the server is the authority and it answers 422". A mock that accepted
     * `http://localhost` would let that mapping ship untested.
     *
     * Deliberately cruder than the backend's, which resolves DNS and checks the
     * resulting address: this matches the literal hosts a developer actually
     * types by mistake.
     */
    const url = readString(body.url);
    if (isBlockedUrl(url)) {
      return validationFailure([`body.url: ${BLOCKED_URL_MESSAGE}`]);
    }

    return HttpResponse.json(
      createEndpointRow({
        url,
        event_types: (body.event_types as string[]) ?? [],
        secret: typeof body.secret === "string" ? body.secret : null,
      }),
      { status: 201 },
    );
  }),

  http.patch(`${API}/endpoints/:endpointId`, async ({ request, params }) => {
    const body = await readBody(request);

    const problems = endpointBodyProblems(body, { requireAll: false });
    if (problems.length > 0) return validationFailure(problems);

    if (typeof body.url === "string" && isBlockedUrl(body.url)) {
      return validationFailure([`body.url: ${BLOCKED_URL_MESSAGE}`]);
    }

    const updated = updateEndpointRow(String(params.endpointId), {
      ...(body.url === undefined ? null : { url: body.url as string }),
      ...(body.event_types === undefined ? null : { event_types: body.event_types as string[] }),
      ...(body.is_active === undefined ? null : { is_active: body.is_active as boolean }),
    });

    return updated ? HttpResponse.json(updated) : notFound("Endpoint not found.");
  }),

  http.delete(`${API}/endpoints/:endpointId`, ({ params }) => {
    // 204 whether or not the row was there: deleting an endpoint that is already
    // gone is the intended outcome of the request, not a failure, and the
    // backend's use case is idempotent for the same reason.
    deleteEndpointRow(String(params.endpointId));
    return new HttpResponse(null, { status: 204 });
  }),

  http.post(`${API}/events/send`, async ({ request }) => {
    const body = await readBody(request);

    const problems = [
      stringProblem(body.event_type, "body.event_type", { min: 1, max: 255 }),
      body.idempotency_key === undefined || body.idempotency_key === null
        ? null
        : stringProblem(body.idempotency_key, "body.idempotency_key", { min: 1, max: 255 }),
      // `payload` is an object with free values; an array or a scalar is the
      // 422 FastAPI raises before the route runs.
      typeof body.payload === "object" && body.payload !== null && !Array.isArray(body.payload)
        ? null
        : "body.payload: Input should be a valid dictionary",
    ].filter(isProblem);
    if (problems.length > 0) return validationFailure(problems);

    const key =
      typeof body.idempotency_key === "string" && body.idempotency_key.length > 0
        ? body.idempotency_key
        : null;

    const { body: response, status } = sendEventRow(readString(body.event_type), key);

    return HttpResponse.json(response, { status });
  }),

  /**
   * ─── Phase 6: members ─────────────────────────────────────────────────────
   *
   * Path-scoped (`/workspaces/{workspace_id}/…`) and admin-gated. Every check
   * runs in the backend's order — auth 401 → membership 404 → role 403 → edge
   * 422 → existence 404 → domain 409 — because the order is observable: a
   * viewer PATCHing a nonsense role gets the 403, not the 422, and a mock that
   * validated first would teach the console the opposite.
   */

  http.get(`${API}/workspaces/:workspaceId/members`, ({ request, params }) => {
    const workspaceId = String(params.workspaceId);
    const caller = requireWorkspaceRole(request, workspaceId);
    if (isFailure(caller)) return caller;

    return HttpResponse.json(
      listWorkspaceMembers(workspaceId).map(({ user, membership }) =>
        memberBody(workspaceId, user.userId, membership),
      ),
    );
  }),

  http.patch(`${API}/workspaces/:workspaceId/members/:userId`, async ({ request, params }) => {
    const workspaceId = String(params.workspaceId);
    const caller = requireWorkspaceRole(request, workspaceId);
    if (isFailure(caller)) return caller;

    const body = await readBody(request);
    const problem = roleProblem(body.role, "body.role");
    if (problem !== null) return validationFailure([problem]);

    const targetId = String(params.userId);
    const currentRole = roleInWorkspace(targetId, workspaceId);
    if (currentRole === null) {
      return domainError(404, "Workspace member not found", "WorkspaceMemberNotFoundError");
    }

    // The single-owner invariant, both halves, in the use case's order: the
    // owner is untouchable first (even by a body that also says "owner"), and
    // *granting* owner is refused second — ownership transfer is a separate
    // action the API deliberately does not have.
    if (currentRole === "owner") {
      return domainError(
        409,
        "The workspace owner cannot be removed, demoted, or reassigned",
        "CannotRemoveOwnerError",
      );
    }

    const nextRole = readString(body.role);
    if (nextRole === "owner") {
      return domainError(
        409,
        "The owner role cannot be assigned via a role change",
        "CannotRemoveOwnerError",
      );
    }

    const updated = updateMembershipRole(targetId, workspaceId, nextRole);
    if (updated === null) {
      return domainError(404, "Workspace member not found", "WorkspaceMemberNotFoundError");
    }

    appendAuditRow({
      workspaceId,
      actorUserId: caller.claims.userId,
      action: "member.role_changed",
      // "workspace_member", verbatim from the backend's use case — a filter
      // chip built against this vocabulary must find production rows too.
      resourceType: "workspace_member",
      resourceId: targetId,
      metadata: { old_role: currentRole, new_role: nextRole },
    });

    return HttpResponse.json(memberBody(workspaceId, targetId, updated));
  }),

  http.delete(`${API}/workspaces/:workspaceId/members/:userId`, ({ request, params }) => {
    const workspaceId = String(params.workspaceId);
    const caller = requireWorkspaceRole(request, workspaceId);
    if (isFailure(caller)) return caller;

    const targetId = String(params.userId);
    const currentRole = roleInWorkspace(targetId, workspaceId);
    if (currentRole === null) {
      return domainError(404, "Workspace member not found", "WorkspaceMemberNotFoundError");
    }
    if (currentRole === "owner") {
      return domainError(
        409,
        "The workspace owner cannot be removed, demoted, or reassigned",
        "CannotRemoveOwnerError",
      );
    }

    // No self-guard, faithfully: an admin CAN remove themselves — the backend
    // has no check, and a mock that invented one would hide the "you removed
    // your own access" surprise the console has to handle.
    const target = findUserById(targetId);
    removeMembership(targetId, workspaceId);

    appendAuditRow({
      workspaceId,
      actorUserId: caller.claims.userId,
      action: "member.removed",
      resourceType: "workspace_member",
      resourceId: targetId,
      metadata: { role: currentRole },
    });

    // The cascade: the removed user's pending invitations die with the
    // membership, or a still-valid emailed link would let them rejoin within
    // the 72-hour window. Each deletion is audited as its own revocation.
    if (target !== null) {
      for (const invitation of deleteInvitationsForEmail(workspaceId, target.email)) {
        appendAuditRow({
          workspaceId,
          actorUserId: caller.claims.userId,
          action: "invitation.revoked",
          resourceType: "invitation",
          resourceId: invitation.id,
          metadata: { email: invitation.email, reason: "member_removed" },
        });
      }
    }

    return new HttpResponse(null, { status: 204 });
  }),

  /**
   * ─── Phase 6: invitations ─────────────────────────────────────────────────
   *
   * The workspace-scoped routes share the members' gate; `/invitations/accept`
   * is deliberately public — identity comes from the invitation's stored
   * email, never from a session, and the response mints no tokens.
   */

  http.get(`${API}/workspaces/:workspaceId/invitations`, ({ request, params }) => {
    const workspaceId = String(params.workspaceId);
    const caller = requireWorkspaceRole(request, workspaceId);
    if (isFailure(caller)) return caller;

    // Expired rows included: there is no status column, and the list is where
    // the console computes "expired" from `expires_at` for itself.
    return HttpResponse.json(listInvitationRows(workspaceId));
  }),

  http.post(`${API}/workspaces/:workspaceId/invitations`, async ({ request, params }) => {
    const workspaceId = String(params.workspaceId);
    const caller = requireWorkspaceRole(request, workspaceId);
    if (isFailure(caller)) return caller;

    const body = await readBody(request);
    const problems = [
      stringProblem(body.email, "body.email", { email: true, max: 320 }),
      roleProblem(body.role, "body.role"),
    ].filter(isProblem);
    if (problems.length > 0) return validationFailure(problems);

    if (body.role === "owner") {
      return domainError(
        409,
        "Members cannot be invited as the workspace owner",
        "CannotRemoveOwnerError",
      );
    }

    // No duplicate check, faithfully: two invites for one address are two
    // rows, and inviting an existing member succeeds (accept no-ops later).
    const invitation = createInvitationRow(
      workspaceId,
      readString(body.email),
      readString(body.role),
    );

    appendAuditRow({
      workspaceId,
      actorUserId: caller.claims.userId,
      action: "invitation.created",
      resourceType: "invitation",
      resourceId: invitation.id,
      metadata: { email: invitation.email, role: invitation.role },
    });

    // The raw token is NOT here, and must never be: it travels by email only.
    // Specs that need it derive it — see the fixture's token convention.
    return HttpResponse.json(
      {
        invitation_id: invitation.id,
        email: invitation.email,
        role: invitation.role,
        expires_at: invitation.expires_at,
      } satisfies InvitationCreatedDto,
      { status: 201 },
    );
  }),

  http.delete(`${API}/workspaces/:workspaceId/invitations/:invitationId`, ({ request, params }) => {
    const workspaceId = String(params.workspaceId);
    const caller = requireWorkspaceRole(request, workspaceId);
    if (isFailure(caller)) return caller;

    // Foreign and missing both 404, as everywhere — and the delete is hard:
    // no status column, so the audit row below is the durable record.
    const invitation = findInvitationRow(workspaceId, String(params.invitationId));
    if (invitation === null) {
      return domainError(404, "Invitation not found", "InvitationNotFoundError");
    }

    deleteInvitationRow(invitation.id);
    appendAuditRow({
      workspaceId,
      actorUserId: caller.claims.userId,
      action: "invitation.revoked",
      resourceType: "invitation",
      resourceId: invitation.id,
      metadata: { email: invitation.email },
    });

    return new HttpResponse(null, { status: 204 });
  }),

  http.post(`${API}/invitations/accept`, async ({ request }) => {
    // No auth check at all, deliberately: the invitee has no account yet in
    // the very case this route exists for. A signed-in session is irrelevant —
    // there is no "wrong account" error because nothing compares the caller to
    // the invite's email.
    const body = await readBody(request);
    const problems = [
      stringProblem(body.token, "body.token", { min: 1 }),
      body.password === undefined || body.password === null || typeof body.password === "string"
        ? null
        : `body.password: ${NOT_A_STRING}`,
    ].filter(isProblem);
    if (problems.length > 0) return validationFailure(problems);

    // Unknown and revoked are indistinguishable — a revoked row was hard
    // deleted, so its token simply no longer resolves.
    const invitation = findInvitationRowByToken(readString(body.token));
    if (invitation === null) {
      return domainError(404, "Invitation not found", "InvitationNotFoundError");
    }

    // `now >= expires_at`, the entity's own boundary — and 410 rather than
    // 404: the invitation existed, it is just no longer usable, and the accept
    // page renders the two sentences differently.
    if (Date.now() >= Date.parse(invitation.expires_at)) {
      return domainError(
        410,
        `Invitation ${invitation.id} expired at ${invitation.expires_at}`,
        "InvitationExpiredError",
      );
    }

    const existing = findUserByEmailInsensitive(invitation.email);
    let userId: string;
    let role: string;

    if (existing !== null) {
      // An existing account: the password field is ignored *entirely* — not
      // verified, not stored. Identity is the invite's email, and the invitee
      // proves it at login, not here.
      userId = existing.userId;
      const currentRole = roleInWorkspace(existing.userId, invitation.workspace_id);

      if (currentRole !== null) {
        // Already a member — the idempotent no-op. The CURRENT role answers,
        // never the invite's: a second accept must not silently downgrade.
        // No audit row either; nothing changed.
        role = currentRole;
      } else {
        attachMembership(existing.userId, invitation.workspace_id, invitation.role);
        role = invitation.role;
        appendAuditRow({
          workspaceId: invitation.workspace_id,
          // The accepting user, not an admin: accept is the one audited action
          // whose actor arrives with no session at all.
          actorUserId: existing.userId,
          action: "invitation.accepted",
          // "workspace_member": the accepted row is about the membership that
          // now exists, not the invitation that led to it (backend verbatim).
          resourceType: "workspace_member",
          resourceId: existing.userId,
          metadata: { invitation_id: invitation.id, role: invitation.role },
        });
      }
    } else {
      // A brand-new invitee: the password is required because an account is
      // about to exist, and these are the domain `Password` value object's own
      // sentences — `WeakPasswordError`, not a pydantic loc-list, because the
      // edge schema allows null and the *use case* is what refuses it.
      const password = typeof body.password === "string" ? body.password : "";
      if (password.length === 0) {
        return domainError(
          422,
          "A password is required to create your account",
          "WeakPasswordError",
        );
      }
      if (password.length < 8) {
        return domainError(422, "Password must be at least 8 characters", "WeakPasswordError");
      }
      if (password.length > 128) {
        return domainError(422, "Password must be at most 128 characters", "WeakPasswordError");
      }

      const created = createInvitedUser(
        invitation.email,
        password,
        invitation.workspace_id,
        invitation.role,
      );
      userId = created.userId;
      role = invitation.role;

      appendAuditRow({
        workspaceId: invitation.workspace_id,
        actorUserId: created.userId,
        action: "invitation.accepted",
        resourceType: "workspace_member",
        resourceId: created.userId,
        metadata: { invitation_id: invitation.id, role: invitation.role },
      });
    }

    // The row survives redemption, faithfully: the backend keeps it and lets
    // the member unique-key make double-accepts idempotent, so a second click
    // on the same emailed link is a clean 200 with the current role — never a
    // 404. Only an admin's revoke (or the removal cascade) deletes rows.

    // No tokens, deliberately — the accept page's next step is the login form.
    return HttpResponse.json({
      workspace_id: invitation.workspace_id,
      user_id: userId,
      role,
    } satisfies InvitationAcceptedDto);
  }),

  /**
   * ─── Phase 6: audit logs ──────────────────────────────────────────────────
   */

  http.get(`${API}/workspaces/:workspaceId/audit-logs`, ({ request, params }) => {
    const workspaceId = String(params.workspaceId);
    const caller = requireWorkspaceRole(request, workspaceId);
    if (isFailure(caller)) return caller;

    const query = new URL(request.url).searchParams;

    const limit = readBound(query.get("limit"), 50, 1, 200);
    if (limit === "invalid") return unprocessable("limit must be an integer between 1 and 200.");
    const offset = readBound(query.get("offset"), 0, 0, Number.MAX_SAFE_INTEGER);
    if (offset === "invalid") return unprocessable("offset must be an integer of at least 0.");
    const since = readInstant(query.get("since"));
    if (since === "invalid") return unprocessable("Input should be a valid datetime.");
    const until = readInstant(query.get("until"));
    if (until === "invalid") return unprocessable("Input should be a valid datetime.");

    return HttpResponse.json(
      listAuditRows(workspaceId, {
        action: query.get("action"),
        resourceType: query.get("resource_type"),
        since,
        until,
        limit,
        offset,
      }),
    );
  }),

  /**
   * ─── Phase 6: API keys ────────────────────────────────────────────────────
   *
   * Header-scoped, unlike everything above: the workspace comes from
   * `X-Workspace-Id` (or the caller's single membership), never the path. The
   * split is the backend's — members/invitations/audit ignore the header, api
   * keys ignore the path. GET takes any role; the writes are admin-floored for
   * JWT callers. (An API-key credential also passes the write gate in
   * production — data plane keeps its capability — but the browser session is
   * always a JWT, so that path is a per-test override, not a default handler.)
   */

  http.get(`${API}/api-keys`, ({ request }) => {
    const caller = resolveHeaderWorkspace(request);
    if (isFailure(caller)) return caller;

    // Any authenticated member, any role: the list never contains a secret,
    // so there is nothing here a viewer must not see.
    return HttpResponse.json(listApiKeyRows(caller.workspaceId));
  }),

  http.post(`${API}/api-keys`, async ({ request }) => {
    const caller = resolveHeaderWorkspace(request);
    if (isFailure(caller)) return caller;

    if (!isAdminOrAbove(caller.role)) {
      return domainError(
        403,
        "This action requires the 'admin' role or higher",
        "InsufficientRoleError",
      );
    }

    const body = await readBody(request);
    const problems = [
      stringProblem(body.name, "body.name", { min: 1, max: 255 }),
      body.expires_at === undefined || body.expires_at === null
        ? null
        : typeof body.expires_at !== "string" || Number.isNaN(Date.parse(body.expires_at))
          ? "body.expires_at: Input should be a valid datetime"
          : null,
    ].filter(isProblem);
    if (problems.length > 0) return validationFailure(problems);

    // No name-uniqueness rule, faithfully: two keys called "CI" are two keys,
    // and a mock that 409ed would teach the form an error the API never sends.
    const expiresAt = typeof body.expires_at === "string" ? body.expires_at : null;
    return HttpResponse.json(
      createApiKeyRow(caller.workspaceId, readString(body.name), expiresAt),
      {
        status: 201,
      },
    );
  }),

  http.delete(`${API}/api-keys/:apiKeyId`, ({ request, params }) => {
    const caller = resolveHeaderWorkspace(request);
    if (isFailure(caller)) return caller;

    if (!isAdminOrAbove(caller.role)) {
      return domainError(
        403,
        "This action requires the 'admin' role or higher",
        "InsufficientRoleError",
      );
    }

    // Soft revoke — the row stays listed with `is_active: false`. Foreign and
    // missing ids both 404, so key ids cannot be probed across workspaces.
    return revokeApiKeyRow(caller.workspaceId, String(params.apiKeyId))
      ? new HttpResponse(null, { status: 204 })
      : domainError(404, "API key not found", "ApiKeyNotFoundError");
  }),

  http.post(`${API}/auth/register`, async ({ request }) => {
    const body = await readBody(request);

    const problems = [
      stringProblem(body.email, "body.email", { email: true }),
      stringProblem(body.password, "body.password", { min: 8, max: 128 }),
      stringProblem(body.workspace_name, "body.workspace_name", { min: 1, max: 255 }),
    ].filter(isProblem);
    if (problems.length > 0) return validationFailure(problems);

    const email = readString(body.email);
    if (findUser(email) !== null) {
      // A real, user-fixable outcome rather than a server fault — which is why
      // `AppError` has a `conflict` kind at all, and why the register form has to
      // render this one on the email field rather than in a banner.
      return domainError(409, `User with email ${email} already exists`, "UserAlreadyExistsError");
    }

    const user = createUser(email, readString(body.password), readString(body.workspace_name));

    // 201, and no tokens: `RegisterResponse` carries only the two ids. Everything
    // downstream — the chained login in the BFF route, the fact that the
    // workspace id is knowable *here and nowhere else* — follows from that.
    return HttpResponse.json(
      { user_id: user.userId, workspace_id: user.workspaceId } satisfies RegisterResponseDto,
      { status: 201 },
    );
  }),

  http.post(`${API}/auth/login`, async ({ request }) => {
    const body = await readBody(request);

    const problems = [
      stringProblem(body.email, "body.email", { email: true }),
      stringProblem(body.password, "body.password"),
    ].filter(isProblem);
    if (problems.length > 0) return validationFailure(problems);

    const user = findUser(readString(body.email));
    if (user === null || user.password !== readString(body.password)) {
      // One sentence for both branches, deliberately: a message that distinguished
      // "no such user" from "wrong password" would be a user-enumeration oracle.
      return domainError(401, "Invalid email or password", "InvalidCredentialsError");
    }

    return HttpResponse.json(issueTokenPair(user.userId));
  }),

  http.post(`${API}/auth/refresh`, async ({ request }) => {
    const body = await readBody(request);

    const problem = stringProblem(body.refresh_token, "body.refresh_token");
    if (problem !== null) return validationFailure([problem]);

    const result = readRefreshClaims(readString(body.refresh_token));
    if (!result.ok) return result.failure;

    if (!isRefreshJtiLive(result.claims.jti)) {
      // Signed by us, but its jti is gone — so it was already rotated away and
      // somebody is presenting a copy. The backend answers theft by revoking
      // *every* session for that user, and so does this: modelling only the
      // single-token rejection would let the single-flight mutex look unnecessary.
      revokeEveryRefreshJtiFor(result.claims.userId);
      return domainError(401, "Token has been revoked", "RevokedTokenError");
    }

    // Rotation. The presented token dies before the next pair is minted, so the
    // window in which two live refresh tokens exist for one session is zero.
    revokeRefreshJti(result.claims.jti);
    return HttpResponse.json(issueTokenPair(result.claims.userId));
  }),

  http.post(`${API}/workspaces`, async ({ request }) => {
    if (/^apikey\s/i.test(request.headers.get("authorization") ?? "")) {
      return domainError(403, "This action requires a user (JWT)", "InsufficientRoleError");
    }
    const claims = readBearer(request);
    if (isFailure(claims)) return claims;
    const user = findUserById(claims.userId);
    if (user === null)
      return domainError(401, "Token subject no longer exists", "InvalidTokenError");

    const body = await readBody(request);
    const name = typeof body.name === "string" ? body.name.trim() : body.name;
    const problems = [stringProblem(name, "body.name", { min: 1, max: 255 })].filter(isProblem);
    for (const key of Object.keys(body)) {
      if (key !== "name") problems.push(`body.${key}: Extra inputs are not permitted`);
    }
    if (problems.length > 0) return validationFailure(problems);

    const membership: MockMembership = {
      workspaceId: crypto.randomUUID(),
      name: readString(name),
      role: "owner",
      joinedAt: new Date().toISOString(),
    };
    attachMembership(user.userId, membership.workspaceId, membership.role, membership.name);
    appendAuditRow({
      workspaceId: membership.workspaceId,
      actorUserId: user.userId,
      action: "workspace.created",
      resourceType: "workspace",
      resourceId: membership.workspaceId,
      metadata: { name: membership.name },
    });
    return HttpResponse.json(
      {
        workspace_id: membership.workspaceId,
        name: membership.name,
        role: membership.role,
        joined_at: membership.joinedAt,
      } satisfies WorkspaceMembershipDto,
      { status: 201 },
    );
  }),

  http.get(`${API}/auth/me`, ({ request }) => {
    const claims = readBearer(request);
    if (isFailure(claims)) return claims;

    const user = findUserById(claims.userId);
    if (user === null) {
      // A token whose subject no longer exists. The backend answers 401
      // `InvalidTokenError` rather than 404 — the state is only reachable when a
      // token outlives its user, so the credential is what is wrong, and 401 is
      // the only status that makes a client discard it.
      return domainError(401, "Token subject no longer exists", "InvalidTokenError");
    }

    // No `X-Workspace-Id` is read, and that absence is the point: `/me` is what a
    // client consults *before* it can choose a workspace, so a handler that
    // required one would make the answer depend on the question.
    return HttpResponse.json({
      user_id: user.userId,
      email: user.email,
      is_active: true,
      created_at: user.createdAt,
      last_login_at: user.lastLoginAt,
      workspaces: user.workspaces.map((membership) => ({
        workspace_id: membership.workspaceId,
        name: membership.name,
        role: membership.role,
        joined_at: membership.joinedAt,
      })),
    } satisfies MeResponseDto);
  }),

  http.post(`${API}/auth/logout`, async ({ request }) => {
    const body = await readBody(request);

    const problem = stringProblem(body.refresh_token, "body.refresh_token");
    if (problem !== null) return validationFailure([problem]);

    const result = readRefreshClaims(readString(body.refresh_token));
    if (!result.ok) return result.failure;

    // Unlike refresh, logout never consults the store first: revoking a jti that
    // is already gone is the intended outcome of the request, not a replay, so a
    // second logout is a 204 rather than a theft alarm.
    revokeRefreshJti(result.claims.jti);
    return new HttpResponse(null, { status: 204 });
  }),
];
