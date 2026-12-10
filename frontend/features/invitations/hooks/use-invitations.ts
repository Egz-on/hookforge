"use client";

import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";

import { useSessionRecheck } from "@/features/toast/hooks/use-session-recheck";
import { normalizeError } from "@/lib/api/errors";
import { listInvitations } from "@/lib/api/invitations";
import { toInvitation } from "@/lib/domain/mappers";
import type { Invitation } from "@/lib/domain/types";

import { invitationKeys } from "../keys";

/**
 * The invitations read — pending rows in spirit, every row in fact.
 *
 * The backend keeps no status column: expired invitations stay listed until
 * someone revokes them, so "expired" is computed at render time from
 * `expiresAt` (the table takes a `now` prop for exactly that) and never stored
 * on the view-model where it would go stale.
 *
 * `workspaceId` is a parameter for the members slice's reason: the routes
 * scope by path, and the dependency rule keeps another slice's provider out of
 * these hooks — the screen reads the selection once and hands it down. `null`
 * disables the query.
 */

/** A stable identity, so a consumer's `useMemo` does not re-run on every render. */
const NONE: readonly Invitation[] = [];

export interface UseInvitationsResult {
  invitations: readonly Invitation[];
  isLoading: boolean;
  error: Error | null;
  /** True when the server *refused* the read — the stale-role case, not a failure. */
  isForbidden: boolean;
  refetch(): void;
}

export function useInvitations(workspaceId: string | null): UseInvitationsResult {
  const recheckSession = useSessionRecheck();

  const query = useQuery({
    queryKey: invitationKeys.list(),
    // The signal comes from Query, so an unmount cancels the request rather
    // than resolving into a component that is gone.
    queryFn: async ({ signal }) =>
      (await listInvitations(workspaceId!, { signal })).map(toInvitation),
    enabled: workspaceId !== null,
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
    invitations: query.data ?? NONE,
    isLoading: query.isLoading,
    error: query.error,
    isForbidden,
    refetch: () => void query.refetch(),
  };
}
