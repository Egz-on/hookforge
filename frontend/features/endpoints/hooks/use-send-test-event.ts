"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { workspaceMutation } from "@/lib/api/workspace-mutation";
import { useCallback, useState } from "react";

import { deliveryKeys } from "@/features/deliveries/keys";
import { useErrorToast } from "@/features/toast/hooks/use-error-toast";
import { fieldErrorsOf } from "@/lib/api/errors";
import { sendEvent } from "@/lib/api/events";
import { toEventSendOutcome } from "@/lib/domain/mappers";
import type { EventSendOutcome } from "@/lib/domain/types";

/**
 * Firing a test event, and reading the answer's *status* rather than only its
 * body.
 *
 * `POST /events/send` answers **202** for a new dispatch and **200** when an
 * `idempotency_key` matched a message already accepted — the same
 * `EventSendResponse` either way. The distinction is the contract this panel
 * exists to teach, so it is carried through `EventSendOutcome.accepted` from the
 * status line, not inferred from the body's `duplicate` flag.
 *
 * **No cache write.** The deliveries this creates are the engine's, they do not
 * exist yet when the response lands, and inventing rows for them would be the
 * one thing decision 7 in the phase plan forbids. The deliveries namespace is
 * invalidated instead, so whatever the server has made surfaces the next time
 * the board is looked at.
 */

export interface SendTestEventInput {
  eventType: string;
  /** Already parsed by the panel — `JSON.parse` failures never reach a mutation. */
  payload: Record<string, unknown>;
  idempotencyKey?: string | null;
}

export interface UseSendTestEventResult {
  send(input: SendTestEventInput): void;
  isPending: boolean;
  /** The last answer, or `null` before the first send and after a reset. */
  result: EventSendOutcome | null;
  fieldErrors: Record<string, string>;
  reset(): void;
}

export function useSendTestEvent(): UseSendTestEventResult {
  const client = useQueryClient();
  const showError = useErrorToast();
  const [result, setResult] = useState<EventSendOutcome | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const mutation = useMutation(
    workspaceMutation({
      mutationFn: (input: SendTestEventInput) =>
        sendEvent({
          event_type: input.eventType,
          payload: input.payload,
          ...(input.idempotencyKey ? { idempotency_key: input.idempotencyKey } : null),
        }).then(({ response, accepted }) => toEventSendOutcome(response, accepted)),

      onMutate() {
        // Cleared on the way *out*, not on the way back: leaving the previous
        // banner up while a second send is in flight would let somebody read
        // "Accepted" about a request that has not been answered yet.
        setResult(null);
        setFieldErrors({});
      },

      onError(cause) {
        const fields = fieldErrorsOf(cause);
        setFieldErrors(fields);
        if (Object.keys(fields).length === 0) showError(cause, "Could not send the event");
      },

      onSuccess(outcome) {
        setResult(outcome);
        // The whole namespace: a send fans out to one delivery per subscribed
        // endpoint, so which *filtered* lists gained a row is not knowable here.
        void client.invalidateQueries({ queryKey: deliveryKeys.all });
      },
    }),
  );

  const send = useCallback((input: SendTestEventInput) => mutation.mutate(input), [mutation]);

  const reset = useCallback(() => {
    setResult(null);
    setFieldErrors({});
  }, []);

  return { send, isPending: mutation.isPending, result, fieldErrors, reset };
}
