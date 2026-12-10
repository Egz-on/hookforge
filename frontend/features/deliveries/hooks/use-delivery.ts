"use client";

import { useQuery } from "@tanstack/react-query";

import { getDelivery, listDeliveryAttempts } from "@/lib/api/deliveries";
import { toAttempt, toDelivery } from "@/lib/domain/mappers";
import type { Delivery, DeliveryAttempt } from "@/lib/domain/types";

import { deliveryKeys } from "../keys";

/**
 * One delivery, as two reads.
 *
 * `GET /deliveries/{id}` is the mutable read model; `GET /deliveries/{id}/attempts`
 * is the append-only log. They are separate queries because they are separate
 * things: the delivery's counters advance while the page is open, the attempts
 * behind them never change once written. Fetching them together would put the
 * log's bytes on the list's critical path and force a refetch of one to refresh
 * the other.
 */

const NO_ATTEMPTS: readonly DeliveryAttempt[] = [];

export interface UseDeliveryResult {
  delivery: Delivery | null;
  isLoading: boolean;
  error: Error | null;
  refetch(): void;
}

export function useDelivery(id: string): UseDeliveryResult {
  const query = useQuery({
    queryKey: deliveryKeys.detail(id),
    /**
     * Mapped in the `queryFn` rather than in a `select`, for the reason
     * `use-deliveries.ts` records at length: `deriveDeliveryState` reads a
     * clock, and a `select` runs during render, where reading a clock produces a
     * value that changes with nothing to explain it. The derived state is
     * therefore as fresh as the row it belongs to — no fresher, and no staler.
     */
    queryFn: async ({ signal }) => toDelivery(await getDelivery(id, { signal })),
  });

  return {
    delivery: query.data ?? null,
    isLoading: query.isLoading,
    error: query.error,
    refetch: () => void query.refetch(),
  };
}

export interface UseDeliveryAttemptsResult {
  attempts: readonly DeliveryAttempt[];
  isLoading: boolean;
  error: Error | null;
  refetch(): void;
}

/**
 * The log. Ordered oldest-first by the backend and kept that way — a timeline
 * that read newest-first would put attempt #6 above attempt #1 and make an
 * escalating backoff look like a de-escalating one.
 */
export function useDeliveryAttempts(id: string): UseDeliveryAttemptsResult {
  const query = useQuery({
    queryKey: deliveryKeys.attempts(id),
    queryFn: async ({ signal }) => (await listDeliveryAttempts(id, { signal })).map(toAttempt),
    /**
     * Attempts are immutable once written, so a refetch can only ever *add* to
     * them. A longer stale time than the client default keeps re-opening a
     * delivery from re-reading a log that cannot have changed for a finished one
     * — and the detail's own refresh is what covers one that has not.
     */
    staleTime: 60_000,
  });

  return {
    attempts: query.data ?? NO_ATTEMPTS,
    isLoading: query.isLoading,
    error: query.error,
    refetch: () => void query.refetch(),
  };
}
