import { describe, expect, it, vi } from "vitest";
import { Hookforge } from "../src";
import { asFetch, jsonResponse, makeFetch } from "./helpers";

const BASE = "http://localhost:8000";

function delivery(i: number): Record<string, unknown> {
  return {
    id: String(i),
    webhook_message_id: "m",
    endpoint_id: "e",
    status: "success",
    attempt_count: 1,
    next_retry_at: null,
    completed_at: null,
    last_http_status: 200,
    last_latency_ms: 10,
  };
}

function client(fetchMock: ReturnType<typeof makeFetch>): Hookforge {
  return new Hookforge({
    apiKey: "k",
    baseUrl: BASE,
    fetch: asFetch(fetchMock),
    maxRetries: 0, // don't let a mocked 5xx trigger real-default retries in a page walk
  });
}

describe("deliveries pagination", () => {
  it("walks pages and stops on a short page", async () => {
    const fetchMock = makeFetch((c) =>
      c === 0
        ? jsonResponse(200, [delivery(1), delivery(2)])
        : jsonResponse(200, [delivery(3)]),
    );
    const ids: string[] = [];
    for await (const d of client(fetchMock).deliveries.list({ limit: 2 }))
      ids.push(d.id);
    expect(ids).toEqual(["1", "2", "3"]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("stops on an empty first page", async () => {
    const fetchMock = makeFetch(() => jsonResponse(200, []));
    const ids: string[] = [];
    for await (const d of client(fetchMock).deliveries.list({ limit: 2 }))
      ids.push(d.id);
    expect(ids).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("advances the offset across pages", async () => {
    const fetchMock = makeFetch((c) =>
      c === 0
        ? jsonResponse(200, [delivery(1), delivery(2)])
        : jsonResponse(200, []),
    );
    for await (const _ of client(fetchMock).deliveries.list({ limit: 2 })) {
      void _;
    }
    const url0 = new URL(fetchMock.mock.calls[0]![0] as string);
    const url1 = new URL(fetchMock.mock.calls[1]![0] as string);
    expect(url0.searchParams.get("offset")).toBe("0");
    expect(url1.searchParams.get("offset")).toBe("2");
  });

  it("rejects an invalid status client-side, before any request", () => {
    const fetchMock = vi.fn();
    const hf = new Hookforge({
      apiKey: "k",
      baseUrl: BASE,
      fetch: asFetch(fetchMock),
    });
    // `as never` simulates a JS caller bypassing the DeliveryStatus type.
    expect(() => hf.deliveries.list({ status: "failed" as never })).toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
