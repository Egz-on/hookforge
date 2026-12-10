"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { workspaceMutation } from "@/lib/api/workspace-mutation";
import { useCallback, useRef, useState } from "react";

import { analyticsKeys } from "@/features/analytics/keys";
import { useErrorToast } from "@/features/toast/hooks/use-error-toast";
import { useToast } from "@/features/toast/hooks/use-toast";
import { replayDelivery } from "@/lib/api/deliveries";
import { normalizeError } from "@/lib/api/errors";
import { toReplayOutcome } from "@/lib/domain/mappers";
import { shortId } from "@/lib/utils/format";

import { deliveryKeys } from "../keys";

/**
 * One replay, deliberately un-optimistic.
 *
 * There is nothing to be optimistic *about*: a replay does not change the row
 * that was clicked — the engine clones its message into a brand-new `pending`
 * delivery whose id only the 202 can reveal. Inventing that row client-side is
 * exactly the fabrication the send-event hook refuses too, so the cache action
 * is the same one: invalidate the deliveries namespace and let the server's
 * truth arrive. Analytics comes with it, because the overview's totals count
 * the clone the moment it exists.
 *
 * The error copy is bespoke per kind rather than `useErrorToast`'s generic
 * sentence, because each of the three expected refusals names a *rule* the user
 * can act on — a 403 says this session's credential is the wrong species, a 409
 * says the delivery is not spent yet — and the backend's own detail strings
 * assume a reader who knows the contract.
 */

export interface UseReplayDeliveryResult {
  replay(id: string): void;
  isPending: boolean;
  /** The id in flight, so a table disables exactly the row that was clicked. */
  pendingId: string | null;
}

export function useReplayDelivery(): UseReplayDeliveryResult {
  const client = useQueryClient();
  const toast = useToast();
  const showError = useErrorToast();
  const [pendingId, setPendingId] = useState<string | null>(null);

  /**
   * A ref, not `mutation.isPending`: the guard must hold within a single tick.
   * Two clicks in one event loop turn would both read the render-time snapshot
   * of `isPending` as `false`, and there is no idempotency dedupe server-side —
   * a double click that slipped through would be two clones, two deliveries.
   */
  const inFlight = useRef(false);
  const finishReplay = useCallback(() => {
    inFlight.current = false;
    setPendingId(null);
  }, []);

  const mutation = useMutation(
    workspaceMutation({
      mutationFn: (id: string) => replayDelivery(id).then(toReplayOutcome),

      onMutate(id: string) {
        setPendingId(id);
      },

      onError(cause) {
        const error = normalizeError(cause);

        switch (error.kind) {
          case "forbidden":
            // The contract's `jwt_only` rule: a replay records *who* asked, and an
            // API key is not a who. Browser sessions are always JWTs, so meeting
            // this means a proxy stripped the auth — but the sentence shown is
            // still the rule, not a generic "forbidden".
            toast({
              tone: "error",
              title: "Replay needs a signed-in user",
              description:
                "API keys cannot replay deliveries; this session must be a signed-in (JWT) user.",
            });
            return;

          case "conflict":
            toast({
              tone: "error",
              title: "This delivery is not replayable",
              description: "Only dead-letter deliveries can be replayed.",
            });
            return;

          case "not_found":
            toast({
              tone: "error",
              title: "Delivery not found",
              description: "It may belong to another workspace, or it has been removed.",
            });
            return;

          default:
            showError(cause, "Could not replay the delivery");
        }
      },

      onSuccess(outcome) {
        // The whole namespace: the clone lands in whichever filtered lists match
        // it, and which those are is not knowable here.
        void client.invalidateQueries({ queryKey: deliveryKeys.all });
        void client.invalidateQueries({ queryKey: analyticsKeys.overview() });

        toast({
          tone: "success",
          title: "Replay queued",
          description: `A new delivery ${shortId(outcome.newDeliveryId)} is on its way to the same endpoint.`,
        });
      },
    }),
  );

  const replay = useCallback(
    (id: string) => {
      if (inFlight.current) return;
      inFlight.current = true;
      // The local latch must also release when a workspace switch suppresses
      // the mutation's cache and toast callbacks.
      void mutation
        .mutateAsync(id)
        .finally(finishReplay)
        .catch(() => undefined);
    },
    [mutation, finishReplay],
  );

  return { replay, isPending: mutation.isPending, pendingId };
}
