"use client";

import { useEffect, useRef, useState, type RefObject } from "react";

import { createWireSimulation, type WireSimulation } from "@/lib/demo/wire-simulation";
import type { WireFlow } from "@/lib/demo/wire-source";
import type { DeliveryEvent } from "@/lib/domain/types";

export interface UseWireDemoOptions {
  endpointCount: number;
  flow?: WireFlow;
  seed?: number;
  /** Gates the loop: the board only animates while this element is on screen. */
  viewportRef: RefObject<Element | null>;
  /** Called every animation frame — paint here, don't set React state. */
  onFrame: (simulation: WireSimulation, now: number) => void;
  /** Called with the deliveries that landed this frame (endpoint flashes). */
  onArrive?: (events: DeliveryEvent[], simulation: WireSimulation) => void;
}

export interface WireDemoStatus {
  /** False until we know motion is welcome — the static frame stays up. */
  animating: boolean;
}

/**
 * Conducts the board: owns the frame loop and every reason to stop running it
 * (reduced motion, hidden tab, scrolled past). The component it serves only
 * paints. Nothing here touches React state per frame — a 60Hz `setState` would
 * re-render the whole hero.
 */
export function useWireDemo({
  endpointCount,
  flow,
  seed,
  viewportRef,
  onFrame,
  onArrive,
}: UseWireDemoOptions): WireDemoStatus {
  const [animating, setAnimating] = useState(false);

  // Latest-callback refs: the loop is started once and must not be torn down
  // just because a parent re-render produced new function identities.
  const onFrameRef = useRef(onFrame);
  const onArriveRef = useRef(onArrive);

  // Written in an effect rather than during render: the loop only ever reads
  // these after commit, and a ref mutation during render is exactly the pattern
  // that breaks under concurrent re-rendering.
  useEffect(() => {
    onFrameRef.current = onFrame;
    onArriveRef.current = onArrive;
  });

  useEffect(() => {
    const simulation = createWireSimulation({ endpointCount, flow, seed });

    const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    const viewportEl = viewportRef.current;

    let frame = 0;
    let lastTimestamp = 0;
    let onScreen = true;

    const paint = (now: number) => onFrameRef.current(simulation, now);

    const stop = () => {
      if (!frame) return;
      cancelAnimationFrame(frame);
      frame = 0;
    };

    const tick = (now: number) => {
      const dt = lastTimestamp === 0 ? 0 : (now - lastTimestamp) / 1000;
      lastTimestamp = now;

      const arrived = simulation.advance(dt);
      if (arrived.length > 0) onArriveRef.current?.(arrived, simulation);

      paint(now);
      frame = requestAnimationFrame(tick);
    };

    const start = () => {
      if (frame) return;
      // Reset the clock so a paused stretch isn't replayed as one huge step.
      lastTimestamp = 0;
      // Paint synchronously first: `animating` is about to reveal the canvas,
      // and waiting for the first rAF would expose an empty one — briefly in a
      // normal tab, indefinitely in a throttled one.
      paint(performance.now());
      frame = requestAnimationFrame(tick);
    };

    const shouldRun = () => !motionQuery.matches && !document.hidden && onScreen;

    const sync = () => {
      if (shouldRun()) {
        setAnimating(true);
        start();
        return;
      }

      stop();
      if (motionQuery.matches) {
        // Hand the board back to the server-rendered static frame.
        setAnimating(false);
      }
    };

    let observer: IntersectionObserver | null = null;
    if (viewportEl) {
      observer = new IntersectionObserver(
        (entries) => {
          const entry = entries[0];
          if (!entry) return;
          onScreen = entry.isIntersecting;
          sync();
        },
        { threshold: 0 },
      );
      observer.observe(viewportEl);
    }

    document.addEventListener("visibilitychange", sync);
    motionQuery.addEventListener("change", sync);
    sync();

    return () => {
      stop();
      observer?.disconnect();
      document.removeEventListener("visibilitychange", sync);
      motionQuery.removeEventListener("change", sync);
    };
  }, [endpointCount, flow, seed, viewportRef]);

  return { animating };
}
