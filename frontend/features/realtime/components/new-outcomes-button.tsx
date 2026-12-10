"use client";

import { RollingNumber } from "@/components/ui/rolling-number";
import { formatCount } from "@/lib/utils/format";

/**
 * "12 new outcomes" — the live stream, offered rather than applied.
 *
 * Nothing renders until there is something to show: no zero-state pill asking
 * to be clicked. It arrives by settling in from a slightly smaller scale
 * (`starting:` styles, so no JS), and its number rolls as more arrive.
 * Clicking it is the caller's refetch; see `useNewOutcomes` for why the board
 * waits to be asked.
 */

export interface NewOutcomesButtonProps {
  /** `null` or `0` renders nothing. */
  count: number | null;
  onShow(): void;
}

export function NewOutcomesButton({ count, onShow }: NewOutcomesButtonProps) {
  if (count === null || count === 0) return null;

  const noun = count === 1 ? "outcome" : "outcomes";

  return (
    <button
      type="button"
      onClick={onShow}
      // Starts with the visible words, so speech input ("click 12 new
      // outcomes") still finds it.
      aria-label={`${formatCount(count)} new ${noun}, show them`}
      // `hf-press` owns the transition (scale and opacity included), so the
      // `starting:` frame eases in — and under reduced motion simply isn't.
      className="hf-press text-accent-text inline-flex h-8 items-center gap-2 rounded-full bg-[color-mix(in_srgb,var(--accent)_14%,transparent)] px-3.5 text-[12.5px] font-medium motion-safe:starting:scale-95 motion-safe:starting:opacity-0"
    >
      <span aria-hidden="true" className="bg-accent size-1.5 rounded-full" />
      {/* `flex` so the digit cells centre with the words beside them rather
          than hanging off the line box's top. */}
      <RollingNumber value={formatCount(count)} className="flex font-mono" />
      <span>new {noun}</span>
    </button>
  );
}
