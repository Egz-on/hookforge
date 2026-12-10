"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import { useEffect, useMemo } from "react";

import { useSessionRecheck } from "@/features/toast/hooks/use-session-recheck";
import { listAuditLogs } from "@/lib/api/audit";
import { normalizeError } from "@/lib/api/errors";
import { toAuditQuery, type AuditFilters } from "@/lib/domain/audit-filters";
import { toAuditEntry } from "@/lib/domain/mappers";
import type { AuditEntry } from "@/lib/domain/types";

import { auditKeys } from "../keys";

/**
 * The audit ledger, paged.
 *
 * `GET /workspaces/{id}/audit-logs` returns a **bare array** — no total, no
 * cursor — so offset pagination is the only tool the contract offers, exactly
 * as it is for deliveries. The next offset is how many rows are already held,
 * and `hasNextPage` is "the last page came back full". The known edge is the
 * same too: a final page holding *exactly* `AUDIT_PAGE_SIZE` rows costs one
 * extra empty fetch before `hasNextPage` flips false — cheaper than a count
 * round-trip on every view of an append-only log.
 *
 * The route is **path**-scoped: the workspace id travels in the URL, not the
 * `X-Workspace-Id` header, so the id arrives as a *parameter* — the screen
 * reads the selection from `useCurrentWorkspace` and hands it down, because a
 * slice's hooks may not import another slice's providers (the same seam the
 * members and api-keys slices settled on; only the routing layer composes
 * across slices). The id is *not* in the query key — `WorkspaceProvider`
 * invalidates every non-session query on a switch, so scoping the key would
 * only duplicate that machinery — and the query is disabled until a workspace
 * is selected, because `/workspaces/null/audit-logs` is a request with no
 * meaning.
 *
 * `isForbidden` is pre-answered here because a component may not name
 * `AppError` — the hook unpacks the error, the screen renders a state. The
 * ledger is admin-gated server-side (`InsufficientRoleError` for viewer and
 * member), so unlike the api-keys list this flag is a state a real user can
 * reach by URL alone.
 */

/** The contract's default page size; its cap is 200. */
export const AUDIT_PAGE_SIZE = 50;

/** A stable identity, so a consumer's `useMemo` does not re-run on every render. */
const NONE: readonly AuditEntry[] = [];

export interface UseAuditLogResult {
  entries: readonly AuditEntry[];
  isLoading: boolean;
  /** True while a *further* page is in flight — the first load is `isLoading`. */
  isFetchingNextPage: boolean;
  hasNextPage: boolean;
  fetchNextPage(): void;
  error: Error | null;
  /** True when the server *refused* the read — a denied state, not a broken one. */
  isForbidden: boolean;
  refetch(): void;
}

export function useAuditLog(workspaceId: string | null, filters: AuditFilters): UseAuditLogResult {
  const recheckSession = useSessionRecheck();

  const query = useInfiniteQuery({
    queryKey: auditKeys.list(filters),
    enabled: workspaceId !== null,
    // Mapped here, in the queryFn, so what the cache holds is already a
    // view-model; the signal comes from Query, so an unmount cancels the
    // request rather than resolving into a component that is gone.
    queryFn: async ({ pageParam, signal }) => {
      const dtos = await listAuditLogs(
        // Non-null by the `enabled` gate above: a disabled query never runs its
        // queryFn, so the assertion documents the invariant rather than hiding a
        // hole.
        workspaceId!,
        toAuditQuery(filters, pageParam, AUDIT_PAGE_SIZE),
        { signal },
      );
      return dtos.map(toAuditEntry);
    },
    initialPageParam: 0,
    /**
     * The offset is derived from what has actually been received rather than
     * from `pages.length * limit`. They agree only while every page comes back
     * full — and the one time they disagree is exactly when a short page has
     * already been served, where multiplying would skip rows.
     */
    getNextPageParam: (lastPage, allPages) =>
      lastPage.length < AUDIT_PAGE_SIZE
        ? undefined
        : allPages.reduce((total, page) => total + page.length, 0),
  });

  /**
   * The pages, flattened once and deduped by id. `useMemo` rather than a bare
   * expression because the result is the virtualizer's row source — a new
   * array identity each render would re-render every mounted row for nothing.
   *
   * The dedupe exists because offset paging drifts: a row written between two
   * fetches shifts every existing row down one, so page N+1's first row
   * re-serves page N's last. First occurrence wins — the ledger is newest
   * first, so the earlier page saw the row first. Id-dedupe is *complete*
   * here, not a mitigation: drift can also skip rows, but only when rows are
   * deleted out from under the offset, and this ledger is append-only —
   * deletion does not happen, so drift can only duplicate, never skip.
   */
  const entries = useMemo(() => {
    const pages = query.data?.pages;
    if (pages === undefined) return NONE;

    const byId = new Map<string, AuditEntry>();
    for (const page of pages) {
      for (const entry of page) {
        if (!byId.has(entry.id)) byId.set(entry.id, entry);
      }
    }
    return [...byId.values()];
  }, [query.data]);

  const isForbidden = query.error !== null && normalizeError(query.error).kind === "forbidden";

  // The read half of the stale-role race: mutation 403s self-heal through the
  // toast funnel, but a read 403 never raises a toast — so without this the
  // console would keep offering sections the server has started refusing. One
  // recheck per forbidden settlement; the effect sets no state.
  useEffect(() => {
    if (isForbidden) recheckSession();
  }, [isForbidden, recheckSession]);

  return {
    entries,
    // `isLoading` and not `isPending`: the two differ for a disabled query —
    // no workspace selected yet — and only this one means "a request is
    // actually finding out".
    isLoading: query.isLoading,
    isFetchingNextPage: query.isFetchingNextPage,
    hasNextPage: query.hasNextPage,
    fetchNextPage: () => void query.fetchNextPage(),
    error: query.error,
    isForbidden,
    refetch: () => void query.refetch(),
  };
}
