/**
 * Optional realtime delivery stream over `/ws/deliveries` (JWT-gated).
 *
 * Uses the global `WebSocket` (Node 22+, edge, browsers), falling back to the optional
 * `ws` peer dependency on a runtime without one. The short-lived access token rides
 * `?token=` because a WS handshake can't carry an Authorization header; the server
 * closes with `4401` on a bad token (faza4 ws route). Only reachable via
 * `hf.deliveries.stream()`.
 *
 * Auth-failure caveat: the server closes 4401 *before* accept(), which every ASGI
 * server delivers as an HTTP 403 handshake rejection — not a WS close frame. The
 * WHATWG `WebSocket` interface hides that HTTP status (browsers/undici report only
 * onerror + close 1006), so an invalid-token failure surfaces as a `TransportError`
 * there. When running on the Node `ws` peer dep the status leaks through the error
 * message, so we classify 401/403 as `AuthenticationError` (matching the Python SDK).
 */

import {
  AuthenticationError,
  AuthenticationRequiredError,
  HookforgeError,
  TransportError,
} from "./errors";
import { toDeliveryEvent, type DeliveryEvent } from "./models";
import type { Transport } from "./transport";

const WS_UNAUTHORIZED = 4401;

/**
 * Best-effort classification of a WebSocket `error` event. The Node `ws` library
 * reports a rejected handshake as `Error: Unexpected server response: 403`; browsers
 * and undici hide the status (spec), so those fall back to a generic transport error.
 * The 401/403 string only appears on a real HTTP rejection, so a network failure is
 * never misclassified as auth.
 */
export function failureFromWsError(event: unknown): HookforgeError {
  const holder = event as { message?: unknown; error?: { message?: unknown } };
  const message = String(holder?.message ?? holder?.error?.message ?? "");
  const match = /Unexpected server response: (401|403)/.exec(message);
  if (match) {
    const status = Number(match[1]);
    return new AuthenticationError("websocket authentication failed", {
      code: `http_${status}`,
      statusCode: status,
    });
  }
  return new TransportError("websocket transport error");
}

/** Derive the ws(s) URL. The WS route has no `/api/v1` prefix. */
export function wsUrl(
  baseUrl: string,
  token: string,
  workspaceId?: string,
): string {
  const trimmed = baseUrl.replace(/\/+$/, "");
  let origin: string;
  if (trimmed.startsWith("https://")) {
    origin = `wss://${trimmed.slice("https://".length)}`;
  } else if (trimmed.startsWith("http://")) {
    origin = `ws://${trimmed.slice("http://".length)}`;
  } else {
    origin = trimmed;
  }
  const workspace =
    workspaceId === undefined
      ? ""
      : `&workspace_id=${encodeURIComponent(workspaceId)}`;
  return `${origin}/ws/deliveries?token=${encodeURIComponent(token)}${workspace}`;
}

async function resolveWebSocket(): Promise<typeof WebSocket> {
  const globalWs: typeof WebSocket | undefined = globalThis.WebSocket;
  if (globalWs) return globalWs;
  try {
    const mod = await import("ws");
    return mod.default;
  } catch {
    throw new HookforgeError(
      "the realtime stream needs a WebSocket implementation: use Node 22+ or install `ws`",
    );
  }
}

export async function* streamDeliveries(
  transport: Transport,
): AsyncGenerator<DeliveryEvent> {
  const token = transport.accessToken;
  if (token === undefined) {
    throw new AuthenticationRequiredError(
      "the live delivery stream requires JWT (access_token) auth, not an API key",
    );
  }

  const WebSocketCtor = await resolveWebSocket();
  const socket = new WebSocketCtor(
    wsUrl(transport.base, token, transport.workspaceId),
  );

  const queue: string[] = [];
  let notify: (() => void) | null = null;
  let closed = false;
  let closeCode: number | null = null;
  let failure: unknown = null;

  const wake = (): void => {
    if (notify) {
      const resolve = notify;
      notify = null;
      resolve();
    }
  };

  socket.onmessage = (event: MessageEvent): void => {
    queue.push(
      typeof event.data === "string" ? event.data : String(event.data),
    );
    wake();
  };
  socket.onclose = (event: CloseEvent): void => {
    closed = true;
    closeCode = event.code;
    wake();
  };
  socket.onerror = (event: Event): void => {
    closed = true;
    failure = failureFromWsError(event);
    wake();
  };

  try {
    for (;;) {
      const message = queue.shift();
      if (message !== undefined) {
        let data: unknown;
        try {
          data = JSON.parse(message);
        } catch {
          throw new TransportError("invalid websocket JSON frame");
        }
        if (data && typeof data === "object") {
          const frame = data as Record<string, unknown>;
          if (frame.type === "heartbeat") continue;
          if (
            typeof frame.delivery_id === "string" &&
            typeof frame.endpoint_id === "string" &&
            typeof frame.status === "string"
          ) {
            yield toDeliveryEvent(frame);
            continue;
          }
        }
        throw new TransportError("invalid websocket delivery frame");
      }
      if (closed) {
        if (closeCode === WS_UNAUTHORIZED) {
          throw new AuthenticationError(
            "websocket authentication failed (close 4401)",
            { code: "http_4401", statusCode: WS_UNAUTHORIZED },
          );
        }
        if (failure) throw failure;
        return;
      }
      await new Promise<void>((resolve) => {
        notify = resolve;
      });
    }
  } finally {
    try {
      socket.close();
    } catch {
      // best-effort teardown
    }
  }
}
