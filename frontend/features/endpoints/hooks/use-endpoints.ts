"use client";

import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import { getEndpoint, listEndpoints } from "@/lib/api/endpoints";
import { toEndpoint } from "@/lib/domain/mappers";
import type { Endpoint } from "@/lib/domain/types";

import { endpointKeys } from "../keys";

/**
 * The endpoint reads.
 *
 * `lib/api/endpoints.ts` speaks HTTP and hands back DTOs; this is where a DTO
 * becomes an `Endpoint` and stops being a wire shape. The mapping happens inside
 * the `queryFn` rather than in a `select`, so what the cache holds is already a
 * view-model — a `select` would re-run the mapper on every render and hand a new
 * array identity to every consumer each time.
 *
 * The result types are deliberately narrower than TanStack's. Handing the whole
 * query object to a component would let it start calling `refetch()`, and a
 * component that conducts is the thing the B layer exists to prevent.
 */

/** A stable identity, so a consumer's `useMemo` does not re-run on every render. */
const NONE: readonly Endpoint[] = [];

export interface UseEndpointsResult {
  endpoints: readonly Endpoint[];
  isLoading: boolean;
  error: Error | null;
  refetch(): void;
}

export function useEndpoints(): UseEndpointsResult {
  const query = useQuery({
    queryKey: endpointKeys.list(),
    // The signal comes from Query, so an unmount cancels the request rather than
    // resolving into a component that is gone.
    queryFn: async ({ signal }) => (await listEndpoints({ signal })).map(toEndpoint),
  });

  return {
    endpoints: query.data ?? NONE,
    // `isLoading` and not `isPending`: the two differ for a disabled or a
    // paused query, and only this one means "there is nothing to show yet".
    isLoading: query.isLoading,
    error: query.error,
    refetch: () => void query.refetch(),
  };
}

export interface UseEndpointResult {
  endpoint: Endpoint | null;
  isLoading: boolean;
  error: Error | null;
  refetch(): void;
}

/**
 * One endpoint, by id.
 *
 * It does not seed itself from the list cache, and that is a deliberate cost. A
 * list row is a full `EndpointResponse`, so seeding would render instantly — but
 * it would also make a deep link into a *stale* read whenever the list happened
 * to be warm, and the detail screen is where somebody checks whether their
 * subscriptions actually saved.
 */
export function useEndpoint(id: string | null): UseEndpointResult {
  const query = useQuery({
    queryKey: endpointKeys.detail(id ?? ""),
    queryFn: async ({ signal }) => toEndpoint(await getEndpoint(id!, { signal })),
    enabled: id !== null,
  });

  return {
    endpoint: query.data ?? null,
    isLoading: query.isLoading,
    error: query.error,
    refetch: () => void query.refetch(),
  };
}

/**
 * `id → endpoint`, for the delivery rows.
 *
 * `DeliveryResponse` carries an `endpoint_id` and nothing else about the
 * endpoint — no URL, no name — so a deliveries table either shows a raw UUID or
 * resolves it. Resolving it from the endpoints list the console has already
 * loaded costs one request for the whole page, where a per-row lookup would be
 * an N+1 against an API that offers no batch read.
 *
 * Built with `useMemo` over the query's data rather than inside `select`,
 * because a `Map` built in `select` is a new identity on every render and would
 * defeat the memoisation of everything downstream of it.
 */
export function useEndpointsMap(): ReadonlyMap<string, Endpoint> {
  const { endpoints } = useEndpoints();

  return useMemo(() => new Map(endpoints.map((endpoint) => [endpoint.id, endpoint])), [endpoints]);
}
