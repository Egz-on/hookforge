"use client";

import { useQueryClient } from "@tanstack/react-query";
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";

import { analyticsKeys } from "@/features/analytics/keys";
import { deliveryKeys } from "@/features/deliveries/keys";
import { getAccessToken } from "@/lib/api/access-token";
import { getFreshAccessToken } from "@/lib/api/auth-refresh";
import { deliveryStreamUrl } from "@/lib/api/ws-url";
import { createDeliveryFeed, type DeliveryFeed } from "@/lib/realtime/client";

/**
 * One socket per workspace, and the only place in app code that ever creates
 * one.
 *
 * Opening a feed per page — or per component — would multiply server-side
 * subscriptions and Redis fan-out for zero benefit: every consumer wants the
 * same workspace stream. So this provider owns exactly one `DeliveryFeed`, and
 * the hooks beside it (`useDeliveryStream`, `useConnectionStatus`,
 * `useWireBoard`) all read it through this context.
 *
 * The *gate* that decides whether a feed should exist at all — is anybody
 * signed in, and to which workspace — deliberately does not live here. Session
 * and workspace are the auth slice's contexts, and a feature may not reach into
 * another feature's providers (the boundaries rule the whole tree is built on),
 * so the gate is app-layer composition: `app/(app)/realtime-provider.tsx` reads
 * both and mounts this with a concrete `workspaceId`. This file only knows how
 * to run a feed it was told to run.
 *
 * **Reconciliation** (faza4.md § C): Redis pub/sub is at-most-once — a client
 * that was disconnected when an outcome was published simply never hears it,
 * and the transport deliberately retries no frame. The DB is truth, the socket
 * is a tail. So every transition to `open` — the first connect and every
 * reconnect — invalidates the deliveries list and the analytics overview: the
 * tail resumes live while whatever the disconnect swallowed fills back in from
 * REST. Nothing on this screen may ever conclude "all healthy" from the stream
 * alone; a missed `dead_letter` during a two-second blip would otherwise hide a
 * failure until the next hard refresh.
 */

export interface RealtimeFeedContextValue {
  /** The workspace's one feed, or `null` when no session has earned one. */
  feed: DeliveryFeed | null;
}

/**
 * A default value rather than a `null`-and-throw context: the app-layer gate
 * renders its children *directly* when there is no session, so every consumer
 * must work unprovided — and "no provider" and "no feed yet" are deliberately
 * the same answer, because both mean "there is nothing to subscribe to".
 */
const NO_FEED: RealtimeFeedContextValue = { feed: null };

const RealtimeFeedContext = createContext<RealtimeFeedContextValue>(NO_FEED);

export function useRealtimeFeed(): RealtimeFeedContextValue {
  return useContext(RealtimeFeedContext);
}

/**
 * How often a busy stream may nudge the overview tiles. The stream is the fast
 * path for the *board*; the tiles are server-computed numbers, and refetching
 * them per frame would turn every open dashboard into a polling client with
 * extra steps. Leading-edge on purpose: the first outcome after a quiet spell
 * refreshes the tiles immediately, the storm behind it coalesces into one
 * refetch per window, and the overview hook's own slow `refetchInterval`
 * backstops a window whose trailing events never got a follow-up.
 */
const OVERVIEW_NUDGE_MS = 15_000;

/**
 * The default factory, split out so tests can swap the whole transport: a feed
 * built on `FakeWebSocket` goes in through `createFeed` and none of this file's
 * behaviour changes. `getToken` prefers the in-memory token and falls back to
 * the single-flight refresh — never `sessionRefresh` directly, which is how two
 * callers rotate one refresh token and get every session revoked as theft.
 */
function createBrowserFeed(workspaceId: string): DeliveryFeed {
  return createDeliveryFeed({
    url: deliveryStreamUrl(),
    getToken: async () => getAccessToken() ?? getFreshAccessToken(),
    refreshToken: getFreshAccessToken,
    workspaceId,
  });
}

/**
 * The feed is created, connected and closed by an *effect* — StrictMode's
 * mount/unmount/remount must open and cleanly close a socket each time, and a
 * feed created during render would leak its window listeners on every render
 * React discards. But an effect's product is invisible to render, and
 * `react-hooks/set-state-in-effect` (rightly) forbids the `setState` that
 * would announce it. This holder is the sanctioned bridge: the effect publishes
 * into it, and render reads it through `useSyncExternalStore`, which exists for
 * exactly this "external thing changed outside a render" shape.
 */
interface FeedHolder {
  subscribe(listener: () => void): () => void;
  read(): DeliveryFeed | null;
  publish(feed: DeliveryFeed | null): void;
}

function createFeedHolder(): FeedHolder {
  let current: DeliveryFeed | null = null;
  const listeners = new Set<() => void>();

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    read: () => current,
    publish(feed) {
      if (current === feed) return;
      current = feed;
      // Copied before iterating: a listener that unsubscribes itself while
      // being notified would otherwise mutate the set mid-iteration.
      for (const listener of [...listeners]) listener();
    },
  };
}

/** The server has no socket to offer, and saying so keeps hydration quiet. */
const readNoFeed = () => null;

export interface RealtimeFeedProviderProps {
  /**
   * `null` means "no session has earned a feed yet" — the provider stays
   * mounted and publishes no feed. A nullable prop rather than conditional
   * mounting, because the app-layer gate must never change the TREE's shape
   * when identity settles: swapping a bare subtree for a wrapped one remounts
   * everything below it, and identity can settle seconds late on a loaded
   * machine — mid-interaction, with a dialog open.
   */
  workspaceId: string | null;
  /**
   * Test seam. Production code never passes it — the browser factory above is
   * the one-socket rule made concrete — but a unit test hands in a feed built
   * on `FakeWebSocket` (or a hand-rolled double) and drives it by hand.
   */
  createFeed?: (workspaceId: string) => DeliveryFeed;
  children: ReactNode;
}

export function RealtimeFeedProvider({
  workspaceId,
  createFeed,
  children,
}: RealtimeFeedProviderProps) {
  const queryClient = useQueryClient();

  // `useState` for the lazy once-per-mount init, never read the setter: a ref
  // would also fit, but render needs the holder's functions (the store hook's
  // arguments) and `react-hooks/refs` rightly forbids reading a ref in render.
  const [holder] = useState(createFeedHolder);

  useEffect(() => {
    // No workspace, no socket — but the effect still ran, so a workspace that
    // ARRIVES later (identity settling after first paint) creates the feed
    // through the ordinary dependency change, and one that leaves closes it
    // through the ordinary cleanup.
    if (workspaceId === null) return;

    const build = createFeed ?? createBrowserFeed;
    const feed = build(workspaceId);

    const unsubscribeState = feed.subscribeState((state) => {
      if (state !== "open") return;
      // The reconcile step, on *every* open (see the file docblock): the
      // deliveries namespace wholesale — list, detail and attempts were all
      // readable while the gap happened — and the whole analytics namespace,
      // because the derived series and per-endpoint rollups went just as stale
      // as the overview during the gap. `invalidateQueries` refetches only
      // *active* queries by default, so the cost is bounded to what is on
      // screen.
      void queryClient.invalidateQueries({ queryKey: deliveryKeys.all });
      void queryClient.invalidateQueries({ queryKey: analyticsKeys.all });
    });

    // The throttle clock lives in the closure, not in React: a hundred events
    // a second must move one number, never a state hook.
    let lastNudgeAt = 0;
    const unsubscribeEvents = feed.subscribe(() => {
      const now = Date.now();
      if (now - lastNudgeAt < OVERVIEW_NUDGE_MS) return;
      lastNudgeAt = now;
      void queryClient.invalidateQueries({ queryKey: analyticsKeys.overview() });
    });

    feed.connect();
    holder.publish(feed);

    return () => {
      // Unpublish before closing, so no consumer can subscribe to a feed whose
      // listener sets `close()` is about to clear.
      holder.publish(null);
      unsubscribeState();
      unsubscribeEvents();
      feed.close();
    };
    // A workspace switch tears the socket down and dials the new scope — the
    // backend derives its subscription from the handshake, so there is no
    // "resubscribe" short of a reconnect.
  }, [workspaceId, createFeed, queryClient, holder]);

  const feed = useSyncExternalStore(holder.subscribe, holder.read, readNoFeed);

  const value = useMemo<RealtimeFeedContextValue>(() => ({ feed }), [feed]);

  return <RealtimeFeedContext.Provider value={value}>{children}</RealtimeFeedContext.Provider>;
}
