"use client";

import { cn } from "@/lib/utils/cn";

import { useTheme } from "../hooks/use-theme";

/**
 * The one stateful feature of Phase 1. It renders; `useTheme` decides — the
 * component never reads storage or `matchMedia` itself.
 */
export function ThemeToggle({ className }: { className?: string }) {
  const { resolvedTheme, toggleTheme } = useTheme();
  const next = resolvedTheme === "dark" ? "light" : "dark";
  const glyph = resolvedTheme === "dark" ? "LGT" : "DRK";

  return (
    <button
      type="button"
      onClick={() => toggleTheme()}
      // The visible label leads the accessible name (WCAG 2.5.3, Label in
      // Name): a voice-control user reads "LGT" on screen and says "click
      // L G T" — a name that only said "Switch to light theme" matched nothing.
      aria-label={`${glyph}: switch to ${next} theme`}
      // Merged, not replaced: `??` meant a caller passing `ml-auto` for layout
      // lost the border, the size and the hover state along with it.
      className={cn(
        "hf-press border-hairline bg-panel text-muted hover:border-accent hover:text-text grid size-[38px] cursor-pointer place-items-center rounded-[9px] border font-mono text-[12px] font-semibold",
        className,
      )}
    >
      {glyph}
    </button>
  );
}
