import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";

import type { DeliveryFeed, RealtimeState } from "@/lib/realtime/client";
import { Harness } from "@/tests/harness";

import { RealtimeFeedProvider } from "../providers/realtime-provider";

import { useConnectionStatus, type ConnectionStatus } from "./use-connection-status";

/**
 * The whole hook is the mapping table, so the test *is* the mapping table —
 * every transport state must resolve to one of the three words, with no state
 * left to fall through to `undefined`.
 */

const WORKSPACE = "b3d47e18-0a52-4f96-8c7d-1e5b9a2c6403";

interface FakeFeed {
  feed: DeliveryFeed;
  setState(next: RealtimeState): void;
}

function createFakeFeed(): FakeFeed {
  const stateListeners = new Set<(state: RealtimeState) => void>();
  let state: RealtimeState = "idle";

  return {
    feed: {
      get state() {
        return state;
      },
      lastEventAt: null,
      connect: vi.fn(),
      close: vi.fn(),
      subscribe: () => () => {},
      subscribeState(listener) {
        stateListeners.add(listener);
        return () => {
          stateListeners.delete(listener);
        };
      },
    },
    setState(next) {
      state = next;
      for (const listener of [...stateListeners]) listener(next);
    },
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

const MAPPING: ReadonlyArray<[RealtimeState, ConnectionStatus]> = [
  ["idle", "offline"],
  ["connecting", "reconnecting"],
  ["open", "live"],
  ["backoff", "reconnecting"],
  ["refreshing", "reconnecting"],
  ["offline", "offline"],
  ["unauthorized", "offline"],
  ["closed", "offline"],
];

describe("useConnectionStatus", () => {
  it.each(MAPPING)("maps %s to %s", (state, expected) => {
    const fake = createFakeFeed();
    const { result } = renderHook(() => useConnectionStatus(), { wrapper: makeWrapper(fake) });

    act(() => fake.setState(state));

    expect(result.current).toBe(expected);
  });

  it("reads offline with no provider — no session means nothing to reconnect", () => {
    const { result } = renderHook(() => useConnectionStatus());

    expect(result.current).toBe("offline");
  });
});
