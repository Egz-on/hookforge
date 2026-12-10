import { act, renderHook, screen, waitFor } from "@testing-library/react";
import { delay, http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it } from "vitest";

import { analyticsKeys } from "@/features/analytics/keys";
import { DELIVERY_IDS } from "@/mocks/fixtures/deliveries";
import { server } from "@/mocks/node";
import { Harness, authenticateForTests, harnessClient } from "@/tests/harness";

import { deliveryKeys } from "../keys";

import { useReplayDelivery } from "./use-replay-delivery";

/**
 * The cases lean on the real handlers — the mock backend already 409s a row
 * that is not spent and 404s a foreign id — and only the JWT-only 403 is an
 * override, because a browser session is always a JWT and the mock therefore
 * cannot produce one honestly.
 */

beforeEach(authenticateForTests);

function renderReplay() {
  return renderHook(() => useReplayDelivery(), { wrapper: Harness });
}

/**
 * Marks both namespaces with entries whose `isInvalidated` the tests can read.
 * Called only after `renderReplay()` — the harness captures its client on mount.
 */
function seedCaches() {
  harnessClient().setQueryData(deliveryKeys.detail("seed"), { id: "seed" });
  harnessClient().setQueryData(analyticsKeys.overview(), { totalEvents: 0 });
}

function invalidated(queryKey: readonly unknown[]): boolean {
  const query = harnessClient().getQueryCache().find({ queryKey });
  if (!query) throw new Error(`No cache entry under ${JSON.stringify(queryKey)}`);
  return query.state.isInvalidated;
}

describe("useReplayDelivery", () => {
  it("queues a replay, invalidates deliveries and analytics, and says so", async () => {
    const { result } = renderReplay();
    seedCaches();

    act(() => result.current.replay(DELIVERY_IDS.deadLettered));

    await waitFor(() => expect(result.current.isPending).toBe(false));

    expect(invalidated(deliveryKeys.detail("seed"))).toBe(true);
    expect(invalidated(analyticsKeys.overview())).toBe(true);
    expect(screen.getByText("Replay queued")).toBeInTheDocument();
  });

  it("names the clone, not the original, in the success toast", async () => {
    server.use(
      http.post("*/api/v1/deliveries/:id/replay", () =>
        HttpResponse.json(
          {
            new_delivery_id: "0a1b2c3d-0000-4000-8000-000000000001",
            replay_job_id: "11111111-0000-4000-8000-000000000001",
          },
          { status: 202 },
        ),
      ),
    );

    const { result } = renderReplay();
    act(() => result.current.replay(DELIVERY_IDS.deadLettered));

    await waitFor(() => expect(screen.getByText(/0a1b2c3d/)).toBeInTheDocument());
  });

  it("reports pendingId so only the clicked row disables", async () => {
    server.use(
      http.post("*/api/v1/deliveries/:id/replay", async () => {
        await delay(30);
        return HttpResponse.json(
          { new_delivery_id: crypto.randomUUID(), replay_job_id: crypto.randomUUID() },
          { status: 202 },
        );
      }),
    );

    const { result } = renderReplay();
    act(() => result.current.replay(DELIVERY_IDS.deadLettered));

    await waitFor(() => expect(result.current.pendingId).toBe(DELIVERY_IDS.deadLettered));
    await waitFor(() => expect(result.current.pendingId).toBeNull());
  });

  it("translates the 409 into the dead-letter rule and invalidates nothing", async () => {
    const { result } = renderReplay();
    seedCaches();

    // A landed delivery still has its success — the real handler refuses it.
    act(() => result.current.replay(DELIVERY_IDS.landed));

    await waitFor(() =>
      expect(screen.getByText("This delivery is not replayable")).toBeInTheDocument(),
    );
    expect(screen.getByText("Only dead-letter deliveries can be replayed.")).toBeInTheDocument();

    // A refused replay changed nothing server-side; a refetch storm here would
    // be pure noise.
    expect(invalidated(deliveryKeys.detail("seed"))).toBe(false);
    expect(invalidated(analyticsKeys.overview())).toBe(false);
  });

  it("translates the JWT-only 403 into the credential rule", async () => {
    server.use(
      http.post("*/api/v1/deliveries/:id/replay", () =>
        HttpResponse.json(
          { detail: "Replay requires an authenticated user", code: "forbidden" },
          { status: 403 },
        ),
      ),
    );

    const { result } = renderReplay();
    act(() => result.current.replay(DELIVERY_IDS.deadLettered));

    await waitFor(() =>
      expect(screen.getByText("Replay needs a signed-in user")).toBeInTheDocument(),
    );
    expect(
      screen.getByText(
        "API keys cannot replay deliveries; this session must be a signed-in (JWT) user.",
      ),
    ).toBeInTheDocument();
  });

  it("says a foreign id is not found", async () => {
    const { result } = renderReplay();

    act(() => result.current.replay("00000000-0000-4000-8000-00000000dead"));

    await waitFor(() => expect(screen.getByText("Delivery not found")).toBeInTheDocument());
  });

  /**
   * The guard the docblock promises: there is no idempotency dedupe on this
   * endpoint, so a double click that slipped through would be two clones — two
   * webhooks delivered. Both calls land in one tick, before any re-render could
   * refresh `isPending`, which is exactly the window the ref covers.
   */
  it("fires one request for a double click while the first is in flight", async () => {
    let calls = 0;
    server.use(
      http.post("*/api/v1/deliveries/:id/replay", async () => {
        calls += 1;
        await delay(30);
        return HttpResponse.json(
          { new_delivery_id: crypto.randomUUID(), replay_job_id: crypto.randomUUID() },
          { status: 202 },
        );
      }),
    );

    const { result } = renderReplay();

    act(() => {
      result.current.replay(DELIVERY_IDS.deadLettered);
      result.current.replay(DELIVERY_IDS.deadLettered);
    });

    await waitFor(() => expect(result.current.isPending).toBe(false));
    expect(calls).toBe(1);
  });
});
