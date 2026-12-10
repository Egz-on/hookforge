import { z } from "zod";

import { MAX_EVENT_TYPE_LENGTH, MAX_IDEMPOTENCY_KEY_LENGTH } from "@/lib/contract-limits";

import type { EventSendRequestDto, EventSendResponseDto } from "../dto";

import type { Expect, Matches } from "./parse";

/**
 * `POST /api/v1/events/send`, validated at the edge.
 *
 * The one write in this phase that is not about an endpoint, and the one whose
 * *status code* carries information the body cannot: 202 means a new message was
 * dispatched, 200 means the idempotency key matched one already accepted. The
 * body's `duplicate` flag says the same thing, and reading both is deliberate —
 * see `lib/api/events.ts`.
 */

/**
 * `payload` is `z.record(z.string(), z.unknown())` and not `z.any()`: the
 * contract declares a JSON *object* with free values, so an array or a bare
 * string is a 422 the client can catch before spending a round-trip. The values
 * inside are the caller's business — this app neither reads nor renders them.
 */
export const eventSendRequestSchema = z.object({
  event_type: z.string().min(1).max(MAX_EVENT_TYPE_LENGTH),
  payload: z.record(z.string(), z.unknown()),
  idempotency_key: z.string().min(1).max(MAX_IDEMPOTENCY_KEY_LENGTH).nullish(),
});

/**
 * `delivery_ids` is not bounded below. Zero deliveries is a real answer — an
 * event whose type no endpoint subscribes to is accepted and fans out to
 * nobody — and rejecting it would report a subscription gap as a broken API.
 */
export const eventSendResponseSchema = z.object({
  message_id: z.uuid(),
  delivery_ids: z.array(z.uuid()),
  duplicate: z.boolean(),
});

type _EventSendResponseMatchesContract = Expect<
  Matches<z.infer<typeof eventSendResponseSchema>, EventSendResponseDto>
>;
/**
 * One-directional for the request, for the reason `schemas/endpoints.ts`
 * records: `.nullish()` infers `| undefined` where the generator writes an
 * optional nullable field, so the two describe the same values with different
 * types. Assignability *to* the DTO is the property that matters — this app must
 * never build a body the contract rejects.
 */
type _EventSendRequestSatisfiesContract = Expect<
  z.infer<typeof eventSendRequestSchema> extends EventSendRequestDto ? true : false
>;
