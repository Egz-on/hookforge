"use client";

import { useCallback, useEffect } from "react";

import { CommandPalette } from "@/components/ui/command-palette";
import type { Command } from "@/lib/domain/command";

import { useCommandRegistry } from "../hooks/use-command-registry";

/**
 * Apple keyboards put the palette on ⌘K and everything else on Ctrl-K. Read from
 * `navigator.platform` first — deprecated, never removed, and still the only
 * string every browser fills in honestly — with the user agent as the fallback
 * for the engines that have already emptied it.
 */
function usesMetaKey(): boolean {
  return /mac|iphone|ipad|ipod/i.test(navigator.platform || navigator.userAgent);
}

/**
 * Whether the keystroke belongs to whatever the user is typing into.
 *
 * A palette that opened over a half-written endpoint URL would be a palette the
 * user learns to fear. `isContentEditable` covers the rich-text case, where the
 * tag name says `div` and the caret is still in text.
 */
function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  return target.tagName === "INPUT" || target.tagName === "TEXTAREA";
}

/**
 * The palette's one impure half: the document-wide shortcut, and the lookup from
 * the `Command` the palette hands back to the `run()` it was registered with.
 *
 * The listener lives here rather than in the palette because the palette is not
 * mounted when it is closed — Radix portals the content in and out — so nothing
 * inside it could ever hear the keystroke that opens it.
 */
export function CommandPaletteHost() {
  const { commands, open, setOpen } = useCommandRegistry();

  useEffect(() => {
    // Resolved inside the effect: this module is imported on the server too,
    // where `navigator` does not exist, and the answer cannot change afterwards.
    const expectMeta = usesMetaKey();

    function onKeyDown(event: KeyboardEvent) {
      // `toLowerCase` because Caps Lock and Shift both report `K`.
      if (event.key.toLowerCase() !== "k") return;
      // Exclusive, not "either modifier": Ctrl-K on a Mac is the emacs
      // kill-to-end-of-line every macOS text field implements, and stealing it
      // would break a shortcut the OS taught the user long before we did.
      if (expectMeta ? !event.metaKey || event.ctrlKey : !event.ctrlKey || event.metaKey) return;
      if (isTypingTarget(event.target)) return;

      // Firefox focuses its search bar on Ctrl-K and Safari opens its own find
      // bar on ⌘K; without this both the palette and the browser react to one
      // keystroke. Deliberately after the guards above, so a keystroke we chose
      // to ignore is still the browser's to handle.
      event.preventDefault();

      // Open, not toggle. While the palette is open the keystroke lands in its
      // search field, which the guard above sends home — so a toggle branch here
      // would be a branch that can never run.
      setOpen(true);
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [setOpen]);

  const run = useCallback(
    (command: Command) => {
      // The palette hands back a `Command`, not the `CommandRegistration` it was
      // rendered from — layer A is not allowed to know a command can act. Looking
      // the registration up by id restores that without a cast, and is total: a
      // command deregistered between render and click simply does nothing.
      commands.find((registration) => registration.id === command.id)?.run();
    },
    [commands],
  );

  return <CommandPalette commands={commands} open={open} onOpenChange={setOpen} onRun={run} />;
}
