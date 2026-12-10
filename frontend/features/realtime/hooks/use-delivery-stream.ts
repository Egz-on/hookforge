"use client";

import { useCallback, useSyncExternalStore } from "react";

import type { LiveDeliveryEvent } from "@/lib/domain/types";
import type { RealtimeState } from "@/lib/realtime/client";

import { useRealtimeFeed } from "../providers/realtime-provider";

/**
 * The stream, as a hook a screen can hold.
 *
 * Deliberately narrower than the feed itself: no `connect`, no `close` — the
 * provider owns the lifecycle, and a component that could hang up the
 * workspace's one socket would be a component that eventually does. What a
 * consumer gets is the three read-side facts: where the connection is, when it
 * last spoke, and a way to hear events.
 *
 * `status` goes through `useSyncExternalStore` because the feed is exactly the
 * shape that hook exists for — a value that changes outside React (a reconnect
 * timer firing, a server close) and must not be mirrored into state one paint
 * late. `lastEventAt` rides the same subscription: it moves on every frame
 * without any notification, so what render sees is the value as of the last
 * state transition or re-render — a diagnostic timestamp, deliberately not a
 * live clock, because re-rendering something per frame is the thing this whole
 * slice exists to avoid.
 */

export interface UseDeliveryStreamResult {
  /** `"idle"` when there is no feed at all — no session, no socket, no states. */
  status: RealtimeState;
  /** Epoch ms of the last frame the feed accepted, or null before the first. */
  lastEventAt: number | null;
  /**
   * Hears every live event; returns the unsubscribe. With no feed it accepts
   * the listener, hears nothing and returns a no-op — a dashboard rendered
   * before the session resolves must not have to guard its own wiring.
   */
  subscribe(listener: (event: LiveDeliveryEvent) => void): () => void;
}

const NOOP_UNSUBSCRIBE = () => {
  // There was nothing to subscribe to, so there is nothing to undo.
};

export function useDeliveryStream(): UseDeliveryStreamResult {
  const { feed } = useRealtimeFeed();

  const subscribeState = useCallback(
    (onStoreChange: () => void) => {
      if (feed === null) return NOOP_UNSUBSCRIBE;
      return feed.subscribeState(onStoreChange);
    },
    [feed],
  );

  const status = useSyncExternalStore<RealtimeState>(
    subscribeState,
    () => feed?.state ?? "idle",
    () => "idle",
  );

  const lastEventAt = useSyncExternalStore<number | null>(
    subscribeState,
    () => feed?.lastEventAt ?? null,
    () => null,
  );

  const subscribe = useCallback(
    (listener: (event: LiveDeliveryEvent) => void) => {
      if (feed === null) return NOOP_UNSUBSCRIBE;
      return feed.subscribe(listener);
    },
    [feed],
  );

  return { status, lastEventAt, subscribe };
}
