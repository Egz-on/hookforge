import { act, render } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { analyticsKeys } from "@/features/analytics/keys";
import { deliveryKeys } from "@/features/deliveries/keys";
import type { LiveDeliveryEvent } from "@/lib/domain/types";
import type { DeliveryFeed, RealtimeState } from "@/lib/realtime/client";
import { Harness, harnessClient } from "@/tests/harness";

import { RealtimeFeedProvider, useRealtimeFeed } from "./realtime-provider";

/**
 * The provider's three promises: exactly one feed per workspace, a clean
 * teardown, and the reconcile step — every `open` refills the REST caches the
 * at-most-once stream may have let gap.
 */

const WORKSPACE_A = "b3d47e18-0a52-4f96-8c7d-1e5b9a2c6403";
const WORKSPACE_B = "6f1c9a2e-5b47-4d0e-9c31-2a8f7b6d41c5";

interface FakeFeed {
  feed: DeliveryFeed;
  connect: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
  emit(event: LiveDeliveryEvent): void;
  setState(next: RealtimeState): void;
}

/**
 * A hand-rolled double rather than `createDeliveryFeed` + `FakeWebSocket`:
 * these tests are about the *provider's* wiring, and driving state transitions
 * directly keeps them from re-testing the transport's timing, which
 * `lib/realtime/client.test.ts` already owns.
 */
function createFakeFeed(): FakeFeed {
  const eventListeners = new Set<(event: LiveDeliveryEvent) => void>();
  const stateListeners = new Set<(state: RealtimeState) => void>();
  let state: RealtimeState = "idle";
  const connect = vi.fn();
  const close = vi.fn();

  return {
    feed: {
      get state() {
        return state;
      },
      lastEventAt: null,
      connect,
      close,
      subscribe(listener) {
        eventListeners.add(listener);
        return () => {
          eventListeners.delete(listener);
        };
      },
      subscribeState(listener) {
        stateListeners.add(listener);
        return () => {
          stateListeners.delete(listener);
        };
      },
    },
    connect,
    close,
    emit(event) {
      for (const listener of [...eventListeners]) listener(event);
    },
    setState(next) {
      state = next;
      for (const listener of [...stateListeners]) listener(next);
    },
  };
}

let eventSeq = 0;
function makeEvent(overrides: Partial<LiveDeliveryEvent> = {}): LiveDeliveryEvent {
  eventSeq += 1;
  return {
    deliveryId: `00000000-0000-4000-8000-${String(eventSeq).padStart(12, "0")}`,
    endpointId: "11111111-1111-4111-8111-111111111111",
    state: "success",
    latencyMs: 120,
    error: null,
    receivedAt: new Date(),
    ...overrides,
  };
}

/** What the last-mounted probe saw through the context. Captured in an effect
    rather than during render — the same discipline the harness's own
    `CaptureClient` follows, and the purity lint enforces it here too. */
let seenFeed: DeliveryFeed | null = null;
function Probe() {
  const { feed } = useRealtimeFeed();
  useEffect(() => {
    seenFeed = feed;
  }, [feed]);
  return null;
}

function keyCalls(spy: ReturnType<typeof vi.spyOn>, key: readonly unknown[]): number {
  return spy.mock.calls.filter(
    (call: unknown[]) =>
      JSON.stringify((call[0] as { queryKey?: readonly unknown[] } | undefined)?.queryKey) ===
      JSON.stringify(key),
  ).length;
}

beforeEach(() => {
  seenFeed = null;
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("RealtimeFeedProvider", () => {
  it("creates one connected feed and publishes it to consumers", () => {
    const fake = createFakeFeed();
    const createFeed = vi.fn(() => fake.feed);

    const { rerender } = render(
      <Harness>
        <RealtimeFeedProvider workspaceId={WORKSPACE_A} createFeed={createFeed}>
          <Probe />
        </RealtimeFeedProvider>
      </Harness>,
    );

    expect(createFeed).toHaveBeenCalledTimes(1);
    expect(createFeed).toHaveBeenCalledWith(WORKSPACE_A);
    expect(fake.connect).toHaveBeenCalledTimes(1);
    expect(seenFeed).toBe(fake.feed);

    // A re-render with the same workspace must not redial — one socket, ever.
    rerender(
      <Harness>
        <RealtimeFeedProvider workspaceId={WORKSPACE_A} createFeed={createFeed}>
          <Probe />
        </RealtimeFeedProvider>
      </Harness>,
    );

    expect(createFeed).toHaveBeenCalledTimes(1);
    expect(fake.close).not.toHaveBeenCalled();
  });

  it("closes the old feed and dials the new workspace on a switch", () => {
    const feeds: FakeFeed[] = [];
    const createFeed = vi.fn(() => {
      const fake = createFakeFeed();
      feeds.push(fake);
      return fake.feed;
    });

    const { rerender } = render(
      <Harness>
        <RealtimeFeedProvider workspaceId={WORKSPACE_A} createFeed={createFeed}>
          <Probe />
        </RealtimeFeedProvider>
      </Harness>,
    );

    rerender(
      <Harness>
        <RealtimeFeedProvider workspaceId={WORKSPACE_B} createFeed={createFeed}>
          <Probe />
        </RealtimeFeedProvider>
      </Harness>,
    );

    expect(createFeed).toHaveBeenNthCalledWith(1, WORKSPACE_A);
    expect(createFeed).toHaveBeenNthCalledWith(2, WORKSPACE_B);
    expect(feeds[0]!.close).toHaveBeenCalledTimes(1);
    expect(feeds[1]!.close).not.toHaveBeenCalled();
    expect(seenFeed).toBe(feeds[1]!.feed);
  });

  it("closes the feed on unmount", () => {
    const fake = createFakeFeed();
    const createFeed = () => fake.feed;

    const { unmount } = render(
      <Harness>
        <RealtimeFeedProvider workspaceId={WORKSPACE_A} createFeed={createFeed}>
          <Probe />
        </RealtimeFeedProvider>
      </Harness>,
    );

    unmount();

    expect(fake.close).toHaveBeenCalledTimes(1);
  });

  it("reconciles on every open: deliveries and the analytics namespace are invalidated", () => {
    const fake = createFakeFeed();
    const createFeed = () => fake.feed;

    render(
      <Harness>
        <RealtimeFeedProvider workspaceId={WORKSPACE_A} createFeed={createFeed}>
          <Probe />
        </RealtimeFeedProvider>
      </Harness>,
    );

    const spy = vi.spyOn(harnessClient(), "invalidateQueries");

    act(() => fake.setState("open"));

    // The WHOLE analytics namespace, not just the overview — the derived
    // series and per-endpoint rollups went equally stale during the gap.
    expect(keyCalls(spy, deliveryKeys.all)).toBe(1);
    expect(keyCalls(spy, analyticsKeys.all)).toBe(1);

    // *Every* open, not just the first — a reconnect is exactly when the tail
    // has a gap to fill.
    act(() => fake.setState("backoff"));
    act(() => fake.setState("open"));

    expect(keyCalls(spy, deliveryKeys.all)).toBe(2);
    expect(keyCalls(spy, analyticsKeys.all)).toBe(2);

    // Non-open transitions reconcile nothing.
    act(() => fake.setState("offline"));
    expect(keyCalls(spy, deliveryKeys.all)).toBe(2);
  });

  it("nudges the overview at most once per window while events stream", () => {
    vi.useFakeTimers();
    const fake = createFakeFeed();
    const createFeed = () => fake.feed;

    render(
      <Harness>
        <RealtimeFeedProvider workspaceId={WORKSPACE_A} createFeed={createFeed}>
          <Probe />
        </RealtimeFeedProvider>
      </Harness>,
    );

    const spy = vi.spyOn(harnessClient(), "invalidateQueries");

    // Leading edge: the first outcome after a quiet spell refreshes at once.
    act(() => {
      fake.emit(makeEvent());
      fake.emit(makeEvent());
      fake.emit(makeEvent());
    });
    expect(keyCalls(spy, analyticsKeys.overview())).toBe(1);

    // Still inside the window: the storm coalesces.
    act(() => vi.advanceTimersByTime(14_000));
    act(() => fake.emit(makeEvent()));
    expect(keyCalls(spy, analyticsKeys.overview())).toBe(1);

    // Past the window: one more.
    act(() => vi.advanceTimersByTime(1_500));
    act(() => fake.emit(makeEvent()));
    expect(keyCalls(spy, analyticsKeys.overview())).toBe(2);
  });
});
