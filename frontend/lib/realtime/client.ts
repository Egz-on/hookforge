import { z } from "zod";

import type { LiveDeliveryEvent } from "@/lib/domain/types";

import { BASE_DELAY_MS, MAX_DELAY_MS, STABILITY_WINDOW_MS, nextDelayMs } from "./backoff";

/**
 * The live-feed seam, made real.
 *
 * Phase 2 reserved this file as a no-op port; Phase 4 fills it with the actual
 * transport: one native `WebSocket` to `GET /ws/deliveries`, authenticated
 * *before* `accept()` by a short-lived access token in the query string —
 * a browser socket cannot carry an `Authorization` header, and the backend
 * closes `4401` without ever subscribing when the token fails. The client owns
 * three timers and one rule: **the DB is truth, the socket is a tail.**
 *
 * What it deliberately does not own:
 *
 * - **Tokens.** `lib/realtime` may not import `lib/api` (the same boundary that
 *   keeps components off the fetcher), so the credential arrives as two
 *   injected callbacks — `getToken` for the cheap current-or-refreshed read,
 *   `refreshToken` for the forced refresh a `4401` demands. The feature layer
 *   wires them to the auth store's single-flight refresh; this file never
 *   learns where tokens live.
 * - **Truth.** Redis pub/sub is at-most-once: a client that was disconnected
 *   when an outcome was published simply never hears it. So every `open` is
 *   announced to `subscribeState` listeners, and the feature layer answers by
 *   invalidating the REST queries — the tail resumes live while the gap fills
 *   from the DB. Nothing in here retries a *frame*.
 *
 * Reconnection is exponential backoff with full jitter (see `./backoff`),
 * except for `4401`, which is an auth problem rather than a network one: one
 * silent refresh-and-reconnect, and a second `4401` stops the loop and reports
 * `unauthorized` — hammering a handshake with a token the server keeps
 * rejecting is how a bug becomes a login-page DoS.
 *
 * The watchdog exists because a half-open TCP socket can sit silent forever
 * without firing `close`, and protocol-level ping/pong is invisible to browser
 * JavaScript. Every inbound frame rearms the timer — including the server's
 * 20s `{"type":"heartbeat"}` frames, which exist precisely so that a QUIET
 * workspace is distinguishable from a dead connection (they rearm the watchdog
 * below, then fall out of the Zod parse as any unknown frame does). Silence
 * past the deadline therefore really means half-open, and forces a clean
 * close-and-reconnect.
 */

/**
 * `connecting` arrived with the handshake that makes it real, as the Phase 2
 * placeholder promised. The reconnect loop's phases are distinct states rather
 * than a boolean because consumers treat them differently: `backoff` and
 * `refreshing` are both "reconnecting" to a user, but `unauthorized` must stop
 * the loop and `offline` must wait for the browser rather than a timer.
 */
export type RealtimeState =
  "idle" | "connecting" | "open" | "backoff" | "refreshing" | "offline" | "unauthorized" | "closed";

export type DeliveryEventListener = (event: LiveDeliveryEvent) => void;
export type RealtimeStateListener = (state: RealtimeState) => void;

export interface DeliveryFeed {
  readonly state: RealtimeState;
  /** Epoch ms of the last valid frame, or null before the first. */
  readonly lastEventAt: number | null;
  connect(): void;
  close(): void;
  /** Returns the unsubscribe — the caller never has to hold on to its own listener. */
  subscribe(listener: DeliveryEventListener): () => void;
  /** State transitions, for `useSyncExternalStore` and the reconcile-on-open hook. */
  subscribeState(listener: RealtimeStateListener): () => void;
}

export interface DeliveryFeedOptions {
  /** Absolute `ws(s)://…/ws/deliveries` URL; the token is appended per attempt. */
  url: string;
  /**
   * The access token for the next handshake — the cheap path. May resolve from
   * memory or refresh under the auth layer's single-flight lock; a rejection
   * means "no session" and surfaces as `unauthorized`.
   */
  getToken(): Promise<string>;
  /** Forced refresh after a `4401` said the cheap token was no good. */
  refreshToken(): Promise<string>;
  /** Scopes the stream when the user belongs to more than one workspace. */
  workspaceId?: string | null;
  /** Injectable for tests; defaults to the platform's. */
  webSocket?: new (url: string) => WebSocket;
  /** Frame-silence deadline before the socket is declared half-open. */
  watchdogMs?: number;
  baseDelayMs?: number;
  capDelayMs?: number;
  stabilityMs?: number;
  random?: () => number;
}

/**
 * The wire frame, exactly as the backend's Redis publisher serialises it.
 * `status` is an enum rather than the response-schema free string because a
 * frame is a pulse, not a page: an unknown status here costs one animation the
 * next reconcile repaints, whereas rejecting a *response* blanks a screen. The
 * stream emits outcomes only — `pending` never travels.
 */
const deliveryStatusEventSchema = z.object({
  delivery_id: z.uuid(),
  endpoint_id: z.uuid(),
  status: z.enum(["success", "failed", "dead_letter"]),
  latency_ms: z.number().int().nullable(),
  error: z.string().nullable(),
});

/** Parse one raw frame; null for anything malformed — a bad frame must never throw. */
export function parseDeliveryFrame(raw: unknown, receivedAt: Date): LiveDeliveryEvent | null {
  if (typeof raw !== "string") return null;

  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }

  const frame = deliveryStatusEventSchema.safeParse(data);
  if (!frame.success) return null;

  return {
    deliveryId: frame.data.delivery_id,
    endpointId: frame.data.endpoint_id,
    state: frame.data.status,
    latencyMs: frame.data.latency_ms,
    error: frame.data.error,
    receivedAt,
  };
}

/** The backend's app-defined close code for a failed handshake (before accept). */
export const WS_UNAUTHORIZED = 4401;

const DEFAULT_WATCHDOG_MS = 45_000;

export function createDeliveryFeed(options: DeliveryFeedOptions): DeliveryFeed {
  const {
    url,
    getToken,
    refreshToken,
    workspaceId = null,
    webSocket: WebSocketCtor = WebSocket,
    watchdogMs = DEFAULT_WATCHDOG_MS,
    baseDelayMs = BASE_DELAY_MS,
    capDelayMs = MAX_DELAY_MS,
    stabilityMs = STABILITY_WINDOW_MS,
    random = Math.random,
  } = options;

  const eventListeners = new Set<DeliveryEventListener>();
  const stateListeners = new Set<RealtimeStateListener>();

  let state: RealtimeState = "idle";
  let socket: WebSocket | null = null;
  let attempt = 0;
  let lastEventAt: number | null = null;
  /** One refresh per connection: reset on a successful open, spent on a 4401. */
  let refreshSpent = false;
  /**
   * Bumped by anything that abandons the current connection (close, offline,
   * a fresh connect). A socket's callbacks capture their generation and go
   * silent when it is stale — the async gaps (token fetch, refresh) make this
   * the only reliable way to stop a superseded attempt from acting.
   */
  let generation = 0;

  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let watchdogTimer: ReturnType<typeof setTimeout> | null = null;
  let stabilityTimer: ReturnType<typeof setTimeout> | null = null;

  function setState(next: RealtimeState): void {
    if (state === next) return;
    state = next;
    for (const listener of [...stateListeners]) listener(next);
  }

  function clearTimers(): void {
    if (reconnectTimer !== null) clearTimeout(reconnectTimer);
    if (watchdogTimer !== null) clearTimeout(watchdogTimer);
    if (stabilityTimer !== null) clearTimeout(stabilityTimer);
    reconnectTimer = watchdogTimer = stabilityTimer = null;
  }

  function armWatchdog(myGeneration: number): void {
    if (watchdogTimer !== null) clearTimeout(watchdogTimer);
    watchdogTimer = setTimeout(() => {
      if (myGeneration !== generation) return;
      // Half-open: nothing arrived for the whole deadline and `close` never
      // fired. Closing locally routes us through the ordinary reconnect path.
      socket?.close();
    }, watchdogMs);
  }

  function dropSocket(): void {
    if (socket === null) return;
    const dying = socket;
    socket = null;
    dying.onopen = dying.onmessage = dying.onclose = dying.onerror = null;
    try {
      dying.close();
    } catch {
      // A socket that refuses to close is already dead.
    }
  }

  function scheduleReconnect(): void {
    const delay = nextDelayMs(attempt, random, baseDelayMs, capDelayMs);
    attempt += 1;
    setState("backoff");
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      void openConnection();
    }, delay);
  }

  function handleAuthClose(): void {
    if (refreshSpent) {
      // The refreshed token was rejected too. This is not a network condition a
      // schedule can outwait; stop and let the app route to login.
      setState("unauthorized");
      return;
    }
    refreshSpent = true;
    setState("refreshing");
    const myGeneration = generation;
    refreshToken().then(
      () => {
        if (myGeneration !== generation) return;
        void openConnection();
      },
      () => {
        if (myGeneration !== generation) return;
        setState("unauthorized");
      },
    );
  }

  function handleClose(myGeneration: number, code: number): void {
    if (myGeneration !== generation) return;
    dropSocket();
    if (watchdogTimer !== null) clearTimeout(watchdogTimer);
    if (stabilityTimer !== null) clearTimeout(stabilityTimer);
    watchdogTimer = stabilityTimer = null;

    if (typeof navigator !== "undefined" && !navigator.onLine) {
      // No point scheduling timers against a browser that knows it is offline;
      // the `online` listener is what resumes.
      setState("offline");
      return;
    }
    if (code === WS_UNAUTHORIZED) {
      handleAuthClose();
      return;
    }
    scheduleReconnect();
  }

  async function openConnection(): Promise<void> {
    const myGeneration = generation;
    setState("connecting");

    let token: string;
    try {
      token = await getToken();
    } catch {
      if (myGeneration === generation) setState("unauthorized");
      return;
    }
    if (myGeneration !== generation) return;

    // Query-param auth is the contract: the backend validates before `accept()`
    // and a browser socket has no header to offer. Short-lived access token
    // only — the refresh token must never travel on a URL.
    const target = new URL(url);
    target.searchParams.set("token", token);
    if (workspaceId !== null) target.searchParams.set("workspace_id", workspaceId);

    const connection = new WebSocketCtor(target.toString());
    socket = connection;

    connection.onopen = () => {
      if (myGeneration !== generation) return;
      refreshSpent = false;
      setState("open");
      // The counter resets only once the connection has *stayed* open — a
      // flapping socket must keep climbing the schedule.
      stabilityTimer = setTimeout(() => {
        if (myGeneration === generation) attempt = 0;
      }, stabilityMs);
      armWatchdog(myGeneration);
    };

    connection.onmessage = (message: MessageEvent) => {
      if (myGeneration !== generation) return;
      armWatchdog(myGeneration);
      const event = parseDeliveryFrame(message.data, new Date());
      if (event === null) return;
      lastEventAt = event.receivedAt.getTime();
      for (const listener of [...eventListeners]) listener(event);
    };

    connection.onclose = (closeEvent: CloseEvent) => {
      handleClose(myGeneration, closeEvent.code);
    };

    // Errors always precede a close; the close handler owns the response.
    connection.onerror = () => {};
  }

  function handleOffline(): void {
    generation += 1;
    clearTimers();
    dropSocket();
    setState("offline");
  }

  function handleOnline(): void {
    if (state !== "offline") return;
    generation += 1;
    void openConnection();
  }

  if (typeof window !== "undefined") {
    window.addEventListener("offline", handleOffline);
    window.addEventListener("online", handleOnline);
  }

  return {
    get state() {
      return state;
    },

    get lastEventAt() {
      return lastEventAt;
    },

    connect() {
      if (state === "connecting" || state === "open" || state === "backoff") return;
      generation += 1;
      attempt = 0;
      refreshSpent = false;
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        setState("offline");
        return;
      }
      void openConnection();
    },

    close() {
      generation += 1;
      clearTimers();
      dropSocket();
      if (typeof window !== "undefined") {
        window.removeEventListener("offline", handleOffline);
        window.removeEventListener("online", handleOnline);
      }
      setState("closed");
      eventListeners.clear();
      stateListeners.clear();
    },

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
  };
}
