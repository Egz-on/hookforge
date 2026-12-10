import type { EventSendRequestDto, EventSendResponseDto } from "./dto";
import { apiRequest, type RequestScope } from "./fetcher";
import { eventSendRequestSchema, eventSendResponseSchema } from "./schemas/events";

/**
 * `POST /api/v1/events/send` — the one write in this phase that is not about an
 * endpoint, and the one whose HTTP status is part of its answer.
 *
 * The contract declares two success codes for the same body: **202** when the
 * event was accepted and fanned out to new deliveries, **200** when an
 * `idempotency_key` matched a message already accepted and the server is
 * replaying its previous answer. The body's `duplicate` flag says the same
 * thing, but the status is where the contract puts the decision, so that is what
 * is read — see `EventSendOutcome`.
 */

const EVENTS_SEND_PATH = "/api/v1/events/send";

/** The parsed body, plus the one fact that only the status carries. */
export interface SendEventResult {
  readonly response: EventSendResponseDto;
  /** True for 202 (new dispatch), false for 200 (idempotency hit). */
  readonly accepted: boolean;
}

/**
 * `retryOnRateLimit` is left at its default, which for a POST is **false** —
 * and that default is load-bearing here rather than incidental. A replayed send
 * without an idempotency key is a second webhook to every subscriber, so the
 * fetcher's 429 policy must surface the limit rather than push through it.
 */
export function sendEvent(
  body: EventSendRequestDto,
  { signal }: RequestScope = {},
): Promise<SendEventResult> {
  return apiRequest(EVENTS_SEND_PATH, {
    method: "POST",
    body: eventSendRequestSchema.parse(body),
    signal,
    parse: (data, status) => ({
      response: eventSendResponseSchema.parse(data),
      accepted: status === 202,
    }),
  });
}
