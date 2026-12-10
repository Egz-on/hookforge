import type { Page, WebSocketRoute } from "@playwright/test";

/**
 * The delivery stream, mocked at the Playwright layer.
 *
 * The REST fixtures ride through MSW (`mock-api.ts`), but MSW has no WebSocket
 * bridge into a real browser — `page.routeWebSocket` is Playwright's own
 * interception point, and in mock mode (never calling `connectToServer`) the
 * route *is* the server: the spec pushes frames with `send`, kills the
 * connection with `close`, and the app's client reconnects against the next
 * accept. That is exactly the surface the live-board specs need — emit an
 * outcome, drop the socket, watch the reconcile.
 *
 * One honesty note: the real backend closes `4401` **before** `accept()`, which
 * a browser may surface as a bare handshake failure rather than the app code.
 * The mock can only close an already-open socket, so a `rejectNextWith4401`
 * spec exercises the client's explicit 4401 path (refresh, reconnect, stop on
 * the second strike) — the strictly-rejected handshake looks like any network
 * failure and is covered by the ordinary reconnect specs.
 */

export interface MockStreamFrame {
  delivery_id: string;
  endpoint_id: string;
  status: "success" | "failed" | "dead_letter";
  latency_ms: number | null;
  error: string | null;
}

export interface MockStreamConnection {
  /** The handshake URL the client dialled — assert on `token` / `workspace_id`. */
  readonly url: URL;
  send(frame: MockStreamFrame): void;
  /** Malformed bytes on purpose — the client must drop them, not die. */
  sendRaw(payload: string): void;
  close(code?: number): void;
}

export interface MockDeliveryStream {
  /** Every accepted connection, oldest first. */
  readonly connections: readonly MockStreamConnection[];
  /** Resolves with the next accepted connection (or an already-accepted one). */
  nextConnection(): Promise<MockStreamConnection>;
  /** Close the next handshake with 4401 instead of accepting it. */
  rejectNextWith4401(): void;
}

export async function routeDeliveryStream(page: Page): Promise<MockDeliveryStream> {
  const connections: MockStreamConnection[] = [];
  const waiters: Array<(connection: MockStreamConnection) => void> = [];
  let served = 0;
  let rejectNext = false;

  await page.routeWebSocket(
    (url) => url.pathname === "/ws/deliveries",
    (route: WebSocketRoute) => {
      if (rejectNext) {
        rejectNext = false;
        route.close({ code: 4401, reason: "unauthorized" });
        return;
      }

      const connection: MockStreamConnection = {
        url: new URL(route.url()),
        send: (frame) => route.send(JSON.stringify(frame)),
        sendRaw: (payload) => route.send(payload),
        close: (code = 1006) => route.close({ code }),
      };

      connections.push(connection);
      // FIFO: one arrival satisfies one waiter, so "await the second
      // connection" means the second, not whichever came last.
      const waiter = waiters.shift();
      if (waiter !== undefined) waiter(connection);
    },
  );

  return {
    connections,

    nextConnection() {
      // Hand out each accepted connection exactly once, in order, so a spec
      // that reconnects can await "the second one" without racing the first.
      if (served < connections.length) {
        const connection = connections[served]!;
        served += 1;
        return Promise.resolve(connection);
      }
      served += 1;
      return new Promise((resolve) => {
        waiters.push(resolve);
      });
    },

    rejectNextWith4401() {
      rejectNext = true;
    },
  };
}
