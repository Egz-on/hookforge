"use client";

import { useEffect, useRef, useState } from "react";

import { ErrorState } from "@/components/feedback/error-state";
import { SkeletonPanel } from "@/components/feedback/skeleton-block";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { PermissionDeniedState } from "@/components/ui/permission-denied-state";
import { AuditEntryDetail } from "@/features/audit/components/audit-entry-detail";
import { AuditFilterBar } from "@/features/audit/components/audit-filter-bar";
import { AuditLogTable } from "@/features/audit/components/audit-log-table";
import { useAuditFilters } from "@/features/audit/hooks/use-audit-filters";
import { useAuditLog } from "@/features/audit/hooks/use-audit-log";
import { useCan } from "@/features/auth/hooks/use-permissions";
import { useCurrentWorkspace } from "@/features/auth/providers/workspace-provider";
import { useSessionRecheck } from "@/features/toast/hooks/use-session-recheck";
import { hasAuditFilters } from "@/lib/domain/audit-filters";
import type { AuditEntry } from "@/lib/domain/types";

/**
 * The audit ledger's screen — the one file in this route that knows how the
 * pieces connect: the URL-synced filters, the paged query, the virtualised
 * table, and the detail panel a selected row opens.
 *
 * It renders inside the settings layout's max-width column, so unlike the
 * top-level screens it returns a fragment rather than its own container — a
 * second `max-w` wrapper here would double the gutters.
 *
 * The capability gate is a UX courtesy, not authorization: the backend
 * re-resolves the caller's role on every request and `require_workspace_role`
 * answers a viewer with 403. Both denials render the same
 * `PermissionDeniedState` — one saves the request, the other reports its
 * refusal — because to the person reading, the two are one fact. The data
 * hooks live in a child component so a role the gate already refused does not
 * still fire a request the server would only bounce.
 */

export function AuditScreen() {
  const canRead = useCan("audit.read");
  const denied = !canRead;

  // A *promotion* produces no request at all from a denied screen — nothing
  // 403s, so nothing funnels into a recheck — which would leave a freshly
  // promoted admin staring at this denial until something else touched the
  // session. Landing on the denied state re-asks once.
  const recheckSession = useSessionRecheck();
  useEffect(() => {
    if (denied) recheckSession();
  }, [denied, recheckSession]);

  return (
    <>
      <header>
        <h1 className="font-display text-text text-[24px] leading-tight font-semibold tracking-[-0.01em]">
          Audit log
        </h1>
        <p className="text-muted mt-2 max-w-[62ch] text-[14px] leading-relaxed">
          Every membership and invitation change in this workspace, newest first. The ledger is
          append-only — nothing here can be edited or deleted, which is the point of it.
        </p>
      </header>

      {canRead ? (
        <AuditLedger />
      ) : (
        <PermissionDeniedState hint="Reading the audit log requires the admin role or higher in this workspace. Ask a workspace admin if you need it." />
      )}
    </>
  );
}

function AuditLedger() {
  const { workspaceId } = useCurrentWorkspace();
  const { filters, setFilters, clear } = useAuditFilters();
  const {
    entries,
    isLoading,
    isFetchingNextPage,
    hasNextPage,
    fetchNextPage,
    error,
    isForbidden,
    refetch,
  } = useAuditLog(workspaceId, filters);

  /** The selected row's entry — the detail panel's whole input. Local state,
      not the URL: a half-read drawer is a gesture, not a view to bookmark. */
  const [selected, setSelected] = useState<AuditEntry | null>(null);

  /**
   * A filter change drops the selection: the row it names may no longer be in
   * the view, and a panel explaining an entry the table no longer shows reads
   * as a bug. Ref-compared so the initial mount does not spend a render
   * clearing an empty selection.
   */
  const filtersRef = useRef(filters);
  useEffect(() => {
    if (filtersRef.current === filters) return;
    filtersRef.current = filters;
    setSelected(null);
  }, [filters]);

  // The stale-gate case: the capability said yes (an old `/me`), the server
  // said no. Same calm answer as the gate — not the red error surface.
  if (isForbidden) {
    return (
      <PermissionDeniedState hint="The server refused this read — your role in this workspace has changed. Ask a workspace admin if you still need it." />
    );
  }

  return (
    <>
      <AuditFilterBar value={filters} onChange={setFilters} />

      {error ? (
        <ErrorState
          title="The audit log didn't load"
          description="Retrying re-runs just this request — the filters above and your session stay as they are."
          onRetry={refetch}
        />
      ) : isLoading ? (
        <SkeletonPanel rows={8} header={false} />
      ) : entries.length === 0 ? (
        <EmptyState
          title="No matching audit entries"
          description={
            hasAuditFilters(filters)
              ? "Nothing in the ledger matches these filters. Widen the window or clear them."
              : "Membership and invitation changes will appear here as they happen."
          }
          action={
            hasAuditFilters(filters) ? (
              <Button variant="ghost" onClick={clear}>
                Clear filters
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          <AuditLogTable
            entries={entries}
            selectedId={selected?.id ?? null}
            onSelect={setSelected}
            onLoadMore={fetchNextPage}
            hasMore={hasNextPage}
            isLoadingMore={isFetchingNextPage}
          />
          {selected !== null ? (
            <AuditEntryDetail
              entry={selected}
              // B3: opening rises 4px and fades in, so the panel doesn't
              // teleport in under the table. Mount-only: picking another row
              // while it's open swaps the content in place, since replaying
              // the entrance per row would make browsing the ledger slower.
              // `starting:` is the entrance state, so reduced motion is the
              // absence of a rule.
              className="motion-safe:transition-[opacity,translate] motion-safe:duration-[var(--dur-base)] motion-safe:ease-[var(--ease-out)] motion-safe:starting:translate-y-1 motion-safe:starting:opacity-0"
              onClose={() => {
                // Restore focus BEFORE clearing the selection: closing unmounts
                // the panel (and the Close button holding focus), and removal
                // never fires blur — focus would strand on <body>. The origin
                // row's disclosure is the right home, but the virtualizer may
                // have unmounted that row, hence the fallback to the table
                // container (focusable via its tabIndex={-1}).
                const origin = document.querySelector<HTMLElement>(
                  `[data-entry-id="${selected.id}"]`,
                );
                const fallback = document.querySelector<HTMLElement>(
                  '[role="table"][aria-label="Audit log"]',
                );
                (origin ?? fallback)?.focus();
                setSelected(null);
              }}
            />
          ) : null}
        </>
      )}
    </>
  );
}
