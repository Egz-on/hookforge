import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";

import { NO_DELIVERY_FILTERS, type DeliveryFilters } from "@/lib/domain/delivery-filters";
import type { LiveDeliveryEvent } from "@/lib/domain/types";
import type { DeliveryFeed } from "@/lib/realtime/client";
import { Harness, authenticateForTests } from "@/tests/harness";

import { RealtimeFeedProvider } from "../providers/realtime-provider";
import { useNewOutcomes } from "./use-new-outcomes";

/**
 * The count behind the board's "N new outcomes" pill: tallied from the stream,
 * published once a second, scoped to the filters, and silent when the stream
 * cannot place an outcome in the view at all.
 */

const WORKSPACE = "b3d47e18-0a52-4f96-8c7d-1e5b9a2c6403";
const ORDERS = "6f1c9a2e-5b47-4d0e-9c31-2a8f7b6d41c5";
const OPS = "9a2f5d61-7c38-4b0a-95e2-6d41c8f3b70e";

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
  const emit = (state: LiveDeliveryEvent["state"], endpointId = ORDERS) => {
    for (const listener of listeners) {
      listener({
        deliveryId: crypto.randomUUID(),
        endpointId,
        state,
        latencyMs: 100,
        error: null,
        receivedAt: new Date(),
      });
    }
  };
  return { feed, emit };
}

function setup(initial: DeliveryFilters = NO_DELIVERY_FILTERS) {
  const { feed, emit } = createManualFeed();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <Harness>
      <RealtimeFeedProvider workspaceId={WORKSPACE} createFeed={() => feed}>
        {children}
      </RealtimeFeedProvider>
    </Harness>
  );
  const view = renderHook(({ filters }) => useNewOutcomes(filters), {
    wrapper,
    initialProps: { filters: initial },
  });
  const tick = () =>
    act(() => {
      vi.advanceTimersByTime(1000);
    });
  return { ...view, emit, tick };
}

beforeEach(() => {
  authenticateForTests();
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("useNewOutcomes", () => {
  it("counts outcomes, publishing once a second rather than per frame", () => {
    const { result, emit, tick } = setup();
    expect(result.current.count).toBe(0);

    act(() => {
      emit("success");
      emit("failed");
      emit("dead_letter");
    });
    expect(result.current.count).toBe(0);

    tick();
    expect(result.current.count).toBe(3);
  });

  it("counts only outcomes the filtered view could show", () => {
    const { result, emit, tick } = setup({ ...NO_DELIVERY_FILTERS, endpointId: ORDERS });

    act(() => {
      emit("success", ORDERS);
      emit("success", OPS);
    });
    tick();
    expect(result.current.count).toBe(1);
  });

  it("starts again from zero when the view is reloaded", () => {
    const { result, emit, tick } = setup();

    act(() => emit("success"));
    tick();
    expect(result.current.count).toBe(1);

    act(() => result.current.reset());
    expect(result.current.count).toBe(0);
    tick();
    expect(result.current.count).toBe(0);
  });

  it("never carries the old view's count onto a new filter", () => {
    const { result, emit, tick, rerender } = setup();

    act(() => emit("success"));
    tick();
    expect(result.current.count).toBe(1);

    rerender({ filters: { ...NO_DELIVERY_FILTERS, status: "dead_letter" } });
    expect(result.current.count).toBe(0);
    tick();
    expect(result.current.count).toBe(0);
  });

  it("clears when the view reloads for any reason, not only through reset", () => {
    const { feed, emit } = createManualFeed();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <Harness>
        <RealtimeFeedProvider workspaceId={WORKSPACE} createFeed={() => feed}>
          {children}
        </RealtimeFeedProvider>
      </Harness>
    );
    const { result, rerender } = renderHook(
      ({ loadedAt }) => useNewOutcomes(NO_DELIVERY_FILTERS, loadedAt),
      { wrapper, initialProps: { loadedAt: 1000 } },
    );

    act(() => emit("success"));
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(result.current.count).toBe(1);

    // A replay's invalidation refetched the list: a new `loadedAt`.
    rerender({ loadedAt: 2000 });
    expect(result.current.count).toBe(0);
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(result.current.count).toBe(0);
  });

  it("says nothing at all once a date bound makes the stream unable to tell", () => {
    const { result, emit, tick } = setup({ ...NO_DELIVERY_FILTERS, since: "2026-07-01" });

    act(() => emit("success"));
    tick();
    expect(result.current.count).toBeNull();
  });
});
