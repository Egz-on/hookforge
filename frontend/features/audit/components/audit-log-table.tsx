"use client";

import { useVirtualizer } from "@tanstack/react-virtual";
import { useEffect, useRef } from "react";

import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import type { AuditEntry } from "@/lib/domain/types";
import { cn } from "@/lib/utils/cn";
import { formatDateTime, shortId } from "@/lib/utils/format";

/**
 * The ledger itself — the one table in the console that is virtualised.
 *
 * The others render every row because their pages are human-sized; an audit
 * log's whole point is that nothing is ever deleted, and "load more" over an
 * append-only history means a session can legitimately hold thousands of rows.
 * `useVirtualizer` mounts only the window that fits the 560px scroll container,
 * so the DOM cost is the viewport's, not the history's — which is also why this
 * is a div construction with **explicit ARIA grid semantics** rather than a
 * `<table>`: absolutely-positioned `<tr>`s fall out of table layout, but a
 * `role="table"` tree with `aria-rowcount`/`aria-rowindex` tells assistive tech
 * both the true size of the ledger and where the mounted window sits in it.
 *
 * Selection opens a detail panel that the *screen* renders beside the table,
 * not an inline expansion under the row. That is a deliberate trade for the
 * virtualizer's benefit: inline expansion makes row heights dynamic, and
 * dynamic heights mean measuring every mounted row on every scroll frame. A
 * fixed `ROW_HEIGHT` keeps the window math constant-time, and the expanded
 * content — a metadata JSON block of any size — never has to fit inside a row.
 * The row's disclosure button still carries `aria-expanded`, so the
 * relationship survives the geometry.
 */

export interface AuditLogTableProps {
  entries: readonly AuditEntry[];
  /** The entry whose detail panel the screen is showing, if any. */
  selectedId: string | null;
  /** `null` collapses — selecting the selected row again is a toggle. */
  onSelect(entry: AuditEntry | null): void;
  onLoadMore(): void;
  hasMore: boolean;
  isLoadingMore: boolean;
}

/**
 * Fixed on purpose — see the header essay. 44px is also the tap-target floor,
 * so the per-row disclosure button can fill its cell without a pseudo-element.
 */
const ROW_HEIGHT = 44;

/** One template, shared by the header row and every data row, so columns cannot drift. */
const GRID =
  "grid min-w-[680px] grid-cols-[200px_110px_minmax(180px,1fr)_170px] items-center gap-x-4 px-4";

export function AuditLogTable({
  entries,
  selectedId,
  onSelect,
  onLoadMore,
  hasMore,
  isLoadingMore,
}: AuditLogTableProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);

  /**
   * Whether the Load more button currently holds focus. Removing a focused
   * element never fires `blur` — focus silently falls to `<body>` — so the
   * button's own focus/blur handlers keep this ledger current, and the effect
   * below can still read it after the button has already unmounted.
   */
  const loadMoreFocused = useRef(false);
  const prevHasMore = useRef(hasMore);

  /**
   * When the last page arrives, `hasMore` flips false and the Load more button
   * unmounts — while focused, if the user just pressed it. Left alone, focus
   * lands on `<body>` and a keyboard user restarts from the top of the page;
   * the scroll container (`tabIndex={-1}` below) is the nearest meaningful
   * place to hand it to.
   */
  useEffect(() => {
    if (prevHasMore.current && !hasMore && loadMoreFocused.current) {
      loadMoreFocused.current = false;
      scrollRef.current?.focus();
    }
    prevHasMore.current = hasMore;
  }, [hasMore]);

  const virtualizer = useVirtualizer({
    count: entries.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 10,
  });

  return (
    <>
      <div
        ref={scrollRef}
        role="table"
        aria-label="Audit log"
        // Programmatically focusable, never in the Tab order: the exhausted
        // pager above and the detail panel's close both need somewhere real to
        // put focus when the element that held it has unmounted.
        tabIndex={-1}
        // The ledger's true size once it is known — the header row included,
        // as the ARIA spec counts. While a next page exists the total is
        // genuinely unknown (an offset contract carries none), and reporting
        // the loaded count as the whole ledger would have a screen reader say
        // "row 50 of 50" about a history that keeps going; -1 is ARIA's
        // unknown-total sentinel for exactly that.
        aria-rowcount={hasMore ? -1 : entries.length + 1}
        className="border-hairline bg-panel relative max-h-[560px] w-full overflow-auto rounded-xl border"
      >
        <div
          role="row"
          aria-rowindex={1}
          className={cn(
            GRID,
            // Opaque and sticky: the rows scroll underneath, and a translucent
            // header would show them doing it.
            "bg-panel border-hairline sticky top-0 z-10 h-10 border-b",
          )}
        >
          {["Time", "Actor", "Action", "Target"].map((column) => (
            <div
              key={column}
              role="columnheader"
              className="text-muted text-[12px] font-semibold tracking-wide"
            >
              {column}
            </div>
          ))}
        </div>

        {/* The spacer: as tall as every row would be, so the scrollbar tells
            the truth about the whole ledger while only the window is mounted. */}
        <div
          role="rowgroup"
          className="relative min-w-[680px]"
          style={{ height: virtualizer.getTotalSize() }}
        >
          {virtualizer.getVirtualItems().map((item) => {
            const entry = entries[item.index];
            if (entry === undefined) return null;
            const selected = entry.id === selectedId;

            return (
              <div
                key={entry.id}
                role="row"
                // +2: the header is row 1, and ARIA row indexes are 1-based.
                aria-rowindex={item.index + 2}
                className={cn(
                  GRID,
                  "border-hairline absolute top-0 left-0 w-full border-b text-[13px]",
                  selected && "bg-raised",
                )}
                style={{ height: item.size, transform: `translateY(${item.start}px)` }}
              >
                <div role="cell" className="text-text tabular-nums">
                  {/* The disclosure lives on the timestamp — every row has one,
                      and the button's name is the one cell value guaranteed
                      unique enough to tell rows apart when read in a list. */}
                  <button
                    type="button"
                    aria-expanded={selected}
                    // The address the screen's close handler uses to hand
                    // focus back to the row that opened the detail panel.
                    data-entry-id={entry.id}
                    onClick={() => onSelect(selected ? null : entry)}
                    className="hover:text-accent-text -mx-1 cursor-pointer rounded-[6px] px-1 py-1 text-left underline-offset-2 hover:underline"
                  >
                    {formatDateTime(entry.createdAt)}
                  </button>
                </div>
                <div role="cell" className="text-muted font-mono text-[12px]">
                  {shortId(entry.actorUserId)}
                </div>
                <div role="cell" className="text-text truncate font-mono text-[12px]">
                  {entry.action}
                </div>
                <div role="cell" className="text-muted truncate font-mono text-[12px]">
                  {/* An em dash, not an empty cell: a target nobody recorded is
                      a fact, and a blank reads as a rendering bug. */}
                  {entry.resourceId === null
                    ? "—"
                    : `${entry.resourceType} · ${shortId(entry.resourceId)}`}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Under the container, the deliveries precedent: the button is the
          control, and when nothing is left the fact is rendered rather than
          nothing — an offset contract has no total, so "that is all" is
          otherwise indistinguishable from a page that failed to load. */}
      {hasMore ? (
        <div className="flex justify-center py-2">
          {/* `aria-disabled`, never `disabled`: disabling the focused element
              blurs it to <body> in every real browser (jsdom doesn't emulate
              it), stranding a keyboard user mid-pagination. The click guard
              does the double-fire prevention `disabled` did — and the Button's
              `loading` prop is off the table too, because it hard-disables;
              the spinner-plus-label children carry the busy visual instead. */}
          <Button
            variant="ghost"
            size="sm"
            aria-disabled={isLoadingMore}
            aria-busy={isLoadingMore}
            onClick={() => {
              if (!isLoadingMore) onLoadMore();
            }}
            onFocus={() => {
              loadMoreFocused.current = true;
            }}
            onBlur={() => {
              loadMoreFocused.current = false;
            }}
          >
            {isLoadingMore ? (
              <>
                <Spinner size="sm" label={null} />
                Loading
              </>
            ) : (
              "Load more"
            )}
          </Button>
        </div>
      ) : entries.length > 0 ? (
        <p className="text-faint py-2 text-center text-[12px]">That is every entry in this view.</p>
      ) : null}
    </>
  );
}
