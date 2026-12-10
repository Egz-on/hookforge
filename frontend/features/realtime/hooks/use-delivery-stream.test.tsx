import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";

import type { LiveDeliveryEvent } from "@/lib/domain/types";
import type { DeliveryFeed, RealtimeState } from "@/lib/realtime/client";
import { Harness } from "@/tests/harness";

import { RealtimeFeedProvider } from "../providers/realtime-provider";

import { useDeliveryStream } from "./use-delivery-stream";

/**
 * The read-side facade: status through `useSyncExternalStore`, subscribe as a
 * pass-through, and — the case that earns its own tests — graceful nothing
 * when no provider (and therefore no session) exists at all.
 */

const WORKSPACE = "b3d47e18-0a52-4f96-8c7d-1e5b9a2c6403";

interface FakeFeed {
  feed: DeliveryFeed;
  emit(event: LiveDeliveryEvent): void;
  setState(next: RealtimeState): void;
  setLastEventAt(value: number | null): void;
}

function createFakeFeed(): FakeFeed {
  const eventListeners = new Set<(event: LiveDeliveryEvent) => void>();
  const stateListeners = new Set<(state: RealtimeState) => void>();
  let state: RealtimeState = "idle";
  let lastEventAt: number | null = null;

  return {
    feed: {
      get state() {
        return state;
      },
      get lastEventAt() {
        return lastEventAt;
      },
      connect: vi.fn(),
      close: vi.fn(),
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
    emit(event) {
      for (const listener of [...eventListeners]) listener(event);
    },
    setState(next) {
      state = next;
      for (const listener of [...stateListeners]) listener(next);
    },
    setLastEventAt(value) {
      lastEventAt = value;
    },
  };
}

function makeEvent(): LiveDeliveryEvent {
  return {
    deliveryId: "2c7e4a91-6d35-4f82-b0c9-8e1a5d47f206",
    endpointId: "11111111-1111-4111-8111-111111111111",
    state: "dead_letter",
    latencyMs: 512,
    error: "http_500",
    receivedAt: new Date(),
  };
}

function makeWrapper(fake: FakeFeed) {
  const createFeed = () => fake.feed;
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <Harness>
        <RealtimeFeedProvider workspaceId={WORKSPACE} createFeed={createFeed}>
          {children}
        </RealtimeFeedProvider>
      </Harness>
    );
  };
}

describe("useDeliveryStream", () => {
  it("reports idle and a working no-op subscribe with no provider at all", () => {
    const { result } = renderHook(() => useDeliveryStream());

    expect(result.current.status).toBe("idle");
    expect(result.current.lastEventAt).toBeNull();

    const listener = vi.fn();
    const unsubscribe = result.current.subscribe(listener);
    expect(listener).not.toHaveBeenCalled();
    // The no-op unsubscribe must be callable — consumers clean up unconditionally.
    expect(() => unsubscribe()).not.toThrow();
  });

  it("tracks the feed's state transitions", () => {
    const fake = createFakeFeed();
    const { result } = renderHook(() => useDeliveryStream(), { wrapper: makeWrapper(fake) });

    expect(result.current.status).toBe("idle");

    act(() => fake.setState("connecting"));
    expect(result.current.status).toBe("connecting");

    act(() => fake.setState("open"));
    expect(result.current.status).toBe("open");

    act(() => fake.setState("backoff"));
    expect(result.current.status).toBe("backoff");
  });

  it("passes subscriptions through to the feed", () => {
    const fake = createFakeFeed();
    const { result } = renderHook(() => useDeliveryStream(), { wrapper: makeWrapper(fake) });

    const events: LiveDeliveryEvent[] = [];
    const unsubscribe = result.current.subscribe((event) => events.push(event));

    act(() => fake.emit(makeEvent()));
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ state: "dead_letter", error: "http_500" });

    unsubscribe();
    act(() => fake.emit(makeEvent()));
    expect(events).toHaveLength(1);
  });

  it("surfaces lastEventAt as of the latest transition", () => {
    const fake = createFakeFeed();
    const { result } = renderHook(() => useDeliveryStream(), { wrapper: makeWrapper(fake) });

    fake.setLastEventAt(1_753_800_000_000);
    // The value rides the state subscription — a transition is what re-reads it.
    act(() => fake.setState("open"));

    expect(result.current.lastEventAt).toBe(1_753_800_000_000);
  });
});
