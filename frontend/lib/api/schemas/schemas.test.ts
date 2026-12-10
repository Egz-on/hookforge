import { describe, expect, it } from "vitest";

import { attemptFixtures } from "@/mocks/fixtures/attempts";
import { DELIVERY_IDS, deliveryFixtures } from "@/mocks/fixtures/deliveries";
import { endpointFixtures } from "@/mocks/fixtures/endpoints";

import { toDelivery } from "@/lib/domain/mappers";
import {
  deliveryAttemptResponseSchema,
  deliveryResponseSchema,
  deliveryStatusFilterSchema,
} from "./deliveries";
import {
  endpointCreateSchema,
  endpointCreatedResponseSchema,
  endpointResponseSchema,
} from "./endpoints";
import { eventSendRequestSchema } from "./events";
import { parseList } from "./parse";

describe("edge schemas — the contract-shaped fixtures pass", () => {
  it("accepts every delivery fixture", () => {
    expect(parseList(deliveryResponseSchema, deliveryFixtures)).toHaveLength(
      deliveryFixtures.length,
    );
  });

  it("accepts every endpoint fixture", () => {
    expect(parseList(endpointResponseSchema, endpointFixtures)).toHaveLength(
      endpointFixtures.length,
    );
  });

  it("accepts an attempt fixture, nulls and all", () => {
    const attempts = attemptFixtures[DELIVERY_IDS.backingOff] ?? [];
    expect(parseList(deliveryAttemptResponseSchema, attempts)).toHaveLength(3);
  });
});

describe("edge schemas — malformed input never reaches a mapper", () => {
  const valid = deliveryFixtures[0]!;

  it("rejects a missing required field", () => {
    const { attempt_count: _dropped, ...withoutAttemptCount } = valid;
    expect(() => deliveryResponseSchema.parse(withoutAttemptCount)).toThrow();
  });

  it("rejects a field that changed type", () => {
    expect(() => deliveryResponseSchema.parse({ ...valid, attempt_count: "1" })).toThrow();
  });

  it("rejects a timestamp that is not ISO 8601", () => {
    expect(() => deliveryResponseSchema.parse({ ...valid, completed_at: "21/07/2026" })).toThrow();
  });

  it("rejects an id that is not a UUID", () => {
    expect(() => deliveryResponseSchema.parse({ ...valid, endpoint_id: "endpoint-1" })).toThrow();
  });

  /**
   * The point of validating at the edge rather than trusting the response type:
   * without the parse the same object maps cleanly and only fails much later,
   * when something asks the resulting `Date` for a value.
   */
  it("throws at the boundary instead of producing an Invalid Date view-model", () => {
    const broken = { ...valid, completed_at: "not-a-time" };
    expect(() => deliveryResponseSchema.parse(broken)).toThrow();
    expect(Number.isNaN(toDelivery(broken).completedAt!.getTime())).toBe(true);
  });

  it("rejects a list whose items are fine but whose envelope is not an array", () => {
    expect(() => parseList(endpointResponseSchema, { items: endpointFixtures })).toThrow();
  });
});

describe("edge schemas — the nullable fields are nullable", () => {
  const valid = deliveryFixtures[0]!;

  it("accepts nulls on every field the contract declares nullable", () => {
    const untried = {
      ...valid,
      next_retry_at: null,
      completed_at: null,
      last_http_status: null,
      last_latency_ms: null,
    };

    expect(() => deliveryResponseSchema.parse(untried)).not.toThrow();
  });

  it("accepts an attempt that never got a response", () => {
    const timedOut = {
      ...attemptFixtures[DELIVERY_IDS.backingOff]![0]!,
      http_status_code: null,
      latency_ms: null,
      response_body: null,
    };

    expect(() => deliveryAttemptResponseSchema.parse(timedOut)).not.toThrow();
  });

  /**
   * `status` is a free string on purpose, matching the contract: the backend does
   * not narrow it in responses, and an enum here would blank a whole page over a
   * status the engine legitimately started emitting. `deriveDeliveryState` is
   * where an unfamiliar one becomes a defined pill.
   */
  it("accepts a status it has never seen rather than failing the parse", () => {
    expect(() => deliveryResponseSchema.parse({ ...valid, status: "quarantined" })).not.toThrow();
  });
});

/**
 * The structural half of faza3.md § *Secret one-time reveal*.
 *
 * The backend's guarantee is that a read path answers with `EndpointResponse`,
 * which has no `secret` field. This is the client holding itself to the same
 * line: Zod strips unknown keys, so a backend that ever started echoing one
 * would have it dropped here — before the cache, before a component, before a
 * devtools panel.
 */
describe("endpointResponseSchema — the read model carries no secret", () => {
  it("strips a secret a read path should never have sent", () => {
    const leaked = { ...endpointFixtures[0]!, secret: "whsec_leaked" };
    const parsed = endpointResponseSchema.parse(leaked);

    expect(parsed).not.toHaveProperty("secret");
    expect(JSON.stringify(parsed)).not.toContain("whsec_");
  });

  it("keeps the secret on the create-only model, which is the one place it belongs", () => {
    const created = { ...endpointFixtures[0]!, secret: "whsec_0123456789abcdef" };

    expect(endpointCreatedResponseSchema.parse(created).secret).toBe("whsec_0123456789abcdef");
    // …and it is required there: a 201 with no secret is a contract failure, not
    // an endpoint with an empty one.
    expect(() => endpointCreatedResponseSchema.parse(endpointFixtures[0]!)).toThrow();
  });
});

describe("outbound schemas — a body the contract would reject never leaves", () => {
  it("refuses a create with an unknown key, which `additionalProperties: false` would 422", () => {
    // Zod strips rather than throws by default, which is the behaviour we want:
    // the stray key does not travel, so the request the server sees is legal.
    const parsed = endpointCreateSchema.parse({
      url: "https://api.example.com/hooks",
      event_types: ["order.created"],
      workspace_id: "not-a-field-on-this-model",
    });

    expect(parsed).not.toHaveProperty("workspace_id");
  });

  it("refuses a payload that is not a JSON object", () => {
    expect(() =>
      eventSendRequestSchema.parse({ event_type: "order.created", payload: [1, 2] }),
    ).toThrow();
    expect(() =>
      eventSendRequestSchema.parse({ event_type: "order.created", payload: {} }),
    ).not.toThrow();
  });

  it("constrains the status filter to the three the server can query", () => {
    expect(deliveryStatusFilterSchema.safeParse("dead_letter").success).toBe(true);
    // The two derived states, and a crafted one — none of them reaches a URL.
    expect(deliveryStatusFilterSchema.safeParse("retrying").success).toBe(false);
    expect(deliveryStatusFilterSchema.safeParse("failed").success).toBe(false);
    expect(deliveryStatusFilterSchema.safeParse("<script>").success).toBe(false);
  });
});
