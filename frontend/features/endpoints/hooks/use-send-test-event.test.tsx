import { renderHook, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it } from "vitest";

import { deliveryKeys } from "@/features/deliveries/keys";
import { server } from "@/mocks/node";
import { Harness, authenticateForTests, harnessClient } from "@/tests/harness";

import { useSendTestEvent } from "./use-send-test-event";

/**
 * 202 versus 200 — the distinction the whole send panel exists to teach.
 *
 * Every case here holds the *body* constant and varies only the status, or
 * varies the two independently, because the thing under test is that this hook
 * reads the status line rather than the body's `duplicate` flag.
 */

const INPUT = { eventType: "order.created", payload: { id: 1 } };

const BODY = {
  message_id: "4d9b1e35-8c72-4a06-91fe-3b5c7d0a2e84",
  delivery_ids: ["2c7e4a91-6d35-4f82-b0c9-8e1a5d47f206"],
  duplicate: false,
};

beforeEach(authenticateForTests);

function renderSend() {
  return renderHook(() => useSendTestEvent(), { wrapper: Harness });
}

function respond(status: number, body: Record<string, unknown> = BODY) {
  server.use(http.post("*/api/v1/events/send", () => HttpResponse.json(body, { status })));
}

describe("useSendTestEvent", () => {
  it("reads a 202 as accepted", async () => {
    respond(202);
    const { result } = renderSend();

    result.current.send(INPUT);

    await waitFor(() => expect(result.current.result).not.toBeNull());
    expect(result.current.result?.accepted).toBe(true);
    expect(result.current.result?.deliveryIds).toHaveLength(1);
  });

  it("reads a 200 as a duplicate", async () => {
    respond(200, { ...BODY, duplicate: true });
    const { result } = renderSend();

    result.current.send({ ...INPUT, idempotencyKey: "key-1" });

    await waitFor(() => expect(result.current.result).not.toBeNull());
    expect(result.current.result?.accepted).toBe(false);
    expect(result.current.result?.duplicate).toBe(true);
  });

  /**
   * The assertion that makes the two above mean something. A body claiming
   * `duplicate: false` under a **200** must still read as not-accepted: the
   * status is where the contract puts the decision, and a hook that inferred it
   * from the body would pass every other case in this file while being wrong.
   */
  it("takes the status over the body when the two disagree", async () => {
    respond(200, { ...BODY, duplicate: false });
    const { result } = renderSend();

    result.current.send(INPUT);

    await waitFor(() => expect(result.current.result).not.toBeNull());
    expect(result.current.result?.accepted).toBe(false);
    expect(result.current.result?.duplicate).toBe(false);
  });

  it("accepts an event nobody is subscribed to, with no deliveries", async () => {
    respond(202, { ...BODY, delivery_ids: [] });
    const { result } = renderSend();

    result.current.send({ ...INPUT, eventType: "nobody.listens" });

    await waitFor(() => expect(result.current.result).not.toBeNull());
    expect(result.current.result?.accepted).toBe(true);
    expect(result.current.result?.deliveryIds).toEqual([]);
  });

  /**
   * The deliveries this created belong to the engine and do not exist yet when
   * the response lands, so the only correct cache action is to invalidate — an
   * optimistic delivery row would fabricate state the server owns.
   */
  it("invalidates the deliveries namespace and writes nothing into it", async () => {
    respond(202);
    harnessClient().setQueryData(deliveryKeys.detail("d1"), { id: "d1" });

    const { result } = renderSend();
    result.current.send(INPUT);

    await waitFor(() => expect(result.current.result).not.toBeNull());

    const deliveryQueries = harnessClient()
      .getQueryCache()
      .getAll()
      .filter((query) => query.queryKey[0] === deliveryKeys.all[0]);

    expect(deliveryQueries.length).toBeGreaterThan(0);
    expect(deliveryQueries.every((query) => query.state.isInvalidated)).toBe(true);
  });

  it("maps a 422 onto the field it names and reports no result", async () => {
    server.use(
      http.post("*/api/v1/events/send", () =>
        HttpResponse.json(
          {
            detail: "body.event_type: String should have at least 1 character",
            code: "ValidationError",
          },
          { status: 422 },
        ),
      ),
    );

    const { result } = renderSend();
    result.current.send({ ...INPUT, eventType: "x.y" });

    await waitFor(() => expect(result.current.fieldErrors.eventType).toBeDefined());
    expect(result.current.result).toBeNull();
  });

  it("clears the previous banner as the next send goes out", async () => {
    respond(202);
    const { result } = renderSend();

    result.current.send(INPUT);
    await waitFor(() => expect(result.current.result).not.toBeNull());

    // A second send that never answers: the banner has to go before the request
    // does, or somebody reads "Accepted" about a request still in flight.
    server.use(http.post("*/api/v1/events/send", () => new Promise<never>(() => undefined)));

    result.current.send(INPUT);
    await waitFor(() => expect(result.current.result).toBeNull());
  });

  /** The real handler, end to end: the same key twice is one message, not two. */
  it("gets a 202 then a 200 for the same idempotency key against the mock backend", async () => {
    const { result } = renderSend();

    result.current.send({ ...INPUT, idempotencyKey: "same-key" });
    await waitFor(() => expect(result.current.result?.accepted).toBe(true));
    const first = result.current.result!.messageId;

    result.current.send({ ...INPUT, idempotencyKey: "same-key" });
    await waitFor(() => expect(result.current.result?.accepted).toBe(false));

    expect(result.current.result?.duplicate).toBe(true);
    // The *original* message, not a new one flagged as a duplicate — which is
    // what makes re-sending after a timeout safe rather than merely quiet.
    expect(result.current.result?.messageId).toBe(first);
  });
});
