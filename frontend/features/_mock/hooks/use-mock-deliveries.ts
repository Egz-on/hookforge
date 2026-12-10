"use client";

import { useQuery } from "@tanstack/react-query";

import { apiFetch } from "@/lib/api/fetcher";
import { toDelivery } from "@/lib/domain/mappers";
import { deliveryResponseSchema } from "@/lib/api/schemas/deliveries";
import { parseList } from "@/lib/api/schemas/parse";
import type { Delivery } from "@/lib/domain/types";

/**
 * TEMPORARY SCAFFOLDING — the whole `features/_mock` slice is deleted in Phase 2.
 *
 * It exists to prove the C→B→A pipeline while there is no backend to talk to:
 * fetcher → Zod at the edge → mapper → view-model → component. The underscore
 * marks it as not product code; nothing outside `_mock` may import it, and the
 * real deliveries slice (`features/deliveries`) is where this pattern lands for
 * good once queries are allowed to be real.
 */

/** The contract's list read. Relative, so MSW intercepts it identically everywhere. */
const DELIVERIES_PATH = "/api/v1/deliveries";

export const MOCK_DELIVERIES_KEY = ["_mock", "deliveries"] as const;

/** A stable identity, so `deliveries` does not change reference on every render. */
const NONE: readonly Delivery[] = [];

/**
 * One message for every failure mode. Phase 2 distinguishes them (a 401 is not a
 * 500 is not a schema drift); until there is a session to reason about, telling
 * the user which is which buys nothing and leaking the raw text costs.
 */
const FAILED_MESSAGE = "The deliveries could not be loaded. Try again in a moment.";

/**
 * The one function that is allowed to hold a DTO. Validation and mapping happen
 * here, together, because the gap between them is where an unvalidated wire
 * shape would escape upward.
 */
async function fetchDeliveries(signal: AbortSignal): Promise<Delivery[]> {
  const dtos = await apiFetch(DELIVERIES_PATH, {
    signal,
    parse: (data) => parseList(deliveryResponseSchema, data),
  });

  return dtos.map(toDelivery);
}

export interface UseMockDeliveriesResult {
  /** View-models only — a component of this slice never sees a DTO field. */
  deliveries: readonly Delivery[];
  isLoading: boolean;
  /** The cause, for logging and for tests that care which kind of failure it was. */
  error: Error | null;
  /**
   * What the page says, which is never `error.message`: `ApiError.message` is the
   * machine string `"500 internal_error: …"` and a validator's is a JSON dump of
   * issue objects. Both belong in the console. Deciding what a failure *reads*
   * like is the hook's job for the same reason deciding what loading looks like
   * is — the component is left with markup.
   */
  errorMessage: string | null;
}

/**
 * Hooks conduct, components render. Everything a delivery table needs to decide
 * — is it still loading, did it fail, what are the rows — is resolved here, so
 * the component is left with nothing but markup.
 *
 * The result is deliberately narrower than TanStack's: exposing the whole query
 * object would let a component start calling `refetch()` and quietly become the
 * thing that conducts.
 */
export function useMockDeliveries(): UseMockDeliveriesResult {
  const query = useQuery({
    queryKey: MOCK_DELIVERIES_KEY,
    // The signal comes from Query, so an unmount cancels the request rather than
    // resolving into a component that is gone.
    queryFn: ({ signal }) => fetchDeliveries(signal),
  });

  return {
    deliveries: query.data ?? NONE,
    isLoading: query.isPending,
    error: query.error,
    errorMessage: query.error ? FAILED_MESSAGE : null,
  };
}
