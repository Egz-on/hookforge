import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";

import type { DeliveryState, LiveDeliveryEvent } from "@/lib/domain/types";
import type { DeliveryFeed, RealtimeState } from "@/lib/realtime/client";
import { Harness } from "@/tests/harness";

import { RealtimeFeedProvider } from "../providers/realtime-provider";

import { LIVE_FEED_CAPACITY, useWireBoard } from "./use-wire-board";

/**
 * The render-pressure contract: however many events land between two frames,
 * React commits once; the ring never exceeds its capacity; the counters keep
 * counting past eviction. The frame clock is stubbed so the test owns exactly
 * when a flush happens.
 */

const WORKSPACE = "b3d47e18-0a52-4f96-8c7d-1e5b9a2c6403";

interface FakeFeed {
  feed: DeliveryFeed;
  emit(event: LiveDeliveryEvent): void;
}

function createFakeFeed(): FakeFeed {
  const eventListeners = new Set<(event: LiveDeliveryEvent) => void>();
  const stateListeners = new Set<(state: RealtimeState) => void>();

  return {
    feed: {
      state: "open",
      lastEventAt: null,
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
  };
}

let eventSeq = 0;
function makeEvent(state: DeliveryState = "success"): LiveDeliveryEvent {
  eventSeq += 1;
  return {
    deliveryId: `00000000-0000-4000-8000-${String(eventSeq).padStart(12, "0")}`,
    endpointId: "11111111-1111-4111-8111-111111111111",
    state,
    latencyMs: 120,
    error: state === "success" ? null : "http_500",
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

/** The hand-cranked frame clock. */
let frameCallbacks: FrameRequestCallback[] = [];

function flushFrames() {
  act(() => {
    const callbacks = frameCallbacks;
    frameCallbacks = [];
    for (const callback of callbacks) callback(performance.now());
  });
}

beforeEach(() => {
  frameCallbacks = [];
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frameCallbacks.push(callback);
    return frameCallbacks.length;
  });
  vi.stubGlobal("cancelAnimationFrame", () => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useWireBoard", () => {
  it("buffers a burst and commits it as one render", () => {
    const fake = createFakeFeed();
    let renders = 0;
    const { result } = renderHook(
      () => {
        renders += 1;
        return useWireBoard();
      },
      { wrapper: makeWrapper(fake) },
    );

    const rendersBefore = renders;

    act(() => {
      for (let index = 0; index < 10; index += 1) fake.emit(makeEvent());
    });

    // Nothing committed yet: the burst is sitting in the buffer.
    expect(result.current.rows).toHaveLength(0);
    expect(renders).toBe(rendersBefore);

    flushFrames();

    // One frame, one commit, all ten rows.
    expect(result.current.rows).toHaveLength(10);
    expect(renders).toBe(rendersBefore + 1);
  });

  it("orders rows newest first", () => {
    const fake = createFakeFeed();
    const { result } = renderHook(() => useWireBoard(), { wrapper: makeWrapper(fake) });

    const first = makeEvent();
    const second = makeEvent();
    act(() => {
      fake.emit(first);
      fake.emit(second);
    });
    flushFrames();

    expect(result.current.rows[0]?.deliveryId).toBe(second.deliveryId);
    expect(result.current.rows[1]?.deliveryId).toBe(first.deliveryId);
  });

  it("caps the ring at its capacity while the counters keep counting", () => {
    const fake = createFakeFeed();
    const { result } = renderHook(() => useWireBoard(), { wrapper: makeWrapper(fake) });

    let newest: LiveDeliveryEvent | null = null;
    act(() => {
      for (let index = 0; index < LIVE_FEED_CAPACITY + 20; index += 1) {
        newest = makeEvent();
        fake.emit(newest);
      }
    });
    flushFrames();

    expect(result.current.rows).toHaveLength(LIVE_FEED_CAPACITY);
    expect(result.current.rows[0]?.deliveryId).toBe(newest!.deliveryId);
    // Evicted rows are still counted — "since mount" is the counters' sentence.
    expect(result.current.counters.success).toBe(LIVE_FEED_CAPACITY + 20);
  });

  it("tallies the counters by outcome", () => {
    const fake = createFakeFeed();
    const { result } = renderHook(() => useWireBoard(), { wrapper: makeWrapper(fake) });

    act(() => {
      fake.emit(makeEvent("success"));
      fake.emit(makeEvent("success"));
      fake.emit(makeEvent("failed"));
      fake.emit(makeEvent("dead_letter"));
      fake.emit(makeEvent("dead_letter"));
      fake.emit(makeEvent("dead_letter"));
    });
    flushFrames();

    expect(result.current.counters).toEqual({ success: 2, failed: 1, deadLetter: 3 });
    expect(result.current.rows).toHaveLength(6);
  });

  it("accumulates across multiple frames", () => {
    const fake = createFakeFeed();
    const { result } = renderHook(() => useWireBoard(), { wrapper: makeWrapper(fake) });

    act(() => fake.emit(makeEvent()));
    flushFrames();
    act(() => fake.emit(makeEvent()));
    flushFrames();

    expect(result.current.rows).toHaveLength(2);
    expect(result.current.counters.success).toBe(2);
  });

  it("falls back to an immediate commit when no frame clock exists", () => {
    vi.stubGlobal("requestAnimationFrame", undefined);

    const fake = createFakeFeed();
    const { result } = renderHook(() => useWireBoard(), { wrapper: makeWrapper(fake) });

    act(() => fake.emit(makeEvent()));

    // No frame to wait for: the commit happened inline. Uncoalesced, correct.
    expect(result.current.rows).toHaveLength(1);
  });
});
