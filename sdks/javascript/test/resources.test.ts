import { describe, expect, it, vi } from "vitest";
import { AuthenticationRequiredError, Hookforge } from "../src";
import { asFetch, callArgs, jsonResponse, makeFetch } from "./helpers";

const BASE = "http://localhost:8000";

function client(
  fetchMock: ReturnType<typeof makeFetch>,
  opts: { accessToken?: string } = {},
): Hookforge {
  return new Hookforge({
    apiKey: opts.accessToken ? undefined : "k",
    accessToken: opts.accessToken,
    baseUrl: BASE,
    fetch: asFetch(fetchMock),
    maxRetries: 0,
  });
}

describe("events", () => {
  it("send returns a camelCase result", async () => {
    const fetchMock = makeFetch(() =>
      jsonResponse(202, {
        message_id: "m1",
        delivery_ids: ["d1", "d2"],
        duplicate: false,
      }),
    );
    const result = await client(fetchMock).events.send("order.created", {
      a: 1,
    });
    expect(result).toEqual({
      messageId: "m1",
      deliveryIds: ["d1", "d2"],
      duplicate: false,
    });
  });

  it("send surfaces duplicate on 200", async () => {
    const fetchMock = makeFetch(() =>
      jsonResponse(200, {
        message_id: "m1",
        delivery_ids: ["d1"],
        duplicate: true,
      }),
    );
    const result = await client(fetchMock).events.send(
      "order.created",
      { a: 1 },
      { idempotencyKey: "k1" },
    );
    expect(result.duplicate).toBe(true);
  });

  it("send serializes snake_case body incl. idempotency_key", async () => {
    const fetchMock = makeFetch(() =>
      jsonResponse(202, {
        message_id: "m",
        delivery_ids: [],
        duplicate: false,
      }),
    );
    await client(fetchMock).events.send(
      "t",
      { orderId: 456 },
      { idempotencyKey: "key-1" },
    );
    const body = JSON.parse(callArgs(fetchMock)[1].body as string);
    expect(body).toEqual({
      event_type: "t",
      payload: { orderId: 456 },
      idempotency_key: "key-1",
    });
  });
});

describe("endpoints", () => {
  it("create returns the secret and maps camelCase", async () => {
    const fetchMock = makeFetch(() =>
      jsonResponse(201, {
        id: "e1",
        url: "https://x.test/hook",
        event_types: ["order.created"],
        is_active: true,
        failure_count: 0,
        created_at: "2026-07-19T12:00:00+00:00",
        secret: "whsec_abc",
      }),
    );
    const endpoint = await client(fetchMock).endpoints.create(
      "https://x.test/hook",
      ["order.created"],
    );
    expect(endpoint.secret).toBe("whsec_abc");
    expect(endpoint.isActive).toBe(true);
    expect(endpoint.eventTypes).toEqual(["order.created"]);
    expect(endpoint.failureCount).toBe(0);
  });
});

describe("deliveries.replay capability honesty", () => {
  it("throws AuthenticationRequiredError on an API-key client without any request", async () => {
    const fetchMock = vi.fn();
    const hf = new Hookforge({
      apiKey: "k",
      baseUrl: BASE,
      fetch: asFetch(fetchMock),
    });
    await expect(hf.deliveries.replay("d1")).rejects.toBeInstanceOf(
      AuthenticationRequiredError,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("hits the network on a JWT client", async () => {
    const fetchMock = makeFetch(() =>
      jsonResponse(202, { new_delivery_id: "nd", replay_job_id: "rj" }),
    );
    const result = await client(fetchMock, {
      accessToken: "jwt",
    }).deliveries.replay("d1");
    expect(result).toEqual({ newDeliveryId: "nd", replayJobId: "rj" });
  });
});

describe("misc resources", () => {
  it("apiKeys.delete tolerates a 204", async () => {
    const fetchMock = makeFetch(() => jsonResponse(204));
    await client(fetchMock).apiKeys.delete("ak1");
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("auth.login maps the token pair", async () => {
    const fetchMock = makeFetch(() =>
      jsonResponse(200, {
        access_token: "a",
        refresh_token: "r",
        token_type: "bearer",
        expires_in: 900,
      }),
    );
    const tokens = await client(fetchMock).auth.login("e@example.com", "pw");
    expect(tokens.accessToken).toBe("a");
    expect(tokens.expiresIn).toBe(900);
  });

  it("analytics.overview maps optional latency", async () => {
    const fetchMock = makeFetch(() =>
      jsonResponse(200, {
        total_events: 10,
        success_rate: 0.9,
        p50_latency_ms: null,
        p95_latency_ms: 120,
        failed_last_24h: 1,
        endpoints_active: 2,
        endpoints_disabled: 0,
      }),
    );
    const overview = await client(fetchMock).analytics.overview();
    expect(overview.totalEvents).toBe(10);
    expect(overview.p50LatencyMs).toBeNull();
    expect(overview.p95LatencyMs).toBe(120);
  });
});

describe("client construction", () => {
  it("rejects two credentials", () => {
    expect(() => new Hookforge({ apiKey: "k", accessToken: "j" })).toThrow();
  });

  it("sends no Authorization header without credentials", async () => {
    const fetchMock = makeFetch(() =>
      jsonResponse(200, {
        access_token: "a",
        refresh_token: "r",
        token_type: "bearer",
        expires_in: 900,
      }),
    );
    const hf = new Hookforge({ baseUrl: BASE, fetch: asFetch(fetchMock) });
    await hf.auth.login("e@example.com", "pw");
    expect(
      new Headers(callArgs(fetchMock)[1].headers).get("Authorization"),
    ).toBeNull();
  });
});
