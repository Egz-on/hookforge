"use client";

import { useQuery } from "@tanstack/react-query";

import { listAlertRules } from "@/lib/api/alerts";
import { toAlertRule } from "@/lib/domain/mappers";
import type { AlertRule } from "@/lib/domain/types";

import { alertKeys } from "../keys";

/**
 * The rules list — unpaginated by contract, so one read is the whole surface.
 *
 * The mapping happens inside the `queryFn` rather than in a `select`, so what
 * the cache holds is already a view-model; a `select` would re-run the mapper
 * on every render and hand a new array identity to every consumer each time.
 * The result type is deliberately narrower than TanStack's — a component that
 * could conduct the query is the thing the B layer exists to prevent.
 */

/** A stable identity, so a consumer's `useMemo` does not re-run on every render. */
const NONE: readonly AlertRule[] = [];

export interface UseAlertRulesResult {
  rules: readonly AlertRule[];
  isLoading: boolean;
  error: Error | null;
  refetch(): void;
}

export function useAlertRules(): UseAlertRulesResult {
  const query = useQuery({
    queryKey: alertKeys.rules(),
    // The signal comes from Query, so an unmount cancels the request rather
    // than resolving into a component that is gone.
    queryFn: async ({ signal }) => (await listAlertRules({ signal })).map(toAlertRule),
  });

  return {
    rules: query.data ?? NONE,
    // `isLoading` and not `isPending`: only this one means "there is nothing
    // to show yet".
    isLoading: query.isLoading,
    error: query.error,
    refetch: () => void query.refetch(),
  };
}
