"use client";

import { useEffect, useRef } from "react";

import { prefersReducedMotion } from "@/components/ui/motion";

/** How far a magnetic CTA may lean toward the cursor, in px. */
const MAGNET_MAX = 6;
/** How close the cursor must come (beyond the button's own edge) to pull it. */
const MAGNET_REACH = 72;

/**
 * The hero's pointer layer: a soft oxblood spotlight that follows the cursor
 * across the hero, and CTAs (`[data-magnetic]`) that lean a few pixels toward
 * it. Pure decoration on a page seen once, so it is gated hard — a fine,
 * hovering pointer and no reduced-motion preference — and anything else gets
 * an inert, invisible layer.
 *
 * Moves only `transform`, batched to one write per frame, and never ties a
 * value straight to the cursor: both the spotlight and the CTAs sit behind CSS
 * transitions (globals.css) that each move retargets, which reads as weight
 * rather than as a sticker glued to the pointer — and a returning cursor
 * retargets the settle-back mid-flight instead of restarting it.
 */
export function HeroPointer() {
  const spotRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const spot = spotRef.current;
    const hero = spot?.parentElement;
    if (!spot || !hero) return;
    if (!window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;
    if (prefersReducedMotion()) return;

    const magnets = Array.from(hero.querySelectorAll<HTMLElement>("[data-magnetic]"));
    let frame = 0;
    let last: PointerEvent | null = null;

    const paint = () => {
      frame = 0;
      if (!last) return;
      const { clientX, clientY } = last;

      // Every read before any write, so the frame costs one layout at most.
      const box = hero.getBoundingClientRect();
      const pulls = magnets.map((magnet) => {
        // The rect includes the lean already applied (and any of it still in
        // transition); measuring from that would chase its own offset. Take
        // the live translation back out to get the button's resting centre.
        const rect = magnet.getBoundingClientRect();
        const lean = new DOMMatrixReadOnly(getComputedStyle(magnet).transform);
        const dx = clientX - (rect.left - lean.m41 + rect.width / 2);
        const dy = clientY - (rect.top - lean.m42 + rect.height / 2);
        const near =
          Math.abs(dx) < rect.width / 2 + MAGNET_REACH &&
          Math.abs(dy) < rect.height / 2 + MAGNET_REACH;
        return near ? `translate(${clamp(dx * 0.12)}px, ${clamp(dy * 0.2)}px)` : "";
      });

      spot.style.transform = `translate(${clientX - box.left}px, ${clientY - box.top}px)`;
      magnets.forEach((magnet, index) => {
        magnet.style.transform = pulls[index] ?? "";
      });

      // First sighting: the spot was just placed while invisible and without
      // a transform transition; only now does it fade in and start trailing.
      if (!("active" in spot.dataset)) {
        frame = requestAnimationFrame(() => {
          frame = 0;
          if (last) spot.dataset.active = "";
        });
      }
    };

    const onMove = (event: PointerEvent) => {
      last = event;
      if (!frame) frame = requestAnimationFrame(paint);
    };

    const onLeave = () => {
      last = null;
      delete spot.dataset.active;
      for (const magnet of magnets) magnet.style.transform = "";
    };

    hero.addEventListener("pointermove", onMove);
    hero.addEventListener("pointerleave", onLeave);
    return () => {
      cancelAnimationFrame(frame);
      hero.removeEventListener("pointermove", onMove);
      hero.removeEventListener("pointerleave", onLeave);
      onLeave();
    };
  }, []);

  return <div ref={spotRef} aria-hidden="true" className="hf-spotlight" />;
}

function clamp(value: number): number {
  return Math.max(-MAGNET_MAX, Math.min(MAGNET_MAX, Math.round(value * 10) / 10));
}
