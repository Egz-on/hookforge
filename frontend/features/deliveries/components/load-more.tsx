"use client";

import { useEffect, useRef } from "react";

import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";

/**
 * The next page — as a button, with an observer *behind* it rather than instead
 * of it.
 *
 * Infinite scroll alone is an accessibility trap: there is nothing to focus,
 * nothing to activate, and no way for a keyboard or screen-reader user to say
 * "more". A button alone makes everyone click. So the button is the control, and
 * an `IntersectionObserver` presses it when it scrolls into view for anyone who
 * is scrolling — the same affordance, reachable two ways.
 *
 * When there is nothing left, this renders the fact rather than nothing:
 * `GET /deliveries` has no total, so "that is all of them" is otherwise
 * indistinguishable from a list that failed to load its next page.
 */

export interface LoadMoreProps {
  hasNextPage: boolean;
  isFetching: boolean;
  onLoadMore(): void;
  /** Suppresses the end-of-list note when the list is empty for another reason. */
  hasRows?: boolean;
}

export function LoadMore({ hasNextPage, isFetching, onLoadMore, hasRows = true }: LoadMoreProps) {
  const sentinel = useRef<HTMLDivElement>(null);
  // The callback is read through a ref so the observer is created once per
  // `hasNextPage` change rather than on every render of the parent — an
  // observer re-created mid-scroll can fire again for the same intersection.
  const latest = useRef(onLoadMore);
  useEffect(() => {
    latest.current = onLoadMore;
  });

  useEffect(() => {
    const element = sentinel.current;
    if (element === null || !hasNextPage) return;
    // jsdom has no IntersectionObserver, and neither do a few older browsers.
    // The button below is the whole feature in that case, which is why it is a
    // button and not a bare sentinel.
    if (typeof IntersectionObserver === "undefined") return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) latest.current();
      },
      // Fires a screen's height early, so the next page is usually already
      // there by the time the reader reaches the bottom.
      { rootMargin: "300px" },
    );

    observer.observe(element);
    return () => observer.disconnect();
  }, [hasNextPage]);

  if (!hasNextPage) {
    return hasRows ? (
      <p className="text-faint py-4 text-center text-[12px]">
        That is every delivery in this view.
      </p>
    ) : null;
  }

  return (
    <div ref={sentinel} className="flex justify-center py-4">
      <Button variant="ghost" size="sm" onClick={onLoadMore} disabled={isFetching}>
        {isFetching ? (
          <>
            <Spinner size="sm" label={null} />
            Loading
          </>
        ) : (
          "Load more"
        )}
      </Button>
    </div>
  );
}
