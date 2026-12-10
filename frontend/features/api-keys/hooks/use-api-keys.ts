"use client";

import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";

import { useSessionRecheck } from "@/features/toast/hooks/use-session-recheck";
import { listApiKeys } from "@/lib/api/api-keys";
import { normalizeError } from "@/lib/api/errors";
import { toApiKeySummary } from "@/lib/domain/mappers";
import type { ApiKeySummary } from "@/lib/domain/types";

import { apiKeyKeys } from "../keys";

/**
 * The API-key list read.
 *
 * `lib/api/api-keys.ts` speaks HTTP and hands back DTOs; this is where a DTO
 * becomes an `ApiKeySummary` and stops being a wire shape. The mapping happens
 * inside the `queryFn` rather than in a `select`, so what the cache holds is
 * already a view-model.
 *
 * The hook *does* take `workspaceId`, even though the request never puts it in
 * the URL — `/api-keys` is scoped by the `X-Workspace-Id` header, which the
 * fetcher attaches from the switcher's ambient selection. The parameter exists
 * purely as the `enabled` gate, and the gate is load-bearing: on a cold
 * document this query used to race `/me`, fire before any workspace was
 * selected, and go out with no header at all — which a single-membership
 * caller never notices (the backend resolves their default) and a
 * multi-workspace caller pays for with the backend's 400 refusal, a settled
 * error nothing ever refetched. Waiting for the selection is what every
 * path-scoped slice already does; this brings the one header-scoped read in
 * line.
 *
 * `isForbidden` is pre-answered here because a component may not name
 * `AppError` — the hook unpacks the error, the screen renders a state. The
 * GET is open to every role, so the flag is for the edges (a revoked
 * membership mid-session, a 403 the backend grows later), not the common path;
 * it exists so this hook reads like the members slice's and the screens can
 * treat the four resources uniformly.
 */

/** A stable identity, so a consumer's `useMemo` does not re-run on every render. */
const NONE: readonly ApiKeySummary[] = [];

export interface UseApiKeysResult {
  apiKeys: readonly ApiKeySummary[];
  isLoading: boolean;
  error: Error | null;
  /** True when the server *refused* the read — a denied state, not a broken one. */
  isForbidden: boolean;
  refetch(): void;
}

export function useApiKeys(workspaceId: string | null): UseApiKeysResult {
  const recheckSession = useSessionRecheck();

  const query = useQuery({
    queryKey: apiKeyKeys.list(),
    enabled: workspaceId !== null,
    // The signal comes from Query, so an unmount cancels the request rather
    // than resolving into a component that is gone.
    queryFn: async ({ signal }) => (await listApiKeys({ signal })).map(toApiKeySummary),
  });

  const isForbidden = query.error !== null && normalizeError(query.error).kind === "forbidden";

  // The read half of the stale-role race: mutation 403s self-heal through the
  // toast funnel, but a read 403 never raises a toast — so without this the
  // console would keep offering sections the server has started refusing. One
  // recheck per forbidden settlement; the effect sets no state.
  useEffect(() => {
    if (isForbidden) recheckSession();
  }, [isForbidden, recheckSession]);

  return {
    apiKeys: query.data ?? NONE,
    // `isLoading` and not `isPending`: the two differ for a disabled or a
    // paused query, and only this one means "there is nothing to show yet".
    isLoading: query.isLoading,
    error: query.error,
    isForbidden,
    refetch: () => void query.refetch(),
  };
}
