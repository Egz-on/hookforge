import type { CSSProperties } from "react";

/**
 * Both entrances are pure CSS (see `globals.css`), so no section below the hero
 * needs to become a client island just to fade in.
 */

/** Above the fold: staged on load. */
export function enter(delayMs: number): CSSProperties {
  return { "--enter-delay": `${delayMs}ms` } as CSSProperties;
}

/** Below the fold: scroll-driven. Shifting the range is how siblings stagger. */
export function reveal(shiftPercent: number): CSSProperties {
  return { "--reveal-shift": `${shiftPercent}%` } as CSSProperties;
}
