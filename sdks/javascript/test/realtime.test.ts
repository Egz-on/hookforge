import { describe, expect, it, vi } from "vitest";
import {
  AuthenticationError,
  AuthenticationRequiredError,
  Hookforge,
  HookforgeError,
  TransportError,
} from "../src";
import { failureFromWsError, wsUrl } from "../src/realtime";
import { toDeliveryEvent } from "../src/models";
import { asFetch } from "./helpers";

describe("realtime", () => {
  it("classifies a `ws` handshake 403 as AuthenticationError, else TransportError", () => {
    const auth = failureFromWsError({
      message: "Unexpected server response: 403",
    });
    expect(auth).toBeInstanceOf(AuthenticationError);
    expect((auth as AuthenticationError).statusCode).toBe(403);
    // A browser/undici error event (no status) -> generic transport error.
    expect(failureFromWsError(new Event("error"))).toBeInstanceOf(
      TransportError,
    );
  });

  it("maps the snake_case WS event to a camelCase DeliveryEvent", () => {
    expect(
      toDeliveryEvent({
        delivery_id: "d1",
        endpoint_id: "e1",
        status: "success",
        latency_ms: 42,
        error: null,
      }),
    ).toEqual({
      deliveryId: "d1",
      endpointId: "e1",
      status: "success",
      latencyMs: 42,
      error: null,
    });
  });

  it("derives ws/wss URLs (no /api/v1 prefix)", () => {
    expect(wsUrl("https://hooks.example.test", "TOK")).toBe(
      "wss://hooks.example.test/ws/deliveries?token=TOK",
    );
    expect(wsUrl("http://localhost:8000/", "TOK")).toBe(
      "ws://localhost:8000/ws/deliveries?token=TOK",
    );
  });

  it("stream() throws AuthenticationRequiredError on an API-key client", async () => {
    const fetchMock = vi.fn();
    const hf = new Hookforge({ apiKey: "k", fetch: asFetch(fetchMock) });
    const iterator = hf.deliveries.stream();
    await expect(iterator.next()).rejects.toBeInstanceOf(
      AuthenticationRequiredError,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  // Spec scenario "No WebSocket implementation available" (javascript-sdk). The optional
  // `ws` peer is not installed in this package's dev tree, so removing the global leaves
  // the stream with nothing to connect through.
  it("stream() names Node 22+ or `ws` when no WebSocket implementation exists", async () => {
    vi.stubGlobal("WebSocket", undefined);
    try {
      const hf = new Hookforge({ accessToken: "jwt", fetch: asFetch(vi.fn()) });
      const outcome = hf.deliveries.stream().next();
      await expect(outcome).rejects.toBeInstanceOf(HookforgeError);
      await expect(outcome).rejects.toThrow(/Node 22\+.*`ws`/);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("realtime frame contract", () => {
  it("selects the workspace and skips heartbeats before yielding a delivery", async () => {
    const delivery = {
      delivery_id: "delivery-1",
      endpoint_id: "endpoint-1",
      status: "success",
      latency_ms: 5,
      error: null,
    };
    let openedUrl = "";
    let socket: FakeSocket;
    class FakeSocket {
      onmessage: ((event: { data: string }) => void) | null = null;
      onclose: ((event: { code: number }) => void) | null = null;
      onerror: ((event: Event) => void) | null = null;
      close = vi.fn();
      constructor(url: string) {
        openedUrl = url;
        socket = this;
        setTimeout(() => {
          this.onmessage?.({ data: JSON.stringify({ type: "heartbeat" }) });
          this.onmessage?.({ data: JSON.stringify(delivery) });
          this.onclose?.({ code: 1000 });
        }, 0);
      }
    }
    vi.stubGlobal("WebSocket", FakeSocket);
    try {
      const hf = new Hookforge({
        accessToken: "jwt&token",
        workspaceId: "workspace-a",
      });
      const events = [];
      for await (const event of hf.deliveries.stream()) events.push(event);
      expect(events).toEqual([toDeliveryEvent(delivery)]);
      expect(new URL(openedUrl).searchParams.get("workspace_id")).toBe(
        "workspace-a",
      );
      expect(new URL(openedUrl).searchParams.get("token")).toBe("jwt&token");
      expect(socket!.close).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
