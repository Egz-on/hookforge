"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { ErrorState } from "@/components/feedback/error-state";
import { SkeletonPanel } from "@/components/feedback/skeleton-block";
import { AlertDialog, AlertDialogContent } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { NewOutcomesButton } from "@/features/realtime/components/new-outcomes-button";
import { useNewOutcomes } from "@/features/realtime/hooks/use-new-outcomes";
import { writeDeliveryFilters } from "@/lib/domain/delivery-filters";
import { useCan } from "@/features/auth/hooks/use-permissions";
import { BulkReplayBar } from "@/features/deliveries/components/bulk-replay-bar";
import { DeliveryFiltersBar } from "@/features/deliveries/components/delivery-filters-bar";
import { DeliveryList } from "@/features/deliveries/components/delivery-list";
import { LoadMore } from "@/features/deliveries/components/load-more";
import { ReplayButton } from "@/features/deliveries/components/replay-button";
import { ReplayConfirmDialog } from "@/features/deliveries/components/replay-confirm-dialog";
import { useBulkReplay } from "@/features/deliveries/hooks/use-bulk-replay";
import { useDeliveries } from "@/features/deliveries/hooks/use-deliveries";
import { useDeliveryFilters } from "@/features/deliveries/hooks/use-delivery-filters";
import { useReplayDelivery } from "@/features/deliveries/hooks/use-replay-delivery";
import { useEndpoints, useEndpointsMap } from "@/features/endpoints/hooks/use-endpoints";
import type { Delivery } from "@/lib/domain/types";

/**
 * The deliveries board.
 *
 * It composes two slices — the deliveries list and the endpoints that label its
 * rows — which is why it lives in `app/` rather than inside either of them: the
 * routing layer is the only one the dependency rule lets reach across.
 *
 * Phase 4 adds replay, and this screen is where its three pieces meet: the
 * presentational list (checkboxes and row buttons), the confirm dialogs, and
 * the hooks that talk to the wire. Selection is plain `useState` rather than
 * the URL on purpose — a half-built selection is a work-in-progress gesture,
 * not a view someone should be able to bookmark or accidentally share.
 *
 * There is no polling, and the stream is *offered*, not applied: the live feed
 * counts the outcomes that could change this view (`useNewOutcomes`) and a pill
 * says how many, but the rows only move when somebody asks — the pill or
 * Refresh refetches, and the new rows drop in then. A board that reshuffled
 * itself under a cursor reaching for a checkbox is how a bulk replay picks the
 * wrong delivery. A timer that re-fetched every few seconds would be a worse
 * version of the same thing.
 */

const NO_SELECTION: ReadonlySet<string> = new Set();

export function DeliveriesScreen() {
  const canReplay = useCan("deliveries.replay");
  const { filters, setFilters, clear } = useDeliveryFilters();

  const {
    deliveries,
    isLoading,
    isFetchingNextPage,
    hasNextPage,
    fetchNextPage,
    error,
    refetch,
    isRefetching,
    dataUpdatedAt,
  } = useDeliveries(filters);

  // The endpoints are read twice from one query: the map labels the rows, the
  // list fills the filter's dropdown. `useEndpointsMap` is built on
  // `useEndpoints`, so this is one request, not two.
  const endpointsById = useEndpointsMap();
  const { endpoints } = useEndpoints();

  const { replay, pendingId, isPending } = useReplayDelivery();
  const bulk = useBulkReplay();

  const { count: newOutcomeCount, reset: resetNewOutcomes } = useNewOutcomes(
    filters,
    dataUpdatedAt,
  );
  /** Refresh and the pill are the same act: reload the view, start counting again. */
  const reload = () => {
    resetNewOutcomes();
    refetch();
  };

  const [selected, setSelected] = useState<ReadonlySet<string>>(NO_SELECTION);
  /** The delivery whose single replay is awaiting confirmation; `null` closes the dialog. */
  const [confirming, setConfirming] = useState<Delivery | null>(null);
  const [bulkConfirming, setBulkConfirming] = useState(false);

  const toggleSelect = useCallback((id: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  /**
   * A filter change drops the selection: the rows it named may no longer be on
   * screen, and "Replay 3" acting on deliveries the user can no longer see is
   * how a bulk action becomes a surprise. Ref-compared rather than keyed on the
   * effect alone so the initial mount — where nothing changed — does not spend
   * a render clearing an empty set.
   */
  const filtersRef = useRef(filters);
  useEffect(() => {
    if (filtersRef.current === filters) return;
    filtersRef.current = filters;
    setSelected(NO_SELECTION);
  }, [filters]);

  /**
   * A finished run also drops the selection, for a subtler reason: the rows
   * that replayed are still `dead_letter` — the clones are *new* pending rows —
   * so the selection still points at valid checkboxes, and leaving it armed
   * invites an accidental second batch of duplicates. The bar itself survives
   * (its `progress` does) so the summary stays readable until dismissed.
   */
  const wasRunning = useRef(false);
  useEffect(() => {
    if (wasRunning.current && !bulk.isRunning) setSelected(NO_SELECTION);
    wasRunning.current = bulk.isRunning;
  }, [bulk.isRunning]);

  const clearSelection = useCallback(() => {
    setSelected(NO_SELECTION);
    bulk.reset();
  }, [bulk]);

  return (
    <div className="mx-auto flex w-full max-w-[1240px] flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-text text-[24px] leading-tight font-semibold tracking-[-0.01em]">
            Deliveries
          </h1>
          <p className="text-muted mt-2 max-w-[62ch] text-[14px] leading-relaxed">
            One row per endpoint per event. Open one to see every attempt the engine made, with the
            status and latency it got back.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <NewOutcomesButton count={newOutcomeCount} onShow={reload} />
          <button
            type="button"
            onClick={reload}
            disabled={isRefetching}
            className="hf-press bg-raised text-text inline-flex h-8 items-center gap-2 rounded-full px-3.5 text-[12.5px] font-medium disabled:opacity-60"
          >
            {isRefetching ? (
              <>
                <Spinner size="sm" label={null} />
                Refreshing
              </>
            ) : (
              "Refresh"
            )}
          </button>
        </div>
      </header>

      <DeliveryFiltersBar
        value={filters}
        onChange={setFilters}
        onClear={clear}
        endpoints={endpoints}
      />

      {error ? (
        <ErrorState
          title="The deliveries didn't load"
          description="Retrying re-runs just this request — the filters above and your session stay as they are."
          onRetry={refetch}
        />
      ) : isLoading ? (
        <SkeletonPanel rows={8} header={false} />
      ) : (
        <>
          {/* Kept mounted through the run and its summary: `progress` outlives
              the (auto-cleared) selection so "Replayed 3 of 4" is not yanked
              away the moment it becomes true. */}
          {canReplay && (selected.size > 0 || bulk.progress !== null) ? (
            <BulkReplayBar
              count={selected.size}
              onReplayAll={() => setBulkConfirming(true)}
              onClear={clearSelection}
              progress={bulk.progress}
              outcomes={bulk.outcomes}
            />
          ) : null}

          <DeliveryList
            // A new view appears at once: re-keying on the filters resets the
            // list's motion memory, so changing a filter is a cut, not a
            // hundred rows animating out of the old view into the new one.
            key={writeDeliveryFilters(filters)}
            deliveries={deliveries}
            endpoints={endpointsById}
            selectable={canReplay}
            selectedIds={selected}
            onToggleSelect={toggleSelect}
            rowAction={(delivery) =>
              canReplay && delivery.state === "dead_letter" ? (
                <ReplayButton
                  size="sm"
                  variant="ghost"
                  pending={pendingId === delivery.id}
                  onReplay={() => setConfirming(delivery)}
                />
              ) : null
            }
          />
          <LoadMore
            hasNextPage={hasNextPage}
            isFetching={isFetchingNextPage}
            onLoadMore={fetchNextPage}
            hasRows={deliveries.length > 0}
          />
        </>
      )}

      {/* Confirm-then-close: the toast reports the outcome and `pendingId`
          keeps the clicked row's button spinning, so holding the dialog open
          for the round-trip would add a wait without adding information. */}
      <ReplayConfirmDialog
        delivery={canReplay ? confirming : null}
        endpoint={confirming ? (endpointsById.get(confirming.endpointId) ?? null) : null}
        pending={isPending}
        onCancel={() => setConfirming(null)}
        onConfirm={() => {
          if (confirming !== null) replay(confirming.id);
          setConfirming(null);
        }}
      />

      <AlertDialog
        open={canReplay && bulkConfirming}
        onOpenChange={(open) => {
          if (!open) setBulkConfirming(false);
        }}
      >
        {canReplay && bulkConfirming ? (
          <AlertDialogContent
            title={`Replay ${selected.size} ${selected.size === 1 ? "delivery" : "deliveries"}?`}
            description="Each replay clones its message and enqueues a brand-new delivery to the same endpoint. The originals keep their history. Replaying twice delivers twice."
            size="sm"
            action={
              <Button
                onClick={() => {
                  bulk.run([...selected]);
                  setBulkConfirming(false);
                }}
              >
                Replay all
              </Button>
            }
          />
        ) : null}
      </AlertDialog>
    </div>
  );
}
