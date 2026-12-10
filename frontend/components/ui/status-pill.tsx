import type { DeliveryState } from "@/lib/domain/types";
import { cn } from "@/lib/utils/cn";

/**
 * Status colours are deliberately not the accent: accent means "interactive",
 * status means "delivery state". A pill is always the latter.
 *
 * The fill is the signal token at 16%; the label is that token's `-text`
 * variant, which exists precisely because a colour tuned to read as a dot on the
 * page does not automatically read as text on a wash of itself. Three of the
 * four failed AA in light before the split — the pill is the only place in the
 * system where a status colour sits on its own tint.
 */
const FAILED_CLASS =
  "text-failed-text bg-[color-mix(in_srgb,var(--status-failed)_16%,transparent)]";

const STATE_CLASS: Record<DeliveryState, string> = {
  success: "text-success-text bg-[color-mix(in_srgb,var(--status-success)_16%,transparent)]",
  pending: "text-pending-text bg-[color-mix(in_srgb,var(--status-pending)_16%,transparent)]",
  retrying: "text-retrying-text bg-[color-mix(in_srgb,var(--status-retrying)_16%,transparent)]",
  failed: FAILED_CLASS,
  // The same red, deliberately. A fifth signal colour would be a fifth thing to
  // learn for a distinction the *word* already carries — and the two states are
  // both "this did not arrive", which is the thing a colour is scanned for.
  dead_letter: FAILED_CLASS,
};

/**
 * Why a default rather than a required child: amber "retrying" and red "failed"
 * are the same pill to a red-green-blind reader, so the word has to be there
 * every time. Making the label automatic means a caller can only ever *rename*
 * the state — there is no spelling of `StatusPill` that renders colour alone.
 *
 * It is also the entire difference between `failed` and `dead_letter`, which is
 * why the map is exported: a test that asserts the five states are five distinct
 * strings is asserting the one thing that keeps them tellable apart.
 */
export const STATE_LABEL: Record<DeliveryState, string> = {
  success: "Success",
  pending: "Pending",
  retrying: "Retrying",
  failed: "Failed",
  dead_letter: "Dead-letter",
};

export type StatusPillSize = "sm" | "md";

const SIZE: Record<StatusPillSize, string> = {
  sm: "gap-1 px-2 py-px text-[10px]",
  md: "gap-1.5 px-[9px] py-[3px] text-[11px]",
};

const DOT_SIZE: Record<StatusPillSize, string> = {
  sm: "size-[5px]",
  md: "size-1.5",
};

export interface StatusPillProps {
  state: DeliveryState;
  size?: StatusPillSize;
  className?: string;
  /**
   * Renames the state (`"BACKOFF"` for `retrying`); it cannot remove the label.
   * `string` rather than `ReactNode` for that second half: `{cond && "BACKOFF"}`
   * passes `false`, which `??` does not catch, and the pill would render as a
   * bare coloured dot — the one thing the docblock above says cannot happen.
   */
  children?: string;
}

export function StatusPill({ state, size = "md", className, children }: StatusPillProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full font-mono font-semibold",
        SIZE[size],
        STATE_CLASS[state],
        className,
      )}
    >
      {/* `bg-current` so the glyph can never drift from the label beside it —
          one token resolves both. It is hidden from assistive tech because it
          repeats what the text already says. */}
      <span aria-hidden="true" className={cn("shrink-0 rounded-full bg-current", DOT_SIZE[size])} />
      {/* `||`, not `??`: `children` is a string, so the only falsy survivors are
          `undefined` and `""` — and an empty rename must fall back to the state
          label rather than render the colour-only pill the docblock forbids. */}
      {children || STATE_LABEL[state]}
    </span>
  );
}
