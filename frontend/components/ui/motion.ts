/**
 * The motion curves as literals, for the Web Animations API — keyframe options
 * cannot read a CSS custom property. Keep in step with `--ease-*` in
 * `app/globals.css`; that file is the source, this is its mirror.
 */
export const EASE_OUT = "cubic-bezier(0.23, 1, 0.32, 1)";
export const EASE_IN_OUT = "cubic-bezier(0.77, 0, 0.175, 1)";

/** Mirrors the `--dur-*` scale in `app/globals.css`, in milliseconds. */
export const DURATION = {
  press: 140,
  fast: 150,
  base: 200,
  slow: 300,
  editorial: 600,
} as const;

/** Read once per animation, not cached: the preference can change mid-session. */
export function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}
