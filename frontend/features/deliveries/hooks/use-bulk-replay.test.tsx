import { act, renderHook, screen, waitFor } from "@testing-library/react";
import { delay, http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { analyticsKeys } from "@/features/analytics/keys";
import { DELIVERY_IDS } from "@/mocks/fixtures/deliveries";
import { server } from "@/mocks/node";
import { Harness, authenticateForTests, harnessClient } from "@/tests/harness";

import { deliveryKeys } from "../keys";

import { useBulkReplay } from "./use-bulk-replay";

/**
 * The worker pool's three promises, asserted: never more than four requests in
 * flight, never an abort on a mid-batch refusal, and exactly one reconcile once
 * everything has settled.
 */

beforeEach(authenticateForTests);

function renderBulk() {
  return renderHook(() => useBulkReplay(), { wrapper: Harness });
}

function ok() {
  return HttpResponse.json(
    { new_delivery_id: crypto.randomUUID(), replay_job_id: crypto.randomUUID() },
    { status: 202 },
  );
}

const UNKNOWN_ID = "00000000-0000-4000-8000-00000000dead";

describe("useBulkReplay", () => {
  it("keeps at most four requests in flight, and does overlap them", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    server.use(
      http.post("*/api/v1/deliveries/:id/replay", async () => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await delay(25);
        inFlight -= 1;
        return ok();
      }),
    );

    const ids = Array.from({ length: 10 }, () => crypto.randomUUID());
    const { result } = renderBulk();

    act(() => result.current.run(ids));
    expect(result.current.progress).toEqual({ done: 0, total: 10 });

    await waitFor(() => expect(result.current.isRunning).toBe(false));

    expect(maxInFlight).toBeLessThanOrEqual(4);
    // A cap of 1 would also pass the line above; the pool must actually pool.
    expect(maxInFlight).toBeGreaterThan(1);
    expect(result.current.outcomes).toHaveLength(10);
    expect(result.current.progress).toEqual({ done: 10, total: 10 });
  });

  it("carries a mid-batch refusal as that item's outcome, not as an abort", async () => {
    const { result } = renderBulk();

    // Real handlers: dead-lettered replays, landed 409s, the unknown id 404s.
    act(() => result.current.run([DELIVERY_IDS.deadLettered, DELIVERY_IDS.landed, UNKNOWN_ID]));

    await waitFor(() => expect(result.current.isRunning).toBe(false));

    const byId = new Map(
      result.current.outcomes.map((outcome) => [outcome.deliveryId, outcome.result]),
    );
    expect(byId.get(DELIVERY_IDS.deadLettered)).toBe("replayed");
    expect(byId.get(DELIVERY_IDS.landed)).toBe("not_replayable");
    expect(byId.get(UNKNOWN_ID)).toBe("not_found");
  });

  it("maps a 403 onto the forbidden outcome", async () => {
    server.use(
      http.post("*/api/v1/deliveries/:id/replay", () =>
        HttpResponse.json({ detail: "JWT required", code: "forbidden" }, { status: 403 }),
      ),
    );

    const { result } = renderBulk();
    act(() => result.current.run([DELIVERY_IDS.deadLettered]));

    await waitFor(() => expect(result.current.isRunning).toBe(false));
    expect(result.current.outcomes[0]?.result).toBe("forbidden");
  });

  it("invalidates each namespace once for the whole batch, after it settles", async () => {
    const { result } = renderBulk();
    const spy = vi.spyOn(harnessClient(), "invalidateQueries");

    act(() => result.current.run([DELIVERY_IDS.deadLettered, DELIVERY_IDS.landed, UNKNOWN_ID]));

    await waitFor(() => expect(result.current.isRunning).toBe(false));
    await waitFor(() => expect(spy).toHaveBeenCalled());

    const keys = spy.mock.calls.map((call) => JSON.stringify(call[0]?.queryKey));
    expect(keys.filter((key) => key === JSON.stringify(deliveryKeys.all))).toHaveLength(1);
    expect(keys.filter((key) => key === JSON.stringify(analyticsKeys.overview()))).toHaveLength(1);
  });

  it("summarises the batch in one toast", async () => {
    const { result } = renderBulk();

    act(() => result.current.run([DELIVERY_IDS.deadLettered, DELIVERY_IDS.landed, UNKNOWN_ID]));

    await waitFor(() => expect(screen.getByText("Replayed 1 of 3")).toBeInTheDocument());
    expect(screen.getByText("1 was not replayable, 1 was not found.")).toBeInTheDocument();
  });

  it("ignores a second run while one is in flight", async () => {
    server.use(
      http.post("*/api/v1/deliveries/:id/replay", async () => {
        await delay(25);
        return ok();
      }),
    );

    const ids = Array.from({ length: 4 }, () => crypto.randomUUID());
    const { result } = renderBulk();

    act(() => {
      result.current.run(ids);
      // A doubled batch is a doubled set of webhooks; the ref guard eats this.
      result.current.run([crypto.randomUUID(), crypto.randomUUID()]);
    });

    await waitFor(() => expect(result.current.isRunning).toBe(false));
    expect(result.current.progress).toEqual({ done: 4, total: 4 });
    expect(result.current.outcomes).toHaveLength(4);
  });

  it("reset clears the finished state so the bar can leave", async () => {
    const { result } = renderBulk();

    act(() => result.current.run([DELIVERY_IDS.deadLettered]));
    await waitFor(() => expect(result.current.isRunning).toBe(false));

    act(() => result.current.reset());

    expect(result.current.progress).toBeNull();
    expect(result.current.outcomes).toHaveLength(0);
  });

  it("does nothing for an empty selection", async () => {
    let calls = 0;
    server.use(
      http.post("*/api/v1/deliveries/:id/replay", () => {
        calls += 1;
        return ok();
      }),
    );

    const { result } = renderBulk();
    act(() => result.current.run([]));

    expect(result.current.isRunning).toBe(false);
    expect(result.current.progress).toBeNull();
    expect(calls).toBe(0);
  });
});
