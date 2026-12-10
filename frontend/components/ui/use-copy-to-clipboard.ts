"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export type CopyStatus = "idle" | "copied" | "unavailable";

/** Over HTTP or with permission denied, the next best thing is a ready selection. */
function selectText(element: HTMLElement | null | undefined): void {
  if (!element) return;
  const selection = window.getSelection();
  if (!selection) return;
  const range = document.createRange();
  range.selectNodeContents(element);
  selection.removeAllRanges();
  selection.addRange(range);
}

export function useCopyToClipboard(resetMs = 1500) {
  const [status, setStatus] = useState<CopyStatus>("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const copy = useCallback(
    async (value: string, fallback?: HTMLElement | null) => {
      const settle = (next: CopyStatus) => {
        setStatus(next);
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => setStatus("idle"), resetMs);
      };

      // `navigator.clipboard` is undefined in insecure contexts, and writeText
      // rejects when the permission is denied — both land in the same fallback.
      try {
        if (!navigator.clipboard?.writeText) throw new Error("clipboard unavailable");
        await navigator.clipboard.writeText(value);
        settle("copied");
      } catch {
        selectText(fallback);
        settle("unavailable");
      }
    },
    [resetMs],
  );

  return { status, copy };
}
