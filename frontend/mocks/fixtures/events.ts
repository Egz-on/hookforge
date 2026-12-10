import type { EventSendResponseDto } from "@/lib/api/dto";

import { addDeliveryRows } from "./deliveries";
import { subscribersOf } from "./endpoints";

/**
 * The dispatch half of the mock, and the only place idempotency is modelled.
 *
 * `POST /events/send` is the one route in this phase whose *status code* carries
 * information: **202** when the event is new and has been fanned out, **200**
 * when the `idempotency_key` matched a message already accepted and the server
 * is replaying its previous answer. The console's whole send panel exists to
 * make that difference visible, so a mock that answered 202 to everything would
 * turn its test into a claim about the mock.
 *
 * A replay returns the *original* `message_id` and the *original* delivery ids —
 * not a fresh set with `duplicate: true` bolted on. That is what makes the
 * contract useful: re-sending after a network timeout must not produce a second
 * webhook, and the caller has to be able to find the deliveries it already made.
 */

export interface SendResult {
  readonly body: EventSendResponseDto;
  /** 202 for a new dispatch, 200 for an idempotency hit. */
  readonly status: 200 | 202;
}

/**
 * Keyed by the idempotency key alone. The real backend scopes it to the
 * workspace (there is a unique index on the pair), which cannot matter here —
 * the mock serves one workspace at a time — and adding the scope would be
 * modelling a constraint no test can observe.
 */
let acceptedByKey = new Map<string, EventSendResponseDto>();

export function sendEventRow(
  eventType: string,
  idempotencyKey: string | null | undefined,
): SendResult {
  if (idempotencyKey) {
    const previous = acceptedByKey.get(idempotencyKey);
    if (previous !== undefined) {
      // `duplicate: true` on a body that is otherwise the first answer, verbatim.
      return { body: { ...previous, duplicate: true }, status: 200 };
    }
  }

  const messageId = crypto.randomUUID();
  // An event nobody subscribes to is still **accepted** — it simply fans out to
  // nobody. 202 with an empty `delivery_ids` is a real answer, and the panel has
  // to be able to say so.
  const rows = addDeliveryRows(
    messageId,
    subscribersOf(eventType).map((endpoint) => endpoint.id),
  );

  const body: EventSendResponseDto = {
    message_id: messageId,
    delivery_ids: rows.map((row) => row.id),
    duplicate: false,
  };

  if (idempotencyKey) acceptedByKey.set(idempotencyKey, body);

  return { body, status: 202 };
}

export function resetEventStore(): void {
  acceptedByKey = new Map();
}
