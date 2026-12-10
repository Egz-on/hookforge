"use client";

import { useEffect, useState } from "react";

/**
 * Scroll-spy for the docs TOC.
 *
 * The "reading line" is the top ~22% of the viewport (the IntersectionObserver
 * rootMargin cuts the bottom 78% away). A heading becomes active when it
 * crosses into that band; when it leaves the band *downwards* — the reader
 * scrolled back up — the heading above it takes over. Between two headings the
 * previous one stays active, which is what "you are in this section" means.
 */
const READING_BAND = "0px 0px -78% 0px";

/** Exported for the unit test: the pure state transition, no DOM. */
export function nextActiveHeading(
  ids: readonly string[],
  current: string | null,
  entry: { id: string; isIntersecting: boolean; top: number },
): string | null {
  if (entry.isIntersecting) return entry.id;

  // Exited the band downwards (its top is now below the band): the reader
  // scrolled up past it, so the previous heading owns the viewport again —
  // and above the *first* heading, nothing does.
  const index = ids.indexOf(entry.id);
  if (entry.top > 0 && entry.id === current && index >= 0) {
    return ids[index - 1] ?? null;
  }
  return current;
}

export function useActiveHeading(ids: readonly string[]): string | null {
  const [active, setActive] = useState<string | null>(null);
  // Re-subscribe only when the actual id list changes, not on every render
  // that rebuilds the array.
  const key = ids.join("\n");

  useEffect(() => {
    const targets = ids
      .map((id) => document.getElementById(id))
      .filter((element): element is HTMLElement => element !== null);
    if (targets.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          setActive((current) =>
            nextActiveHeading(ids, current, {
              id: entry.target.id,
              isIntersecting: entry.isIntersecting,
              top: entry.boundingClientRect.top,
            }),
          );
        }
      },
      { rootMargin: READING_BAND },
    );

    targets.forEach((target) => observer.observe(target));
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` stands in for `ids`
  }, [key]);

  return active;
}
