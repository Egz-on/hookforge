import { z } from "zod";

import type {
  DeliveryAttemptDto,
  DeliveryDto,
  DeliveryStatusFilter,
  ReplayResponseDto,
} from "../dto";

import { isoDateTime, type Expect, type Matches } from "./parse";

/**
 * `/api/v1/deliveries`, validated at the edge.
 *
 * The delivery read model and its append-only attempt log are two shapes and two
 * requests, mirroring the backend's aggregate-vs-log split: the delivery mutates
 * as the engine retries, an attempt never does.
 */

/**
 * `status` is a free string, matching the contract, and that is not an
 * oversight — it is the same reasoning `schemas/me.ts` gives for `role`. The
 * backend does not narrow status in responses, and an enum here would reject a
 * status the engine legitimately started emitting, blanking a whole page over a
 * value the UI could have shown as unfamiliar. `deriveDeliveryState` is where an
 * unrecognised status becomes a defined pill.
 *
 * The four nullable fields are nullable in the contract and stay that way. A
 * delivery that has never been attempted has no latency, and coercing that to
 * `0` would render "0ms" — a measurement nobody took.
 */
export const deliveryResponseSchema = z.object({
  attempt_count: z.number().int().nonnegative(),
  completed_at: isoDateTime.nullable(),
  endpoint_id: z.uuid(),
  id: z.uuid(),
  last_http_status: z.number().int().nullable(),
  last_latency_ms: z.number().int().nullable(),
  next_retry_at: isoDateTime.nullable(),
  status: z.string(),
  webhook_message_id: z.uuid(),
});

/**
 * One attempt. `response_body` is a remote server's bytes, truncated by the
 * backend and kept here as an unexamined string — it is rendered as plain text
 * inside a `<pre>`, never as markup, and the component caps its length again as
 * defence in depth.
 */
export const deliveryAttemptResponseSchema = z.object({
  attempt_number: z.number().int().positive(),
  attempted_at: isoDateTime,
  http_status_code: z.number().int().nullable(),
  id: z.uuid(),
  latency_ms: z.number().int().nullable(),
  message_delivery_id: z.uuid(),
  response_body: z.string().nullable(),
  status: z.string(),
});

/**
 * The three statuses `GET /deliveries?status=` will actually query.
 *
 * An enum *here* where the response's `status` is a free string, and the
 * asymmetry is the point: this one is an outbound value the server validates at
 * its edge, so anything outside the set is a guaranteed 422. It is what a
 * `?status=` search param is parsed through before it can reach the API or a
 * query key — a crafted `?status=<script>` is rejected here, not forwarded.
 */
export const deliveryStatusFilterSchema = z.enum(["pending", "success", "dead_letter"]);

/**
 * The 202 body of `POST /deliveries/{id}/replay`. Two ids and nothing else —
 * the clone is read back through the list, so the response never carries a row
 * that could go stale in a cache.
 */
export const replayResponseSchema = z.object({
  new_delivery_id: z.uuid(),
  replay_job_id: z.uuid(),
});

type _DeliveryMatchesContract = Expect<
  Matches<z.infer<typeof deliveryResponseSchema>, DeliveryDto>
>;
type _DeliveryAttemptMatchesContract = Expect<
  Matches<z.infer<typeof deliveryAttemptResponseSchema>, DeliveryAttemptDto>
>;
type _StatusFilterMatchesContract = Expect<
  Matches<z.infer<typeof deliveryStatusFilterSchema>, DeliveryStatusFilter>
>;
type _ReplayMatchesContract = Expect<
  Matches<z.infer<typeof replayResponseSchema>, ReplayResponseDto>
>;
