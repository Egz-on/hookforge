import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Both inputs are `NEXT_PUBLIC_*` constants read at module load, so every case
 * stubs the environment first and imports a fresh copy of the module after.
 */
beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_API_BASE_URL", "");
  vi.stubEnv("NEXT_PUBLIC_REALTIME_URL", "");
});

afterEach(() => vi.unstubAllEnvs());

async function load() {
  return import("./ws-url");
}

describe("deliveryStreamUrl", () => {
  it("stays same-origin by default, following the page's scheme", async () => {
    const { deliveryStreamUrl } = await load();
    const scheme = window.location.protocol === "https:" ? "wss:" : "ws:";

    expect(deliveryStreamUrl()).toBe(`${scheme}//${window.location.host}/ws/deliveries`);
  });

  it("follows an absolute API origin, scheme and host", async () => {
    vi.stubEnv("NEXT_PUBLIC_API_BASE_URL", "https://api.hookforge.dev");
    const { deliveryStreamUrl } = await load();

    expect(deliveryStreamUrl()).toBe("wss://api.hookforge.dev/ws/deliveries");
  });

  /**
   * The production case: data calls stay same-origin through the host's HTTP
   * rewrite, and only the socket — which that rewrite cannot carry — dials the
   * API directly.
   */
  it("dials the realtime origin while data calls stay same-origin", async () => {
    vi.stubEnv("NEXT_PUBLIC_REALTIME_URL", "https://realtime.example.com");
    const { deliveryStreamUrl } = await load();
    const { API_BASE_URL } = await import("./client-config");

    expect(deliveryStreamUrl()).toBe("wss://realtime.example.com/ws/deliveries");
    expect(API_BASE_URL).toBe("");
  });

  it("prefers the realtime origin over the API origin", async () => {
    vi.stubEnv("NEXT_PUBLIC_API_BASE_URL", "https://api.hookforge.dev");
    vi.stubEnv("NEXT_PUBLIC_REALTIME_URL", "wss://stream.hookforge.dev");
    const { deliveryStreamUrl } = await load();

    expect(deliveryStreamUrl()).toBe("wss://stream.hookforge.dev/ws/deliveries");
  });

  it.each([
    ["https://api.example.com", "wss://api.example.com"],
    ["wss://api.example.com", "wss://api.example.com"],
    ["http://127.0.0.1:8000", "ws://127.0.0.1:8000"],
    ["ws://127.0.0.1:8000", "ws://127.0.0.1:8000"],
    // A path or trailing slash is dropped: the stream path is the app's to choose.
    ["https://api.example.com/some/path/", "wss://api.example.com"],
  ])("normalises %s to the WebSocket origin %s", async (configured, origin) => {
    vi.stubEnv("NEXT_PUBLIC_REALTIME_URL", configured);
    const { deliveryStreamUrl } = await load();

    expect(deliveryStreamUrl()).toBe(`${origin}/ws/deliveries`);
  });

  /** Ignored, not thrown: `proxy.ts` ignores it too, so the two stay in step. */
  it.each(["not a url", "ftp://api.example.com"])(
    "ignores an unusable realtime value (%s)",
    async (configured) => {
      vi.stubEnv("NEXT_PUBLIC_REALTIME_URL", configured);
      const { deliveryStreamUrl, configuredStreamOrigin } = await load();

      expect(configuredStreamOrigin()).toBeNull();
      expect(deliveryStreamUrl()).toMatch(new RegExp(`//${window.location.host}/ws/deliveries$`));
    },
  );

  it("does not carry the token: auth is the transport's `?token=`, added per connect", async () => {
    vi.stubEnv("NEXT_PUBLIC_REALTIME_URL", "https://realtime.example.com");
    const { deliveryStreamUrl } = await load();

    expect(new URL(deliveryStreamUrl()).search).toBe("");
  });
});
