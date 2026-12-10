import { describe, expect, it } from "vitest";
import { Transport } from "../src/transport";
import {
  NotFoundError,
  RateLimitError,
  ServerError,
  TransportError,
} from "../src/errors";
import {
  asFetch,
  callArgs,
  jsonResponse,
  makeFetch,
  noopSleep,
} from "./helpers";

const BASE = "http://localhost:8000";
const err500 = () =>
  jsonResponse(500, { detail: "boom", code: "internal_error" });
const okList = () => jsonResponse(200, []);

function transport(
  fetchMock: ReturnType<typeof makeFetch>,
  opts: {
    maxRetries?: number;
    sleep?: (ms: number) => Promise<void>;
    apiKey?: string;
    accessToken?: string;
  } = {},
): Transport {
  return new Transport({
    baseUrl: BASE,
    apiKey: opts.accessToken ? undefined : (opts.apiKey ?? "hf_live_abc"),
    accessToken: opts.accessToken,
    fetch: asFetch(fetchMock),
    sleep: opts.sleep ?? noopSleep,
    maxRetries: opts.maxRetries ?? 3,
  });
}

describe("transport auth + url", () => {
  it("injects ApiKey auth header, User-Agent, and versioned path", async () => {
    const fetchMock = makeFetch(() => okList());
    await transport(fetchMock).send({ method: "GET", path: "/endpoints" });
    const [url, init] = callArgs(fetchMock);
    expect(url).toBe(`${BASE}/api/v1/endpoints`);
    const headers = new Headers(init.headers);
    expect(headers.get("Authorization")).toBe("ApiKey hf_live_abc");
    expect(headers.get("User-Agent")).toBe("hookforge-js/0.1.0");
  });

  it("uses a Bearer header for an access token", async () => {
    const fetchMock = makeFetch(() => okList());
    await transport(fetchMock, { accessToken: "jwt-123" }).send({
      method: "GET",
      path: "/endpoints",
    });
    expect(
      new Headers(callArgs(fetchMock)[1].headers).get("Authorization"),
    ).toBe("Bearer jwt-123");
  });
});

describe("transport retry policy", () => {
  it("retries 5xx then succeeds", async () => {
    const sleeps: number[] = [];
    const fetchMock = makeFetch((c) => (c === 0 ? err500() : okList()));
    await transport(fetchMock, {
      sleep: async (ms) => void sleeps.push(ms),
    }).send({
      method: "GET",
      path: "/endpoints",
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(sleeps).toHaveLength(1);
  });

  it("honors Retry-After on 429", async () => {
    const sleeps: number[] = [];
    const fetchMock = makeFetch((c) =>
      c === 0
        ? jsonResponse(
            429,
            { detail: "x", code: "http_429" },
            { "Retry-After": "0" },
          )
        : okList(),
    );
    await transport(fetchMock, {
      sleep: async (ms) => void sleeps.push(ms),
    }).send({
      method: "GET",
      path: "/endpoints",
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(sleeps[0]).toBe(0);
  });

  it("retries a transport error", async () => {
    const fetchMock = makeFetch((c) => {
      if (c === 0) throw new TypeError("network down");
      return okList();
    });
    await transport(fetchMock).send({ method: "GET", path: "/endpoints" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not retry a non-429 4xx", async () => {
    const fetchMock = makeFetch(() =>
      jsonResponse(404, { detail: "x", code: "EndpointNotFoundError" }),
    );
    await expect(
      transport(fetchMock).send({ method: "GET", path: "/endpoints" }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("never retries an un-keyed send", async () => {
    const fetchMock = makeFetch(() => err500());
    await expect(
      transport(fetchMock).send({
        method: "POST",
        path: "/events/send",
        body: {},
        idempotent: false,
      }),
    ).rejects.toBeInstanceOf(ServerError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("retries a keyed send", async () => {
    const fetchMock = makeFetch((c) =>
      c === 0
        ? err500()
        : jsonResponse(202, {
            message_id: "m",
            delivery_ids: [],
            duplicate: false,
          }),
    );
    await transport(fetchMock).send({
      method: "POST",
      path: "/events/send",
      body: {},
      idempotent: true,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("bounds retries at maxRetries", async () => {
    const sleeps: number[] = [];
    const fetchMock = makeFetch(() =>
      jsonResponse(503, { detail: "x", code: "http_503" }),
    );
    await expect(
      transport(fetchMock, {
        maxRetries: 2,
        sleep: async (ms) => void sleeps.push(ms),
      }).send({ method: "GET", path: "/endpoints" }),
    ).rejects.toBeInstanceOf(ServerError);
    expect(fetchMock).toHaveBeenCalledTimes(3); // 1 + 2 retries
    expect(sleeps).toHaveLength(2);
  });

  it("maps 429 to RateLimitError with retryAfter", async () => {
    const fetchMock = makeFetch(() =>
      jsonResponse(
        429,
        { detail: "slow", code: "http_429" },
        { "Retry-After": "7" },
      ),
    );
    const error = await transport(fetchMock, { maxRetries: 0 })
      .send({ method: "GET", path: "/endpoints" })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RateLimitError);
    expect((error as RateLimitError).retryAfter).toBe(7);
  });
});

describe("workspace selection", () => {
  it("adds an explicit workspace header without changing JWT auth", async () => {
    const fetchMock = makeFetch(() => okList());
    const client = new Transport({
      baseUrl: BASE,
      accessToken: "jwt",
      workspaceId: "workspace-a",
      fetch: asFetch(fetchMock),
    });
    await client.send({ method: "GET", path: "/endpoints" });
    const headers = new Headers(callArgs(fetchMock)[1].headers);
    expect(headers.get("X-Workspace-Id")).toBe("workspace-a");
    expect(headers.get("Authorization")).toBe("Bearer jwt");
  });
});
