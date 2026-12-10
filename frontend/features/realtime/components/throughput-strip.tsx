"use client";

import { useEffect, useRef } from "react";

import { prefersReducedMotion } from "@/components/ui/motion";

import type { OutcomeBucket } from "../hooks/use-outcome-rate";

/**
 * Outcomes per second as stacked bars — landed on top of failed — newest on
 * the right.
 *
 * When a new second closes, every bar shifts one slot left in the data, and the
 * strip plays that shift over the following second: it starts one slot to the
 * right and slides home, linear, because this is a clock. One WAAPI animation
 * on the group per second; nothing per frame in JS. Under reduced motion the
 * bars simply step.
 *
 * It is labelled as the sample it is — see `useOutcomeRate`.
 */

const WIDTH = 400;
const HEIGHT = 120;

export interface ThroughputStripProps {
  series: readonly OutcomeBucket[];
}

export function ThroughputStrip({ series }: ThroughputStripProps) {
  const groupRef = useRef<SVGGElement>(null);
  const step = WIDTH / series.length;
  const max = Math.max(4, ...series.map((b) => b.ok + b.failed));
  const delivered = series.reduce((sum, b) => sum + b.ok, 0);
  const failed = series.reduce((sum, b) => sum + b.failed, 0);
  const empty = delivered + failed === 0;

  useEffect(() => {
    const group = groupRef.current;
    if (!group || typeof group.animate !== "function" || prefersReducedMotion()) return;
    group.animate([{ transform: `translateX(${step}px)` }, { transform: "translateX(0)" }], {
      duration: 1000,
      easing: "linear",
    });
  }, [series, step]);

  return (
    <figure className="relative m-0">
      <figcaption className="text-faint mb-2 flex flex-wrap justify-between gap-x-3 font-mono text-[11px]">
        <span>outcomes / second</span>
        <span>last {series.length}s, live tail</span>
      </figcaption>

      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        preserveAspectRatio="none"
        className="block h-[120px] w-full overflow-hidden"
        role="img"
        aria-label={`Outcomes per second over the last ${series.length} seconds: ${delivered} delivered, ${failed} failed`}
      >
        <line
          x1={0}
          x2={WIDTH}
          y1={HEIGHT - 0.5}
          y2={HEIGHT - 0.5}
          stroke="var(--hairline)"
          strokeWidth={1}
        />
        <g ref={groupRef}>
          {series.map((bucket, index) => {
            const okHeight = (bucket.ok / max) * (HEIGHT - 4);
            const failedHeight = (bucket.failed / max) * (HEIGHT - 4);
            const x = index * step + 1;
            return (
              // Index keys on purpose: a bar is a *slot*, and the data moving
              // through the slots is what the slide animates.
              <g key={index}>
                <rect
                  x={x}
                  y={HEIGHT - okHeight - failedHeight}
                  width={Math.max(1, step - 2)}
                  height={okHeight}
                  rx={1.5}
                  fill="var(--accent)"
                  opacity={0.75}
                />
                <rect
                  x={x}
                  y={HEIGHT - failedHeight}
                  width={Math.max(1, step - 2)}
                  height={failedHeight}
                  rx={1.5}
                  fill="var(--status-failed)"
                />
              </g>
            );
          })}
        </g>
      </svg>

      {empty ? (
        <p className="text-faint absolute inset-x-0 bottom-10 text-center text-[12px]">
          Waiting for outcomes from the stream
        </p>
      ) : null}
    </figure>
  );
}
