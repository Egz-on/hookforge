"use client";

import { useLayoutEffect, useRef, type RefObject } from "react";

import { prefersReducedMotion } from "./motion";

/**
 * First / Last / Invert / Play over every `[data-flip-id]` under a root.
 *
 * When a list changes — a row arrives on top, one leaves, two swap — React has
 * already moved the DOM by the time a layout effect runs. This reads where each
 * element is *now*, compares it with where it was the last time the list
 * changed, and plays each one from its old place to its new one, so siblings
 * glide out of a newcomer's way instead of jumping. Elements that are new get
 * the `enter` keyframes.
 *
 * - **Triggered by `layoutKey` alone** (the ids in order, plus anything that
 *   changes a row's height). A re-render that only ticks a relative time must
 *   not measure, and must not cancel what is already playing.
 * - **Transform and opacity only, through WAAPI**, so the browser can run it
 *   off the main thread while the stream keeps re-rendering.
 * - **Scroll-aware.** Positions are stored in document space; on the next
 *   change they are converted back to the screen using the scroll offsets as
 *   of the last *scroll event* — which, inside a layout effect, still predate
 *   React's mutation and any scroll anchoring the browser applied for rows
 *   inserted above the fold. Both the window and the root itself (when the
 *   root is the scrolling element) are tracked.
 * - **State changes, too.** An element may carry `data-flip-state`; when it
 *   differs from last time, `onStateChange` is called with the element. Put the
 *   state in `layoutKey` as well, or the change never triggers a measurement.
 * - **Nothing on the first measurement.** Rows already on screen when the list
 *   mounts are history, not arrivals.
 * - **Reduced motion** records positions and animates nothing.
 */

export interface FlipOptions {
  duration: number;
  easing: string;
  /** Keyframes for an element that wasn't there last time. */
  enter?: Keyframe[];
  enterDuration?: number;
  enterEasing?: string;
  /**
   * Called for an element whose `data-flip-state` differs from last time — a
   * row that was "pending" and is now "success". The caller decides what that
   * looks like (a colour wash, say). Unlike movement it still runs under
   * reduced motion: a colour change that settles is comprehension, not motion,
   * so the callback should keep to colour and opacity.
   */
  onStateChange?(element: HTMLElement): void;
}

interface Point {
  x: number;
  y: number;
  state: string | undefined;
}

/** Tags the animations this hook owns, so it never cancels anyone else's. */
const FLIP_ID = "flip";

function scrollOf(root: HTMLElement): { x: number; y: number } {
  return { x: window.scrollX + root.scrollLeft, y: window.scrollY + root.scrollTop };
}

export function useFlip(
  rootRef: RefObject<HTMLElement | null>,
  layoutKey: string,
  { duration, easing, enter, enterDuration, enterEasing, onStateChange }: FlipOptions,
): void {
  const previous = useRef<Map<string, Point> | null>(null);
  const lastScroll = useRef<{ x: number; y: number }>({ x: 0, y: 0 });

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (root === null) return;

    const record = () => {
      lastScroll.current = scrollOf(root);
    };
    record();
    window.addEventListener("scroll", record, { passive: true });
    root.addEventListener("scroll", record, { passive: true });
    return () => {
      window.removeEventListener("scroll", record);
      root.removeEventListener("scroll", record);
    };
  }, [rootRef]);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (root === null) return;

    // Environments without WAAPI (jsdom under test, very old engines) get the
    // list without the motion — the same thing reduced motion gets.
    const canAnimate = typeof root.animate === "function";
    const reduce = !canAnimate || prefersReducedMotion();
    const elements = root.querySelectorAll<HTMLElement>("[data-flip-id]");

    // Cancel in-flight FLIPs first, so every measurement is the layout box and
    // not a box caught halfway through its last move.
    elements.forEach((el) => {
      if (typeof el.getAnimations !== "function") return;
      el.getAnimations().forEach((animation) => {
        if (animation.id === FLIP_ID) animation.cancel();
      });
    });

    const scrollBefore = lastScroll.current;
    const scrollNow = scrollOf(root);
    const next = new Map<string, Point>();

    elements.forEach((el) => {
      const id = el.dataset.flipId;
      if (id === undefined) return;
      const rect = el.getBoundingClientRect();
      const state = el.dataset.flipState;
      next.set(id, { x: rect.left + scrollNow.x, y: rect.top + scrollNow.y, state });

      if (previous.current === null) return;
      const before = previous.current.get(id);

      if (canAnimate && before !== undefined && before.state !== state) onStateChange?.(el);

      if (reduce) return;

      if (before === undefined) {
        if (enter) {
          const animation = el.animate(enter, {
            duration: enterDuration ?? duration,
            easing: enterEasing ?? easing,
            fill: "backwards",
          });
          animation.id = FLIP_ID;
        }
        return;
      }

      // On screen just before the change, minus on screen now.
      const dx = before.x - scrollBefore.x - rect.left;
      const dy = before.y - scrollBefore.y - rect.top;
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return;

      const animation = el.animate(
        [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "translate(0, 0)" }],
        { duration, easing },
      );
      animation.id = FLIP_ID;
    });

    previous.current = next;
    // `layoutKey` is the whole trigger; the options are per-call-site constants.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layoutKey]);
}
