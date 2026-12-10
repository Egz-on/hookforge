import { vi, type Mock } from "vitest";

export const noopSleep = (): Promise<void> => Promise.resolve();

export function jsonResponse(
  status: number,
  body?: unknown,
  headers?: Record<string, string>,
): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers,
  });
}

/** A mock `fetch`: the handler receives the 0-based call index and may throw. */
export function makeFetch(
  handler: (call: number, url: string, init: RequestInit) => Response,
): Mock {
  let call = 0;
  return vi.fn(async (url: string, init: RequestInit = {}) =>
    handler(call++, url, init),
  );
}

export function asFetch(mock: Mock): typeof fetch {
  return mock as unknown as typeof fetch;
}

export function callArgs(mock: Mock, index = 0): [string, RequestInit] {
  return mock.mock.calls[index] as [string, RequestInit];
}
