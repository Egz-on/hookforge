"use client";

import type { RealtimeState } from "@/lib/realtime/client";

import { useDeliveryStream } from "./use-delivery-stream";

/**
 * The transport's eight states folded into the three words a user should ever
 * see. The distinctions the client keeps — `backoff` versus `refreshing`,
 * `unauthorized` versus `closed` — are operational facts *it* needs (one waits
 * a timer, one must stop), not facts an operator can act on differently: to a
 * person watching the board, the connection is either speaking, trying to
 * speak, or not going to speak until something changes.
 *
 * `connecting` reads as "reconnecting" rather than earning a fourth word
 * because the first connect resolves in well under a second on any healthy
 * network — a distinct "connecting" state would exist to be missed.
 * `unauthorized` maps to "offline" for the indicator's honest scope: the pill
 * describes the *stream*, and the session's end is announced by the shell,
 * which is already routing to the login page while this renders its last frame.
 */
export type ConnectionStatus = "live" | "reconnecting" | "offline";

const STATUS_OF: Record<RealtimeState, ConnectionStatus> = {
  idle: "offline",
  connecting: "reconnecting",
  open: "live",
  backoff: "reconnecting",
  refreshing: "reconnecting",
  offline: "offline",
  unauthorized: "offline",
  closed: "offline",
};

export function useConnectionStatus(): ConnectionStatus {
  return STATUS_OF[useDeliveryStream().status];
}
