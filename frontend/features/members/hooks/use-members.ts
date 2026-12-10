"use client";

import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";

import { useSessionRecheck } from "@/features/toast/hooks/use-session-recheck";
import { normalizeError } from "@/lib/api/errors";
import { listMembers } from "@/lib/api/members";
import { toMember } from "@/lib/domain/mappers";
import type { Member } from "@/lib/domain/types";

import { memberKeys } from "../keys";

/**
 * The roster read.
 *
 * `lib/api/members.ts` speaks HTTP and hands back DTOs; this is where a DTO
 * becomes a `Member` and stops being a wire shape. The mapping happens inside
 * the `queryFn` rather than in a `select`, so what the cache holds is already
 * a view-model.
 *
 * `workspaceId` arrives as a *parameter* rather than being read from
 * `useCurrentWorkspace()`, and that is the dependency rule, not a style
 * choice: the workspace context lives in `features/auth/providers`, and one
 * slice's hooks may not import another's providers — only the screens under
 * `app/` compose across slices, so the screen reads the selection once and
 * hands it to every hook on the page. The members routes scope by **path**
 * (the ambient `X-Workspace-Id` header is ignored), so the id has to travel
 * explicitly anyway. `null` means "no workspace selected yet" — or "the gate
 * already said no" — and the query simply does not run.
 *
 * `isForbidden` is pre-answered here because a component may not name
 * `AppError`: the hook unpacks the error, the screen renders a state. A 403
 * from this read means the caller's role changed under an open tab — the
 * denied state, not the broken one.
 */

/** A stable identity, so a consumer's `useMemo` does not re-run on every render. */
const NONE: readonly Member[] = [];

export interface UseMembersResult {
  members: readonly Member[];
  isLoading: boolean;
  error: Error | null;
  /** True when the server *refused* the read — the stale-role case, not a failure. */
  isForbidden: boolean;
  refetch(): void;
}

export function useMembers(workspaceId: string | null): UseMembersResult {
  const recheckSession = useSessionRecheck();

  const query = useQuery({
    queryKey: memberKeys.list(),
    // The signal comes from Query, so an unmount cancels the request rather
    // than resolving into a component that is gone. The non-null assertion is
    // covered by `enabled` below.
    queryFn: async ({ signal }) => (await listMembers(workspaceId!, { signal })).map(toMember),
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
    members: query.data ?? NONE,
    // `isLoading` and not `isPending`: the two differ for a disabled query,
    // and only this one means "there is something to wait for".
    isLoading: query.isLoading,
    error: query.error,
    isForbidden,
    refetch: () => void query.refetch(),
  };
}
