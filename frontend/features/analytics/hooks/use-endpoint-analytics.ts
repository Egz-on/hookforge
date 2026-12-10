"use client";

import { useQuery } from "@tanstack/react-query";

import { getEndpointAnalytics } from "@/lib/api/analytics";
import { toEndpointAnalytics } from "@/lib/domain/mappers";
import type { EndpointAnalytics } from "@/lib/domain/types";

import { analyticsKeys } from "../keys";

/**
 * One endpoint's rollup — the authoritative numbers for the per-endpoint page,
 * same provenance as the overview: server-computed, no parameters.
 *
 * A foreign or unknown id answers 404 by design (analytics must not be an
 * enumeration oracle), so `error` here carries "not yours" and "does not exist"
 * as one indistinguishable case. The screen words it that way rather than
 * guessing which one happened.
 */
export interface UseEndpointAnalyticsResult {
  analytics: EndpointAnalytics | null;
  isLoading: boolean;
  error: Error | null;
  refetch(): void;
}

export function useEndpointAnalytics(endpointId: string): UseEndpointAnalyticsResult {
  const query = useQuery({
    queryKey: analyticsKeys.endpoint(endpointId),
    queryFn: async ({ signal }) =>
      toEndpointAnalytics(await getEndpointAnalytics(endpointId, { signal })),
  });

  return {
    analytics: query.data ?? null,
    isLoading: query.isLoading,
    error: query.error,
    refetch: () => void query.refetch(),
  };
}
