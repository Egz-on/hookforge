import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { useEffect, type ReactNode } from "react";
import { afterEach, describe, expect, it } from "vitest";

import { QueryProvider } from "@/features/query/providers/query-provider";
import { ApiError } from "@/lib/api/fetcher";
import { DELIVERY_IDS } from "@/mocks/fixtures/deliveries";
import { server } from "@/mocks/node";

import { useMockDeliveries } from "./use-mock-deliveries";

/**
 * The hook is mounted inside the real `QueryProvider` rather than a bespoke test
 * client, so the provider's own defaults — retries off under test above all —
 * are what the assertions run against.
 */
let client: QueryClient | null = null;

function CaptureClient() {
  const queryClient = useQueryClient();
  // In an effect rather than during render: a render can be discarded, and this
  // handle is only wanted for a tree that actually mounted.
  useEffect(() => {
    client = queryClient;
  }, [queryClient]);
  return null;
}

function Wrapper({ children }: { children: ReactNode }) {
  return (
    <QueryProvider>
      <CaptureClient />
      {children}
    </QueryProvider>
  );
}

// The browser client is a per-session singleton by design, which means it also
// survives between tests; without this, a cached fresh result would satisfy the
// next test's query and the error case would never reach its handler.
afterEach(() => client?.clear());

function renderDeliveries() {
  return renderHook(() => useMockDeliveries(), { wrapper: Wrapper });
}

/** The wire field names. None of them may appear on a value the hook returns. */
const DTO_FIELDS = [
  "attempt_count",
  "completed_at",
  "endpoint_id",
  "last_http_status",
  "last_latency_ms",
  "next_retry_at",
  "status",
  "webhook_message_id",
];

describe("useMockDeliveries", () => {
  it("reports loading before the fixtures arrive", async () => {
    const { result } = renderDeliveries();

    expect(result.current.isLoading).toBe(true);
    expect(result.current.deliveries).toHaveLength(0);

    await waitFor(() => expect(result.current.isLoading).toBe(false));
  });

  it("yields view-models, not the DTOs the handler returned", async () => {
    const { result } = renderDeliveries();
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    const landed = result.current.deliveries.find((row) => row.id === DELIVERY_IDS.landed);

    expect(landed).toMatchObject({
      state: "success",
      attemptCount: 1,
      lastHttpStatus: 200,
      nextRetryAt: null,
    });
    // The mapper's other half: a contract ISO string is a `Date` by the time a
    // component could try to format it.
    expect(landed?.completedAt).toBeInstanceOf(Date);
    expect(result.current.error).toBeNull();
  });

  it("derives the UI states the contract does not persist", async () => {
    const { result } = renderDeliveries();
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    const stateById = new Map(result.current.deliveries.map((row) => [row.id, row.state]));

    expect(stateById.get(DELIVERY_IDS.landed)).toBe("success");
    expect(stateById.get(DELIVERY_IDS.queued)).toBe("pending");
    // Still `pending` on the wire — attempts spent and a retry scheduled is what
    // makes it `retrying` in the console.
    expect(stateById.get(DELIVERY_IDS.backingOff)).toBe("retrying");
    expect(stateById.get(DELIVERY_IDS.deadLettered)).toBe("dead_letter");
  });

  it("leaks no DTO field name upward", async () => {
    const { result } = renderDeliveries();
    await waitFor(() => expect(result.current.deliveries.length).toBeGreaterThan(0));

    const keys = new Set(result.current.deliveries.flatMap((row) => Object.keys(row)));

    for (const field of DTO_FIELDS) {
      expect([...keys]).not.toContain(field);
    }
    expect(keys).toContain("state");
    expect(keys).toContain("attemptCount");
  });

  it("surfaces a failed response as an ApiError instead of retrying it away", async () => {
    server.use(
      http.get("*/api/v1/deliveries", () =>
        HttpResponse.json({ detail: "Boom.", code: "internal_error" }, { status: 500 }),
      ),
    );

    const { result } = renderDeliveries();

    await waitFor(() => expect(result.current.error).toBeInstanceOf(ApiError));
    expect((result.current.error as ApiError).status).toBe(500);
    expect(result.current.deliveries).toHaveLength(0);
  });

  it("rejects a malformed payload at the edge rather than mapping it", async () => {
    server.use(http.get("*/api/v1/deliveries", () => HttpResponse.json([{ id: "not-a-uuid" }])));

    const { result } = renderDeliveries();

    await waitFor(() => expect(result.current.error).not.toBeNull());
    // Zod's error, deliberately not dressed up as a transport failure.
    expect(result.current.error).not.toBeInstanceOf(ApiError);
    expect(result.current.deliveries).toHaveLength(0);
  });
});
