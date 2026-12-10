"use client";

import { useSyncExternalStore } from "react";

import { Button } from "@/components/ui/button";

export interface CommandTriggerProps {
  onOpen(): void;
  className?: string;
}

interface Shortcut {
  /** What the key cap shows. */
  readonly glyph: string;
  /** ARIA's own notation for the same chord — modifier names, not symbols. */
  readonly aria: string;
}

/**
 * Module constants, so `readShortcut` hands `useSyncExternalStore` the same
 * object every render — a fresh literal would fail its `Object.is` check and
 * re-render forever.
 */
const APPLE: Shortcut = { glyph: "⌘K", aria: "Meta+K" };
const OTHER: Shortcut = { glyph: "Ctrl K", aria: "Control+K" };

/** Nobody swaps keyboards mid-session, so there is no store to subscribe to. */
const subscribeToNothing = () => () => {};

function readShortcut(): Shortcut {
  // `navigator.platform` is deprecated and `userAgentData` is Chromium-only; the
  // UA string is the one thing every browser still answers, and getting this
  // wrong costs a wrong key cap rather than a broken shortcut.
  return /mac|iphone|ipad|ipod/i.test(navigator.userAgent) ? APPLE : OTHER;
}

/**
 * The visible half of the ⌘K palette; the listener itself lives in the command
 * feature, because a global key handler is state, not chrome.
 *
 * The server has no way to know which keyboard is on the other end, so it commits
 * to nothing: `useSyncExternalStore` is here precisely because it hands React the
 * *server* snapshot for the hydration render and the real one immediately after,
 * which is the sanctioned way to differ from the server without a mismatch. (An
 * effect that set state would do the same thing and trip the compiler's
 * cascading-render rule.) The key cap holds its width from the first paint, so
 * filling it in costs a repaint and not a layout shift.
 */
export function CommandTrigger({ onOpen, className }: CommandTriggerProps) {
  const shortcut = useSyncExternalStore<Shortcut | null>(
    subscribeToNothing,
    readShortcut,
    () => null,
  );

  return (
    <Button
      variant="ghost"
      size="sm"
      onClick={onOpen}
      // Announced only once it is true. Radix and screen readers alike take this
      // literally, and promising Meta+K to a Windows user is worse than silence.
      aria-keyshortcuts={shortcut?.aria}
      className={className}
      leadingIcon={<SearchIcon />}
      trailingIcon={
        <kbd
          // Decorative: the chord is already on the button as `aria-keyshortcuts`,
          // and read out as text it becomes "command K" mid-sentence.
          aria-hidden="true"
          // Gone below `md` along with the word, and it is the half that has to
          // go: a key cap on a device with no keyboard is an instruction nobody
          // can follow, taking 38px from a top bar that has none to spare.
          className="border-hairline text-faint ml-1 hidden h-[22px] min-w-[38px] items-center justify-center rounded-[6px] border px-1.5 font-sans text-[11px] font-semibold md:inline-flex"
        >
          {shortcut?.glyph}
        </kbd>
      }
    >
      {/* `sr-only`, not `hidden`: below `md` this is the button's only name, and
          `display: none` would take it out of the accessibility tree and leave a
          magnifying glass that announces nothing. */}
      <span className="max-md:sr-only">Search</span>
    </Button>
  );
}

function SearchIcon() {
  return (
    <svg
      viewBox="0 0 16 16"
      className="size-4 shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <circle cx="7" cy="7" r="4.5" />
      <path d="M10.5 10.5L14 14" />
    </svg>
  );
}
