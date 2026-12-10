import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";

import type { LiveDeliveryEvent } from "@/lib/domain/types";
import type { DeliveryFeed } from "@/lib/realtime/client";

import { RealtimeFeedProvider } from "../providers/realtime-provider";
import { Harness, authenticateForTests } from "@/tests/harness";

import { RATE_WINDOW_SECONDS, useOutcomeRate } from "./use-outcome-rate";

/**
 * The strip's data: outcomes tallied per second from the stream, published
 * once a second, oldest first, always the same length.
 */

const WORKSPACE = "b3d47e18-0a52-4f96-8c7d-1e5b9a2c6403";

function createManualFeed() {
  const listeners = new Set<(event: LiveDeliveryEvent) => void>();
  const feed: DeliveryFeed = {
    state: "open",
    lastEventAt: null,
    connect: vi.fn(),
    close: vi.fn(),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    subscribeState: () => () => {},
  };
  const emit = (state: LiveDeliveryEvent["state"]) => {
    for (const listener of listeners) {
      listener({
        deliveryId: crypto.randomUUID(),
        endpointId: "6f1c9a2e-5b47-4d0e-9c31-2a8f7b6d41c5",
        state,
        latencyMs: 100,
        error: state === "success" ? null : "http_500",
        receivedAt: new Date(),
      });
    }
  };
  return { feed, emit };
}

beforeEach(() => {
  authenticateForTests();
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("useOutcomeRate", () => {
  it("tallies landed and failed outcomes into one-second buckets", () => {
    const { feed, emit } = createManualFeed();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <Harness>
        <RealtimeFeedProvider workspaceId={WORKSPACE} createFeed={() => feed}>
          {children}
        </RealtimeFeedProvider>
      </Harness>
    );

    const { result } = renderHook(() => useOutcomeRate(), { wrapper });
    expect(result.current.series).toHaveLength(RATE_WINDOW_SECONDS);
    expect(result.current.series.every((b) => b.ok === 0 && b.failed === 0)).toBe(true);

    act(() => {
      emit("success");
      emit("success");
      emit("failed");
      emit("dead_letter");
    });
    // Nothing is published until the second closes.
    expect(result.current.series.at(-1)).toEqual({ ok: 0, failed: 0 });

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(result.current.series).toHaveLength(RATE_WINDOW_SECONDS);
    expect(result.current.series.at(-1)).toEqual({ ok: 2, failed: 2 });

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    // A quiet second is a zero bucket, and the old one moved one slot left.
    expect(result.current.series.at(-1)).toEqual({ ok: 0, failed: 0 });
    expect(result.current.series.at(-2)).toEqual({ ok: 2, failed: 2 });
  });
});
