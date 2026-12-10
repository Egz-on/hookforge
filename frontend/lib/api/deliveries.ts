import type {
  DeliveryAttemptDto,
  DeliveryDto,
  DeliveryListQueryDto,
  ReplayResponseDto,
} from "./dto";
import { apiRequest, type QueryValue, type RequestScope } from "./fetcher";
import {
  deliveryAttemptResponseSchema,
  deliveryResponseSchema,
  replayResponseSchema,
} from "./schemas/deliveries";
import { parseList } from "./schemas/parse";

/**
 * The deliveries resource, as HTTP.
 *
 * Read-mostly, and that is still the shape of it: the engine owns a delivery's
 * truth — `attempt_count` advances on a worker, `next_retry_at` ticks on a
 * schedule — so nothing here edits a row. The one write is `replayDelivery`,
 * which does not mutate the delivery either: it asks the engine to clone the
 * message into a *new* one.
 *
 * The detail is two calls rather than one, mirroring the backend's split: the
 * delivery is a mutable read model, the attempts are an append-only log. Keeping
 * them apart is what lets the list stay light and the timeline refetch on its
 * own.
 */

const DELIVERIES_PATH = "/api/v1/deliveries";

function deliveryPath(id: string): string {
  return `${DELIVERIES_PATH}/${encodeURIComponent(id)}`;
}

/**
 * The query as the *contract* declares it — snake_case, `limit`/`offset`, and
 * nothing else. The view-model's `DeliveryFilters` is translated into this shape
 * one layer up, so the wire's parameter names stop here.
 *
 * `null` and `undefined` are both dropped by `buildUrl`, so an unset filter
 * simply does not appear in the URL rather than travelling as the string
 * "null" — which FastAPI would reject as a malformed UUID.
 */
export function listDeliveries(
  query: DeliveryListQueryDto,
  { signal }: RequestScope = {},
): Promise<DeliveryDto[]> {
  return apiRequest(DELIVERIES_PATH, {
    signal,
    // `DeliveryListQueryDto` is a record of optional scalars, which is exactly
    // what `query` accepts — the cast names that rather than widening the
    // parameter and losing the contract tie.
    query: query as Record<string, QueryValue>,
    parse: (data) => parseList(deliveryResponseSchema, data),
  });
}

export function getDelivery(id: string, { signal }: RequestScope = {}): Promise<DeliveryDto> {
  return apiRequest(deliveryPath(id), {
    signal,
    parse: (data) => deliveryResponseSchema.parse(data),
  });
}

/**
 * The append-only log, oldest first as the backend orders it. A delivery that
 * has not been dispatched yet answers with an empty array, not a 404 — an
 * absence of attempts is a state, not a missing resource.
 */
export function listDeliveryAttempts(
  id: string,
  { signal }: RequestScope = {},
): Promise<DeliveryAttemptDto[]> {
  return apiRequest(`${deliveryPath(id)}/attempts`, {
    signal,
    parse: (data) => parseList(deliveryAttemptResponseSchema, data),
  });
}

/**
 * The one write on this resource, and the Phase 4 arrival the file header
 * promised. 202 with two ids: the engine *clones* the message and enqueues a
 * fresh delivery — the original's history is untouched, and there is no
 * idempotency dedupe, so calling this twice is two new deliveries. The confirm
 * dialog and the disabled-while-pending button exist because of that sentence.
 *
 * JWT-only by contract (`require_role(MEMBER, jwt_only=True)`): an API-key
 * caller gets a 403 because a replay records *who* asked, and a key is not a
 * who. Browser sessions are always JWTs, so the dashboard only meets that 403
 * if a proxy stripped its auth — but the mapping exists so the sentence shown
 * is the contract's, not a generic "forbidden".
 */
export function replayDelivery(
  id: string,
  { signal }: RequestScope = {},
): Promise<ReplayResponseDto> {
  return apiRequest(`${deliveryPath(id)}/replay`, {
    method: "POST",
    signal,
    parse: (data) => replayResponseSchema.parse(data),
  });
}
