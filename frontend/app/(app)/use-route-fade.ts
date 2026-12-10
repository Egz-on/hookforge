"use client";

import { useEffect, useLayoutEffect, useRef } from "react";

import { DURATION, EASE_OUT, prefersReducedMotion } from "@/components/ui/motion";

/**
 * C5: the page body fades in, opacity 0→1 over `--dur-fast`, when a pointer
 * navigation lands. Nothing moves.
 *
 * Why WAAPI on `#main` and not a `template.tsx`: a template remounts its whole
 * subtree on every navigation. At this level that would be `settings/layout.tsx`
 * and anything a page holds, and the console has already paid once for a tree
 * whose shape depended on timing (see `realtime-provider.tsx`). Animating the
 * element that already exists changes no React tree at all. `#main` is the skip
 * link's public target, the same contract `ShellRoot`'s focus effect uses.
 *
 * It's a layout effect so the first frame of the new page is already at
 * opacity 0. A plain effect runs after paint and would flash the page fully
 * drawn for one frame before it fades. The first commit is skipped: a fresh
 * load is not a navigation, and the no-JS HTML must be final.
 *
 * Keyboard navigation (Enter on a nav link, the ⌘K palette's "Go to …") does
 * not fade. Keyboard-initiated actions don't animate. So the last input
 * modality decides, read from capture-phase listeners that never re-render.
 * Search-param changes (`?panel=new`) aren't navigations here: only the
 * pathname counts.
 *
 * Reduced motion gets no fade at all, so the reduced path is the absence of an
 * animation, like everywhere else in the console.
 */
export function useRouteFade(pathname: string): void {
  const faded = useRef(pathname);
  const lastInput = useRef<"pointer" | "keyboard">("pointer");
  const running = useRef<Animation | null>(null);

  useEffect(() => {
    const onPointer = () => {
      lastInput.current = "pointer";
    };
    const onKey = () => {
      lastInput.current = "keyboard";
    };
    document.addEventListener("pointerdown", onPointer, true);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onPointer, true);
      document.removeEventListener("keydown", onKey, true);
    };
  }, []);

  useLayoutEffect(() => {
    if (faded.current === pathname) return;
    faded.current = pathname;

    if (lastInput.current !== "pointer" || prefersReducedMotion()) return;
    const main = document.getElementById("main");
    if (!main || typeof main.animate !== "function") return;

    // A second navigation inside the 150ms window starts over from 0 rather
    // than stacking a second animation on the first.
    running.current?.cancel();
    running.current = main.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration: DURATION.fast,
      easing: EASE_OUT,
    });
  }, [pathname]);
}
