/**
 * A hand-driven `WebSocket` double for the realtime client's unit tests.
 *
 * MSW has no socket story we can reuse the way the HTTP handlers are reused,
 * and the client's whole value is its *timing* — backoff schedules, watchdog
 * deadlines, refresh-then-reconnect ordering — which wants a socket the test
 * can open, feed and kill at chosen moments under fake timers. The double
 * mimics the browser contract the client relies on: handler properties rather
 * than `addEventListener`, `close()` surfacing as a `close` event, and a
 * `readyState` that moves the way the spec says.
 */

type CloseHandler = ((event: CloseEvent) => void) | null;
type MessageHandler = ((event: MessageEvent) => void) | null;
type OpenHandler = ((event: Event) => void) | null;
type ErrorHandler = ((event: Event) => void) | null;

export class FakeWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;

  /** Every socket the client constructed, oldest first. */
  static instances: FakeWebSocket[] = [];

  static reset(): void {
    FakeWebSocket.instances = [];
  }

  static latest(): FakeWebSocket {
    const socket = FakeWebSocket.instances.at(-1);
    if (socket === undefined) throw new Error("no FakeWebSocket has been constructed");
    return socket;
  }

  readonly url: string;
  readyState: number = FakeWebSocket.CONNECTING;

  onopen: OpenHandler = null;
  onmessage: MessageHandler = null;
  onclose: CloseHandler = null;
  onerror: ErrorHandler = null;

  constructor(url: string) {
    this.url = url;
    FakeWebSocket.instances.push(this);
  }

  /** Test control: the server accepted the handshake. */
  open(): void {
    this.readyState = FakeWebSocket.OPEN;
    this.onopen?.(new Event("open"));
  }

  /** Test control: a frame arrives. */
  message(data: string): void {
    this.onmessage?.({ data } as MessageEvent);
  }

  /** Test control: the connection dies from the far side (or mid-handshake). */
  serverClose(code = 1006): void {
    this.readyState = FakeWebSocket.CLOSED;
    this.onclose?.({ code } as CloseEvent);
  }

  /**
   * The client-initiated close. The browser fires a `close` event for these
   * too, which the watchdog path depends on — it closes the socket locally and
   * expects the ordinary close handling to schedule the reconnect.
   */
  close(): void {
    if (this.readyState === FakeWebSocket.CLOSED) return;
    this.readyState = FakeWebSocket.CLOSED;
    this.onclose?.({ code: 1000 } as CloseEvent);
  }
}

/** The constructor cast the client's `webSocket` option expects. */
export const fakeWebSocketCtor = FakeWebSocket as unknown as new (url: string) => WebSocket;
