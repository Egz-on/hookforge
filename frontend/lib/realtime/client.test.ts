import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { LiveDeliveryEvent } from "@/lib/domain/types";
import { FakeWebSocket, fakeWebSocketCtor } from "@/tests/fake-web-socket";

import {
  createDeliveryFeed,
  parseDeliveryFrame,
  type DeliveryFeed,
  type RealtimeState,
} from "./client";

const URL_UNDER_TEST = "ws://api.test/ws/deliveries";

const FRAME = JSON.stringify({
  delivery_id: "2c7e4a91-6d35-4f82-b0c9-8e1a5d47f206",
  endpoint_id: "6f1c9a2e-5b47-4d0e-9c31-2a8f7b6d41c5",
  status: "dead_letter",
  latency_ms: 512,
  error: "http_500",
});

interface FeedHarness {
  feed: DeliveryFeed;
  events: LiveDeliveryEvent[];
  states: RealtimeState[];
  getToken: ReturnType<typeof vi.fn>;
  refreshToken: ReturnType<typeof vi.fn>;
}

function makeFeed(
  overrides: {
    getToken?: () => Promise<string>;
    refreshToken?: () => Promise<string>;
    random?: () => number;
  } = {},
): FeedHarness {
  const getToken = vi.fn(overrides.getToken ?? (() => Promise.resolve("token-1")));
  const refreshToken = vi.fn(overrides.refreshToken ?? (() => Promise.resolve("token-2")));

  const feed = createDeliveryFeed({
    url: URL_UNDER_TEST,
    getToken,
    refreshToken,
    workspaceId: "b3d47e18-0a52-4f96-8c7d-1e5b9a2c6403",
    webSocket: fakeWebSocketCtor,
    // Deterministic full-jitter draw: always the top of the window.
    random: overrides.random ?? (() => 1 - Number.EPSILON),
  });

  const events: LiveDeliveryEvent[] = [];
  const states: RealtimeState[] = [];
  feed.subscribe((event) => events.push(event));
  feed.subscribeState((state) => states.push(state));

  return { feed, events, states, getToken, refreshToken };
}

/** Let the async token fetch inside `connect()` settle under fake timers. */
async function flush(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
}

beforeEach(() => {
  vi.useFakeTimers();
  FakeWebSocket.reset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("connecting", () => {
  it("dials the URL with the token and workspace in the query", async () => {
    const { feed } = makeFeed();
    feed.connect();
    await flush();

    const socket = FakeWebSocket.latest();
    const url = new URL(socket.url);
    expect(url.pathname).toBe("/ws/deliveries");
    expect(url.searchParams.get("token")).toBe("token-1");
    expect(url.searchParams.get("workspace_id")).toBe("b3d47e18-0a52-4f96-8c7d-1e5b9a2c6403");
    feed.close();
  });

  it("reports unauthorized when no token can be had at all", async () => {
    const { feed, states } = makeFeed({ getToken: () => Promise.reject(new Error("signed out")) });
    feed.connect();
    await flush();

    expect(feed.state).toBe("unauthorized");
    expect(states).toContain("unauthorized");
    expect(FakeWebSocket.instances).toHaveLength(0);
    feed.close();
  });

  it("is idempotent while a connection is live", async () => {
    const { feed } = makeFeed();
    feed.connect();
    await flush();
    FakeWebSocket.latest().open();

    feed.connect();
    await flush();

    expect(FakeWebSocket.instances).toHaveLength(1);
    feed.close();
  });
});

describe("frames", () => {
  it("hands a valid frame to subscribers as a view-model", async () => {
    const { feed, events } = makeFeed();
    feed.connect();
    await flush();
    FakeWebSocket.latest().open();

    FakeWebSocket.latest().message(FRAME);

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      deliveryId: "2c7e4a91-6d35-4f82-b0c9-8e1a5d47f206",
      state: "dead_letter",
      latencyMs: 512,
      error: "http_500",
    });
    expect(feed.lastEventAt).not.toBeNull();
    feed.close();
  });

  it("drops malformed frames without throwing and without emitting", async () => {
    const { feed, events } = makeFeed();
    feed.connect();
    await flush();
    FakeWebSocket.latest().open();

    FakeWebSocket.latest().message("not json at all");
    FakeWebSocket.latest().message(JSON.stringify({ status: "success" }));
    FakeWebSocket.latest().message(JSON.stringify({ ...JSON.parse(FRAME), status: "exploded" }));

    expect(events).toHaveLength(0);
    expect(feed.state).toBe("open");
    feed.close();
  });
});

describe("reconnection", () => {
  it("backs off and reconnects after a non-4401 close", async () => {
    const { feed, states } = makeFeed();
    feed.connect();
    await flush();
    FakeWebSocket.latest().open();

    FakeWebSocket.latest().serverClose(1006);
    expect(feed.state).toBe("backoff");

    // attempt 0, top-of-window draw → just under the 1s base.
    await vi.advanceTimersByTimeAsync(1_000);
    expect(FakeWebSocket.instances).toHaveLength(2);
    expect(states).toEqual(["connecting", "open", "backoff", "connecting"]);
    feed.close();
  });

  it("keeps climbing the schedule while the socket flaps", async () => {
    const { feed } = makeFeed();
    feed.connect();
    await flush();

    // Fail the handshake three times; ceilings 1s, 2s, 4s.
    FakeWebSocket.latest().serverClose(1006);
    await vi.advanceTimersByTimeAsync(1_000);
    FakeWebSocket.latest().serverClose(1006);
    await vi.advanceTimersByTimeAsync(2_000);
    FakeWebSocket.latest().serverClose(1006);

    // The third retry's window is just under 4s: nothing at 2s, a socket by 4s.
    await vi.advanceTimersByTimeAsync(2_000);
    expect(FakeWebSocket.instances).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(FakeWebSocket.instances).toHaveLength(4);
    feed.close();
  });

  it("resets the schedule after a connection stays stable", async () => {
    const { feed } = makeFeed();
    feed.connect();
    await flush();

    // Climb to attempt 2…
    FakeWebSocket.latest().serverClose(1006);
    await vi.advanceTimersByTimeAsync(1_000);
    FakeWebSocket.latest().serverClose(1006);
    await vi.advanceTimersByTimeAsync(2_000);

    // …then stay open past the stability window.
    FakeWebSocket.latest().open();
    await vi.advanceTimersByTimeAsync(10_000);

    // The next drop must start from the bottom of the schedule again.
    FakeWebSocket.latest().serverClose(1006);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(FakeWebSocket.instances).toHaveLength(4);
    feed.close();
  });

  it("declares a silent socket half-open and reconnects", async () => {
    const { feed } = makeFeed();
    feed.connect();
    await flush();
    FakeWebSocket.latest().open();

    // Frames keep it alive…
    await vi.advanceTimersByTimeAsync(40_000);
    FakeWebSocket.latest().message(FRAME);
    await vi.advanceTimersByTimeAsync(40_000);
    expect(feed.state).toBe("open");

    // …silence reaching the 45s deadline does not: the watchdog closes the
    // socket and the ordinary backoff path takes over.
    await vi.advanceTimersByTimeAsync(5_000);
    expect(feed.state).toBe("backoff");
    await vi.advanceTimersByTimeAsync(1_000);
    expect(FakeWebSocket.instances).toHaveLength(2);
    feed.close();
  });

  it("stops cold on close() — no timers survive", async () => {
    const { feed } = makeFeed();
    feed.connect();
    await flush();
    FakeWebSocket.latest().open();
    FakeWebSocket.latest().serverClose(1006);

    feed.close();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(feed.state).toBe("closed");
    expect(FakeWebSocket.instances).toHaveLength(1);
  });
});

describe("4401", () => {
  it("refreshes once, silently, and reconnects with the new token", async () => {
    const { feed, refreshToken, getToken } = makeFeed();
    feed.connect();
    await flush();

    FakeWebSocket.latest().serverClose(4401);
    expect(feed.state).toBe("refreshing");
    await flush();

    expect(refreshToken).toHaveBeenCalledTimes(1);
    expect(FakeWebSocket.instances).toHaveLength(2);
    // The reconnect goes back through getToken, which now serves the refreshed grant.
    expect(getToken).toHaveBeenCalledTimes(2);
    feed.close();
  });

  it("gives up after a second 4401 instead of hammering the handshake", async () => {
    const { feed, refreshToken } = makeFeed();
    feed.connect();
    await flush();

    FakeWebSocket.latest().serverClose(4401);
    await flush();
    FakeWebSocket.latest().serverClose(4401);
    await flush();

    expect(feed.state).toBe("unauthorized");
    expect(refreshToken).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(FakeWebSocket.instances).toHaveLength(2);
    feed.close();
  });

  it("forgives a 4401 once a connection has opened in between", async () => {
    const { feed } = makeFeed();
    feed.connect();
    await flush();

    FakeWebSocket.latest().serverClose(4401);
    await flush();
    FakeWebSocket.latest().open();

    // A much later expiry is a fresh auth incident, not the second strike.
    FakeWebSocket.latest().serverClose(4401);
    await flush();
    expect(feed.state).toBe("connecting");
    feed.close();
  });

  it("reports unauthorized when the refresh itself fails", async () => {
    const { feed } = makeFeed({ refreshToken: () => Promise.reject(new Error("session dead")) });
    feed.connect();
    await flush();

    FakeWebSocket.latest().serverClose(4401);
    await flush();

    expect(feed.state).toBe("unauthorized");
    feed.close();
  });
});

describe("parseDeliveryFrame", () => {
  const AT = new Date("2026-07-21T09:20:00.000Z");

  it("maps the wire's snake_case onto the view-model", () => {
    expect(parseDeliveryFrame(FRAME, AT)).toEqual({
      deliveryId: "2c7e4a91-6d35-4f82-b0c9-8e1a5d47f206",
      endpointId: "6f1c9a2e-5b47-4d0e-9c31-2a8f7b6d41c5",
      state: "dead_letter",
      latencyMs: 512,
      error: "http_500",
      receivedAt: AT,
    });
  });

  it.each([
    ["binary data", 123 as unknown],
    ["broken json", "{"],
    ["missing fields", JSON.stringify({ status: "success" })],
    ["an unknown status", JSON.stringify({ ...JSON.parse(FRAME), status: "pending" })],
  ])("returns null for %s", (_label, raw) => {
    expect(parseDeliveryFrame(raw, AT)).toBeNull();
  });
});
