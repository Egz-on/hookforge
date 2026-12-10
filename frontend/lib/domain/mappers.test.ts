import { describe, expect, it } from "vitest";

import type { AuditLogItemDto, DeliveryDto, EndpointCreatedDto } from "@/lib/api/dto";
import { attemptFixtures } from "@/mocks/fixtures/attempts";
import { DELIVERY_IDS, deliveryFixtures } from "@/mocks/fixtures/deliveries";
import { endpointFixtures } from "@/mocks/fixtures/endpoints";

import {
  deriveDeliveryState,
  toAlertNotification,
  toAlertRule,
  toAnalyticsOverview,
  toApiKeySecret,
  toApiKeySummary,
  toAttempt,
  toAuditEntry,
  toCreatedEndpoint,
  toDelivery,
  toEndpoint,
  toEndpointAnalytics,
  toEventSendOutcome,
  toInvitation,
  toMember,
  toReplayOutcome,
  toWorkspace,
} from "./mappers";

function fixture(id: string): DeliveryDto {
  const dto = deliveryFixtures.find((row) => row.id === id);
  if (!dto) throw new Error(`No delivery fixture ${id}`);
  return dto;
}

/**
 * A pinned clock. Every `retrying` assertion turns on "is `next_retry_at` still
 * ahead of us", so a test that let the function read the wall clock would be a
 * test whose meaning depends on how long the suite took to reach it.
 */
const NOW = Date.parse("2026-07-21T09:20:00.000Z");
const FUTURE = "2026-07-21T09:21:00.000Z";
const PAST = "2026-07-21T09:19:00.000Z";

function pending(overrides: Partial<DeliveryDto> = {}): DeliveryDto {
  return { ...fixture(DELIVERY_IDS.queued), ...overrides };
}

describe("deriveDeliveryState — the five pills, at their boundaries", () => {
  it("forwards a contract `success`", () => {
    expect(deriveDeliveryState(fixture(DELIVERY_IDS.landed), NOW)).toBe("success");
  });

  it("forwards a contract `dead_letter` as its own state, not as `failed`", () => {
    expect(deriveDeliveryState(fixture(DELIVERY_IDS.deadLettered), NOW)).toBe("dead_letter");
  });

  /**
   * The engine rewrites `failed` to `pending` or `dead_letter` before a row is
   * saved, so this is a state the wire is not expected to carry. It is mapped
   * anyway, because `status` is a free string in the contract and folding an
   * unexpected-but-named status into the terminal one would tell an operator
   * that retries are exhausted when they are not.
   */
  it("maps the transient `failed` the engine does not persist", () => {
    expect(deriveDeliveryState(pending({ status: "failed" }), NOW)).toBe("failed");
  });

  it("leaves an untried `pending` as pending", () => {
    expect(deriveDeliveryState(pending({ attempt_count: 0 }), NOW)).toBe("pending");
  });

  it("derives retrying from attempts spent plus a retry still ahead", () => {
    const row = pending({ attempt_count: 1, next_retry_at: FUTURE });
    expect(deriveDeliveryState(row, NOW)).toBe("retrying");
  });

  /**
   * The half of the rule that changed in Phase 3. A lapsed `next_retry_at` means
   * the delivery is waiting on a *worker*, not on a timer — which is what
   * `pending` says — and calling it "retrying" would leave a stalled queue
   * looking busy.
   */
  it("calls a lapsed next_retry_at pending, not retrying", () => {
    const row = pending({ attempt_count: 3, next_retry_at: PAST });
    expect(deriveDeliveryState(row, NOW)).toBe("pending");
  });

  it("needs both halves: attempts with nothing scheduled is still pending", () => {
    const row = pending({ attempt_count: 3, next_retry_at: null });
    expect(deriveDeliveryState(row, NOW)).toBe("pending");
  });

  it("needs both halves: a schedule with no attempts behind it is still pending", () => {
    const row = pending({ attempt_count: 0, next_retry_at: FUTURE });
    expect(deriveDeliveryState(row, NOW)).toBe("pending");
  });

  /**
   * The Zod edge rejects an unparsable timestamp before a mapper ever sees one,
   * so this is defence in depth — and it defends in the direction that
   * understates: an unreadable schedule is not evidence of a backoff.
   */
  it("does not read an unparsable next_retry_at as a future one", () => {
    const row = pending({ attempt_count: 2, next_retry_at: "not-a-time" });
    expect(deriveDeliveryState(row, NOW)).toBe("pending");
  });

  it("treats a status it has never seen as pending rather than as nothing", () => {
    expect(deriveDeliveryState(pending({ status: "quarantined" }), NOW)).toBe("pending");
  });
});

describe("toDelivery", () => {
  it("parses timestamps into Date so components never format an ISO string", () => {
    const delivery = toDelivery(fixture(DELIVERY_IDS.landed), NOW);
    expect(delivery.completedAt).toBeInstanceOf(Date);
    expect(delivery.completedAt?.toISOString()).toBe("2026-07-21T09:14:22.418Z");
    expect(delivery.nextRetryAt).toBeNull();
  });

  it("renames the wire fields it forwards", () => {
    const dto = fixture(DELIVERY_IDS.backingOff);
    const delivery = toDelivery(dto, NOW);
    expect(delivery.endpointId).toBe(dto.endpoint_id);
    expect(delivery.messageId).toBe(dto.webhook_message_id);
    expect(delivery.lastHttpStatus).toBe(503);
  });

  /**
   * The fixture list is what every story and preview renders, so it has to keep
   * covering the states it claims to — including against the *real* clock, which
   * is what `mocks/fixtures/deliveries.ts` computes its retry time from.
   */
  it("still covers retrying and dead-letter against the wall clock", () => {
    const states = deliveryFixtures.map((dto) => toDelivery(dto).state);
    expect(states).toContain("retrying");
    expect(states).toContain("dead_letter");
    expect(states).toContain("pending");
    expect(states).toContain("success");
  });
});

describe("toEndpoint", () => {
  it("maps the read model, including the disabled one", () => {
    const [, , staging] = endpointFixtures;
    const endpoint = toEndpoint(staging!);
    expect(endpoint.isActive).toBe(false);
    expect(endpoint.failureCount).toBe(12);
    expect(endpoint.eventTypes).toEqual(["invoice.paid"]);
    expect(endpoint.createdAt).toBeInstanceOf(Date);
  });
});

describe("toCreatedEndpoint", () => {
  const created: EndpointCreatedDto = {
    ...endpointFixtures[0]!,
    secret: "whsec_0123456789abcdef",
  };

  it("splits the secret out of the endpoint it arrived with", () => {
    const { endpoint, secret } = toCreatedEndpoint(created);

    expect(secret).toBe("whsec_0123456789abcdef");
    expect(endpoint.id).toBe(created.id);
    expect(endpoint.url).toBe(created.url);
  });

  /**
   * The structural half of the one-time-secret rule. The endpoint this returns
   * is what goes into the query cache, so it must not carry the credential —
   * asserted over the object's own keys rather than over a property read,
   * because `endpoint.secret` reads `undefined` either way.
   */
  it("leaves no secret on the endpoint the cache will hold", () => {
    const { endpoint } = toCreatedEndpoint(created);

    expect(Object.keys(endpoint)).not.toContain("secret");
    expect(JSON.stringify(endpoint)).not.toContain("whsec_");
  });
});

describe("toEventSendOutcome", () => {
  const dto = {
    message_id: "4d9b1e35-8c72-4a06-91fe-3b5c7d0a2e84",
    delivery_ids: ["2c7e4a91-6d35-4f82-b0c9-8e1a5d47f206"],
    duplicate: false,
  };

  it("carries the HTTP status as `accepted`, alongside the body's own flag", () => {
    expect(toEventSendOutcome(dto, true).accepted).toBe(true);
    expect(toEventSendOutcome({ ...dto, duplicate: true }, false)).toMatchObject({
      accepted: false,
      duplicate: true,
    });
  });

  it("does not let the body overrule the status", () => {
    // A 200 whose body claims the message is new: the status is the contract's
    // answer, and averaging the two would hide a backend bug rather than show it.
    expect(toEventSendOutcome(dto, false).accepted).toBe(false);
    expect(toEventSendOutcome(dto, false).duplicate).toBe(false);
  });
});

describe("toAttempt", () => {
  it("keeps a null status code and latency rather than coercing them to 0", () => {
    const attempts = attemptFixtures[DELIVERY_IDS.backingOff] ?? [];
    const timedOut = attempts.find((attempt) => attempt.status === "timeout");
    const mapped = toAttempt(timedOut!);
    expect(mapped.httpStatusCode).toBeNull();
    expect(mapped.latencyMs).toBeNull();
    expect(mapped.deliveryId).toBe(DELIVERY_IDS.backingOff);
    expect(mapped.attemptedAt).toBeInstanceOf(Date);
  });
});

describe("toWorkspace", () => {
  it("reads a membership row from the workspace's point of view", () => {
    const workspace = toWorkspace({
      workspace_id: "f0a3c71d-5b28-4e94-86c0-9d1e7b2a4f63",
      user_id: "27c9e6b4-1d80-4f35-a9e2-6b3c0d5f8172",
      role: "admin",
      created_at: "2026-04-11T07:00:00.000Z",
    });

    expect(workspace.id).toBe("f0a3c71d-5b28-4e94-86c0-9d1e7b2a4f63");
    expect(workspace.memberId).toBe("27c9e6b4-1d80-4f35-a9e2-6b3c0d5f8172");
    expect(workspace.role).toBe("admin");
    expect(workspace.joinedAt.toISOString()).toBe("2026-04-11T07:00:00.000Z");
  });
});

describe("toAnalyticsOverview", () => {
  it("renames the rollup and keeps null percentiles null — no 0ms nobody measured", () => {
    const overview = toAnalyticsOverview({
      total_events: 12,
      success_rate: 75,
      p50_latency_ms: null,
      p95_latency_ms: null,
      failed_last_24h: 3,
      endpoints_active: 2,
      endpoints_disabled: 1,
    });

    expect(overview).toEqual({
      totalEvents: 12,
      successRate: 75,
      p50LatencyMs: null,
      p95LatencyMs: null,
      failedLast24h: 3,
      endpointsActive: 2,
      endpointsDisabled: 1,
    });
  });
});

describe("toEndpointAnalytics", () => {
  it("maps the reason record into a Map and the failure time into a Date", () => {
    const analytics = toEndpointAnalytics({
      success_rate: 50,
      p50_latency_ms: 140,
      p95_latency_ms: 900,
      total_deliveries: 8,
      last_failure: "2026-07-21T08:52:11.007Z",
      failure_reasons: { http_500: 3, transport_error: 1 },
    });

    expect(analytics.failureReasons.get("http_500")).toBe(3);
    expect(analytics.failureReasons.get("transport_error")).toBe(1);
    expect(analytics.lastFailure).toBeInstanceOf(Date);
  });

  it("keeps a never-failed endpoint's lastFailure null", () => {
    const analytics = toEndpointAnalytics({
      success_rate: 100,
      p50_latency_ms: 90,
      p95_latency_ms: 120,
      total_deliveries: 4,
      last_failure: null,
      failure_reasons: {},
    });

    expect(analytics.lastFailure).toBeNull();
    expect(analytics.failureReasons.size).toBe(0);
  });
});

describe("toAlertRule", () => {
  it("maps a workspace-wide rule, keeping the null scope null", () => {
    const rule = toAlertRule({
      id: "1f6b3d82-4a09-4c57-b8e6-05d2c9a1f473",
      endpoint_id: null,
      failure_threshold: 50,
      window_minutes: 60,
      channel: "email",
      destination: "oncall@example.com",
      is_active: false,
      created_at: "2026-07-12T14:30:00.000Z",
    });

    expect(rule.endpointId).toBeNull();
    expect(rule.failureThreshold).toBe(50);
    expect(rule.windowMinutes).toBe(60);
    expect(rule.isActive).toBe(false);
    expect(rule.createdAt).toBeInstanceOf(Date);
  });
});

describe("toAlertNotification", () => {
  it("maps a ledger row, keeping the null delivery link null", () => {
    const notification = toAlertNotification({
      id: "00000000-aaaa-4000-8000-000000000001",
      alert_rule_id: "d2a91c47-8e63-4b05-9f12-6c3e7a58b104",
      message_delivery_id: null,
      status: "sent",
      sent_at: "2026-07-21T09:00:00.000Z",
    });

    expect(notification.ruleId).toBe("d2a91c47-8e63-4b05-9f12-6c3e7a58b104");
    expect(notification.deliveryId).toBeNull();
    expect(notification.status).toBe("sent");
    expect(notification.sentAt.toISOString()).toBe("2026-07-21T09:00:00.000Z");
  });
});

describe("toReplayOutcome", () => {
  it("carries the two ids and nothing that could go stale", () => {
    const outcome = toReplayOutcome({
      new_delivery_id: "2c7e4a91-6d35-4f82-b0c9-8e1a5d47f206",
      replay_job_id: "8b5d0f27-9e14-4c63-a72f-0d63b8e91a45",
    });

    expect(outcome).toEqual({
      newDeliveryId: "2c7e4a91-6d35-4f82-b0c9-8e1a5d47f206",
      replayJobId: "8b5d0f27-9e14-4c63-a72f-0d63b8e91a45",
    });
  });
});

describe("toMember", () => {
  const dto = {
    workspace_id: "f0a3c71d-5b28-4e94-86c0-9d1e7b2a4f63",
    user_id: "27c9e6b4-1d80-4f35-a9e2-6b3c0d5f8172",
    role: "admin",
    created_at: "2026-04-11T07:00:00.000Z",
  };

  it("reads the same wire shape as toWorkspace, from the roster's side", () => {
    const member = toMember(dto);

    expect(member.workspaceId).toBe(dto.workspace_id);
    expect(member.userId).toBe(dto.user_id);
    expect(member.role).toBe("admin");
    expect(member.joinedAt).toBeInstanceOf(Date);
    expect(member.joinedAt.toISOString()).toBe("2026-04-11T07:00:00.000Z");
  });

  /**
   * The contract keeps `role` a free string in responses precisely so a new
   * backend role cannot break a deployed deserializer — and this is the
   * client's half of that bargain: a word it does not know narrows to the
   * least-privileged one, never to a crash and never upward.
   */
  it("floors a role it has never heard of to viewer", () => {
    expect(toMember({ ...dto, role: "billing-admin" }).role).toBe("viewer");
  });
});

describe("toInvitation", () => {
  const dto = {
    id: "3e8a2b91-7c50-4d16-a8f4-2b9d6e0c5a37",
    workspace_id: "f0a3c71d-5b28-4e94-86c0-9d1e7b2a4f63",
    email: "sam@example.com",
    role: "member",
    expires_at: "2026-07-24T09:00:00.000Z",
    created_at: "2026-07-21T09:00:00.000Z",
  };

  it("maps the pending row, dates parsed, role narrowed", () => {
    const invitation = toInvitation(dto);

    expect(invitation.id).toBe(dto.id);
    expect(invitation.email).toBe("sam@example.com");
    expect(invitation.role).toBe("member");
    expect(invitation.expiresAt.toISOString()).toBe("2026-07-24T09:00:00.000Z");
    expect(invitation.createdAt).toBeInstanceOf(Date);
  });

  it("floors an unknown invited role to viewer rather than trusting it", () => {
    expect(toInvitation({ ...dto, role: "superuser" }).role).toBe("viewer");
  });
});

describe("toAuditEntry", () => {
  const dto: AuditLogItemDto = {
    id: "9c4e7a20-3b81-4f56-9d02-6e1a8c5b7f43",
    workspace_id: "f0a3c71d-5b28-4e94-86c0-9d1e7b2a4f63",
    actor_user_id: "27c9e6b4-1d80-4f35-a9e2-6b3c0d5f8172",
    action: "member.role_changed",
    resource_type: "member",
    resource_id: "27c9e6b4-1d80-4f35-a9e2-6b3c0d5f8172",
    metadata: { from: "member", to: "admin" },
    ip_address: "203.0.113.7",
    created_at: "2026-07-21T09:00:00.000Z",
  };

  it("maps a full row, metadata forwarded as-is", () => {
    const entry = toAuditEntry(dto);

    expect(entry.action).toBe("member.role_changed");
    expect(entry.actorUserId).toBe(dto.actor_user_id);
    expect(entry.resourceType).toBe("member");
    expect(entry.metadata).toEqual({ from: "member", to: "admin" });
    expect(entry.ipAddress).toBe("203.0.113.7");
    expect(entry.createdAt.toISOString()).toBe("2026-07-21T09:00:00.000Z");
  });

  it("keeps a null resource_id and ip_address null, not stringified", () => {
    const entry = toAuditEntry({ ...dto, resource_id: null, ip_address: null });

    expect(entry.resourceId).toBeNull();
    expect(entry.ipAddress).toBeNull();
  });

  /**
   * The Zod edge rejects a non-object `metadata` before a mapper ever sees one,
   * so these rows can only arrive from a fixture, a cache rehydration or a
   * bug — and the audit drawer renders metadata generically, so the degrade
   * must land as an empty object rather than a throw that blanks the ledger.
   */
  it("degrades metadata that is not a plain object to a frozen empty object", () => {
    const nullish = toAuditEntry({ ...dto, metadata: null } as unknown as AuditLogItemDto);
    const stringly = toAuditEntry({ ...dto, metadata: "corrupt" } as unknown as AuditLogItemDto);
    const listish = toAuditEntry({ ...dto, metadata: [1, 2] } as unknown as AuditLogItemDto);

    expect(nullish.metadata).toEqual({});
    expect(stringly.metadata).toEqual({});
    expect(listish.metadata).toEqual({});
    expect(Object.isFrozen(nullish.metadata)).toBe(true);
  });
});

describe("toApiKeySummary", () => {
  const dto = {
    id: "5b2d8f70-1e94-4c36-a8d2-7f0b3e6c9a15",
    name: "ci-deploys",
    is_active: true,
    created_at: "2026-07-01T12:00:00.000Z",
    last_used_at: "2026-07-21T08:30:00.000Z",
    expires_at: null,
  };

  it("maps the list row — never a secret to strip, because the wire has none", () => {
    const key = toApiKeySummary(dto);

    expect(key.name).toBe("ci-deploys");
    expect(key.isActive).toBe(true);
    expect(key.createdAt).toBeInstanceOf(Date);
    expect(key.lastUsedAt?.toISOString()).toBe("2026-07-21T08:30:00.000Z");
  });

  it("keeps a never-used, never-expiring key's nulls null — facts, not zeros", () => {
    const key = toApiKeySummary({ ...dto, last_used_at: null, expires_at: null });

    expect(key.lastUsedAt).toBeNull();
    expect(key.expiresAt).toBeNull();
  });

  it("parses an expiry when the key has one", () => {
    const key = toApiKeySummary({ ...dto, expires_at: "2026-12-31T00:00:00.000Z" });

    expect(key.expiresAt?.toISOString()).toBe("2026-12-31T00:00:00.000Z");
  });
});

describe("toApiKeySecret", () => {
  it("carries the raw key as the transient value the reveal dialog holds", () => {
    const secret = toApiKeySecret({
      id: "5b2d8f70-1e94-4c36-a8d2-7f0b3e6c9a15",
      name: "ci-deploys",
      raw_key: "hf_live_0123456789abcdef",
      created_at: "2026-07-01T12:00:00.000Z",
    });

    expect(secret.rawKey).toBe("hf_live_0123456789abcdef");
    expect(secret.name).toBe("ci-deploys");
    expect(secret.createdAt).toBeInstanceOf(Date);
  });
});
