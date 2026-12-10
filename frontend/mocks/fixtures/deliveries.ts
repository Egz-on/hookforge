import type { DeliveryDto } from "@/lib/api/dto";

import { ENDPOINT_IDS } from "./endpoints";

/**
 * One row per state the contract can actually produce, so a story, a test or a
 * dev preview that renders this list exercises every delivery colour without
 * composing its own data. The contract persists three statuses — `retrying` is
 * the `pending` row that has attempts behind it and a retry still ahead of it
 * (see `lib/domain/mappers`), and `failed` is never persisted at all, so no
 * fixture can honestly carry it.
 */

/**
 * The one timestamp here that cannot be a literal.
 *
 * `retrying` means "in backoff", which `deriveDeliveryState` reads as a
 * `next_retry_at` that has **not** arrived — so a fixed date makes the fixture
 * mean `retrying` on the day it was written and `pending` forever after. A
 * fixture whose meaning expires is worse than a dynamic one: it goes on passing
 * its schema while quietly no longer demonstrating the case it was added for.
 */
const NEXT_RETRY_AT = new Date(Date.now() + 5 * 60_000).toISOString();

export const DELIVERY_IDS = {
  landed: "2c7e4a91-6d35-4f82-b0c9-8e1a5d47f206",
  queued: "8b5d0f27-9e14-4c63-a72f-0d63b8e91a45",
  backingOff: "5e91c3b8-2f47-40da-9b16-7c8e2a5f30d1",
  deadLettered: "a41f7d06-3b58-4e29-8fc4-1d2e6b90a573",
} as const;

export const deliveryFixtures = [
  {
    id: DELIVERY_IDS.landed,
    endpoint_id: ENDPOINT_IDS.orders,
    webhook_message_id: "4d9b1e35-8c72-4a06-91fe-3b5c7d0a2e84",
    status: "success",
    attempt_count: 1,
    last_http_status: 200,
    last_latency_ms: 143,
    next_retry_at: null,
    completed_at: "2026-07-21T09:14:22.418Z",
  },
  {
    // Accepted, not yet dispatched: no attempts, nothing scheduled.
    id: DELIVERY_IDS.queued,
    endpoint_id: ENDPOINT_IDS.ops,
    webhook_message_id: "c60a7f14-2d89-4b53-8e07-9f3a1c5b6d20",
    status: "pending",
    attempt_count: 0,
    last_http_status: null,
    last_latency_ms: null,
    next_retry_at: null,
    completed_at: null,
  },
  {
    // Still `pending` on the wire, `retrying` in the UI.
    id: DELIVERY_IDS.backingOff,
    endpoint_id: ENDPOINT_IDS.ops,
    webhook_message_id: "7e3b0c56-4a91-42d7-b6f8-05c2e9a7d183",
    status: "pending",
    attempt_count: 3,
    last_http_status: 503,
    last_latency_ms: 4120,
    next_retry_at: NEXT_RETRY_AT,
    completed_at: null,
  },
  {
    id: DELIVERY_IDS.deadLettered,
    endpoint_id: ENDPOINT_IDS.staging,
    webhook_message_id: "e8f26b03-9d47-4c15-a3b8-72d0e61f9c4a",
    status: "dead_letter",
    attempt_count: 6,
    last_http_status: 500,
    last_latency_ms: 9987,
    next_retry_at: null,
    completed_at: "2026-07-21T08:52:11.007Z",
  },
] satisfies DeliveryDto[];

/**
 * When each delivery's *event* was created. `DeliveryResponse` itself carries no
 * `created_at` — the backend's `since`/`until` filters run on the joined event's
 * timestamp — so the handler needs this side table to model them at all.
 * Ordered oldest (deadLettered) to newest (queued), consistent with the story
 * the rows tell.
 */
const SEEDED_CREATED_AT: Record<string, string> = {
  [DELIVERY_IDS.deadLettered]: "2026-07-21T08:30:00.000Z",
  [DELIVERY_IDS.landed]: "2026-07-21T09:10:00.000Z",
  [DELIVERY_IDS.backingOff]: "2026-07-21T09:12:00.000Z",
  [DELIVERY_IDS.queued]: "2026-07-21T09:18:00.000Z",
};

/**
 * The live board — mutable from Phase 3, because `POST /events/send` creates
 * deliveries and the whole point of the send panel is watching them appear.
 *
 * Newest first, which is the order `GET /deliveries` documents ("newest first")
 * and the order the offset pagination assumes.
 */
let deliveries: DeliveryDto[] = [...deliveryFixtures];
let createdAt: Record<string, string> = { ...SEEDED_CREATED_AT };

export function listDeliveryRows(): DeliveryDto[] {
  return [...deliveries];
}

export function findDeliveryRow(id: string): DeliveryDto | null {
  return deliveries.find((delivery) => delivery.id === id) ?? null;
}

/** The event timestamp the `since`/`until` filters run on. */
export function deliveryCreatedAt(id: string): string | undefined {
  return createdAt[id];
}

/**
 * The fan-out: one delivery per subscribed endpoint, all `pending` with no
 * attempts — which is exactly what the engine writes before a worker picks any
 * of them up.
 */
export function addDeliveryRows(messageId: string, endpointIds: readonly string[]): DeliveryDto[] {
  const now = new Date().toISOString();

  const rows: DeliveryDto[] = endpointIds.map((endpointId) => ({
    id: crypto.randomUUID(),
    webhook_message_id: messageId,
    endpoint_id: endpointId,
    status: "pending",
    attempt_count: 0,
    next_retry_at: null,
    completed_at: null,
    last_http_status: null,
    last_latency_ms: null,
  }));

  deliveries = [...rows, ...deliveries];
  for (const row of rows) createdAt[row.id] = now;

  return rows;
}

/**
 * Test-only seeding: a fresh dead-letter row, as the engine would have written
 * it after a spent retry budget. The e2e specs use it for two things the four
 * seeded fixtures cannot express — a *bulk* selection of replayable rows, and
 * a row that "happened while the socket was down" for the reconcile spec. The
 * app itself never calls this; only the engine writes dead letters.
 */
export function seedDeadLetterRow(endpointId: string): DeliveryDto {
  const now = new Date().toISOString();
  const row: DeliveryDto = {
    id: crypto.randomUUID(),
    webhook_message_id: crypto.randomUUID(),
    endpoint_id: endpointId,
    status: "dead_letter",
    attempt_count: 6,
    next_retry_at: null,
    completed_at: now,
    last_http_status: 503,
    last_latency_ms: 4210,
  };

  deliveries = [row, ...deliveries];
  createdAt[row.id] = now;

  return row;
}

export type ReplayRowResult =
  | { outcome: "replayed"; newDeliveryId: string }
  | { outcome: "not_found" }
  | { outcome: "not_replayable" };

/**
 * `POST /deliveries/{id}/replay`, as the engine performs it: the message is
 * cloned and a **fresh** delivery is enqueued to the same endpoint — new id,
 * new message id, `pending`, zero attempts — while the original row is left
 * exactly as it was. Only a spent delivery may be replayed (`failed` /
 * `dead_letter`); in practice that means `dead_letter`, since `failed` never
 * persists. No dedupe on purpose: replaying twice IS two deliveries, which is
 * the fact the confirm dialog exists to state.
 */
export function replayDeliveryRow(id: string): ReplayRowResult {
  const original = findDeliveryRow(id);
  if (original === null) return { outcome: "not_found" };
  if (original.status !== "failed" && original.status !== "dead_letter") {
    return { outcome: "not_replayable" };
  }

  const now = new Date().toISOString();
  const clone: DeliveryDto = {
    id: crypto.randomUUID(),
    webhook_message_id: crypto.randomUUID(),
    endpoint_id: original.endpoint_id,
    status: "pending",
    attempt_count: 0,
    next_retry_at: null,
    completed_at: null,
    last_http_status: null,
    last_latency_ms: null,
  };

  deliveries = [clone, ...deliveries];
  createdAt[clone.id] = now;

  return { outcome: "replayed", newDeliveryId: clone.id };
}

export function resetDeliveryStore(): void {
  deliveries = [...deliveryFixtures];
  createdAt = { ...SEEDED_CREATED_AT };
}
