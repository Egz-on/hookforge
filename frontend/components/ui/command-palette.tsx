"use client";

import {
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandRoot,
} from "cmdk";
import { useMemo, useRef } from "react";

import type { Command } from "@/lib/domain/command";
import { cn } from "@/lib/utils/cn";

import { Dialog, DialogContent } from "./dialog";
import { VisuallyHidden } from "./visually-hidden";

/**
 * It lives in `components/ui` rather than in a `components/command/` of its own,
 * and the dependency rule is what decided that: `features/command`'s host is a
 * `feature-components` file, which may import `ui` and may *not* import
 * `composite` — and every non-`ui` folder under `components/` is `composite`. A
 * palette nothing may legally mount is not a palette.
 *
 * Widening the rule instead would have added a `feature-components → composite`
 * arrow to sit opposite the `composite → feature-components` one already there,
 * which is the mutual edge the rule exists to prevent. Nothing had to be bent:
 * this file imports `Dialog`, `VisuallyHidden`, a view-model and `cn` — it was
 * already a leaf of the graph, which is what `components/ui` means here.
 */

export interface CommandPaletteProps {
  /**
   * `readonly` so the registry's own `readonly CommandRegistration[]` flows in
   * without a defensive copy — the palette has no reason to mutate it, and the
   * registrations are `Command`s with more on them, which is assignable here and
   * would not be to a mutable array.
   */
  commands: readonly Command[];
  open: boolean;
  onOpenChange(open: boolean): void;
  onRun(command: Command): void;
}

/** The bucket key and cmdk `value` for commands that named no group. */
const UNGROUPED = "ungrouped";

interface CommandBucket {
  readonly heading: string | undefined;
  readonly commands: readonly Command[];
}

/**
 * Buckets in first-appearance order rather than alphabetically. The registry's
 * order is registration order, which is the order the shell mounts things in —
 * sorting here would let the palette disagree with the sidebar about where
 * "Deliveries" sits, for a reason no user could name.
 */
function groupCommands(commands: readonly Command[]): CommandBucket[] {
  const buckets = new Map<string | undefined, Command[]>();

  for (const command of commands) {
    const existing = buckets.get(command.group);
    if (existing) existing.push(command);
    else buckets.set(command.group, [command]);
  }

  return [...buckets].map(([heading, items]) => ({ heading, commands: items }));
}

function SearchIcon() {
  return (
    <svg
      viewBox="0 0 16 16"
      className="size-4 shrink-0"
      fill="none"
      stroke="currentColor"
      aria-hidden="true"
    >
      <circle cx="7" cy="7" r="4.25" strokeWidth="1.6" />
      <path d="M10.2 10.2L14 14" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

/**
 * The ⌘K palette, with nothing in it that knows what a command *does*.
 *
 * `cmdk` supplies the fuzzy filter and the roving `aria-activedescendant`
 * listbox; the surface around it is our `Dialog`, so the palette inherits the
 * focus trap, the focus restore, the Escape handling and the motion-safe
 * transitions rather than growing a second implementation of each. The global
 * shortcut that flips `open` is not here either — it is a side effect, and this
 * component is the render half.
 */
export function CommandPalette({ commands, open, onOpenChange, onRun }: CommandPaletteProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const returnFocusTo = useRef<HTMLElement | null>(null);
  const pendingCommand = useRef<Command | null>(null);
  const buckets = useMemo(() => groupCommands(commands), [commands]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        size="md"
        // The dialog still needs a name and a description for the accessibility
        // tree, but a palette that printed a heading above its own search field
        // would be telling the user something the ⌘K they just pressed already
        // told them.
        title={<VisuallyHidden>Command palette</VisuallyHidden>}
        description={
          <VisuallyHidden>
            Search for a command, use the arrow keys to move through the results, and press Enter to
            run one.
          </VisuallyHidden>
        }
        className="gap-3 p-4"
        // Summoned by ⌘K, many times a day: no entrance, no exit. Raycast has
        // none either — on a shortcut, an animation is only latency.
        animated={false}
        // Radix otherwise lands focus on the first tabbable node in the content,
        // which is the close button: the palette would open with the caret
        // outside the search field and swallow the user's next keystroke.
        //
        // This fires before the focus scope has moved anything, so
        // `document.activeElement` is still whatever the user was on — which is
        // the only chance to record it. Radix's modal content hard-codes the
        // restore to `DialogTrigger`, and a palette opened by ⌘K from anywhere in
        // the app has no trigger element: left alone, closing it drops focus on
        // <body> and a keyboard user starts the page over.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          returnFocusTo.current = document.activeElement as HTMLElement | null;
          inputRef.current?.focus();
        }}
        onCloseAutoFocus={(event) => {
          // Preventing the default is what takes the restore away from Radix; it
          // also cancels the focus scope's own, so this branch owns it entirely.
          event.preventDefault();
          const target = returnFocusTo.current;
          returnFocusTo.current = null;
          if (target?.isConnected) target.focus();
          // A command may open another dialog. Release this focus scope and
          // restore its opener before running it, so the next dialog can take
          // focus without the closing palette pulling it back out.
          const command = pendingCommand.current;
          pendingCommand.current = null;
          if (command) onRun(command);
        }}
      >
        {/* `label` is what cmdk hangs the input's `aria-labelledby` on; without
            it the combobox is an unnamed control with only a placeholder. */}
        <CommandRoot label="Commands" loop className="flex min-h-0 flex-col gap-3">
          <div className="border-hairline text-muted flex items-center gap-2.5 border-b pb-3">
            <SearchIcon />
            <CommandInput
              ref={inputRef}
              placeholder="Search commands…"
              className="text-text placeholder:text-faint min-h-11 w-full bg-transparent text-[14px] outline-none"
            />
          </div>

          <CommandList
            label="Commands"
            className={cn(
              "-mx-1 max-h-[320px] overflow-y-auto px-1",
              // cmdk owns the heading element, so it is reachable only through
              // its data attribute; there is no prop to hand a class to.
              "[&_[cmdk-group-heading]]:text-faint [&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:pt-3 [&_[cmdk-group-heading]]:pb-1.5",
              "[&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:tracking-[0.08em] [&_[cmdk-group-heading]]:uppercase",
            )}
          >
            {/* cmdk mounts this only when the filter matched nothing, so it also
                covers a registry that is simply empty. */}
            <CommandEmpty className="text-muted px-2.5 py-8 text-center text-[14px]">
              No matching commands
            </CommandEmpty>

            {buckets.map((bucket) => (
              <CommandGroup
                key={bucket.heading ?? UNGROUPED}
                heading={bucket.heading}
                // cmdk derives a group's value from its heading; the ungrouped
                // bucket has none, and two valueless groups would collide.
                value={bucket.heading ?? UNGROUPED}
              >
                {bucket.commands.map((command) => (
                  <CommandItem
                    key={command.id}
                    // Left to itself cmdk infers the value from the item's
                    // rendered text, which would fold the hint into the search
                    // corpus — typing "K" would match every command that prints
                    // a ⌘K-shaped shortcut.
                    value={command.label}
                    keywords={command.keywords ? [...command.keywords] : undefined}
                    disabled={command.disabled}
                    onSelect={() => {
                      pendingCommand.current = command;
                      // The palette dismisses itself rather than leaving that to
                      // the host: most commands navigate, and a dialog left open
                      // over the destination is the failure every caller would
                      // otherwise have to remember to prevent.
                      onOpenChange(false);
                    }}
                    className={cn(
                      "flex min-h-11 items-center justify-between gap-4 rounded-[10px] px-2.5 py-2",
                      "text-text cursor-pointer text-[14px]",
                      // No colour transition: arrow keys move the highlight
                      // hundreds of times a day, and any easing reads as lag.
                      // Selection is cmdk's, not the browser's — the focused
                      // element is the input the whole time, so the highlight has
                      // to come off the item's own state.
                      "data-[selected=true]:bg-panel data-[selected=true]:text-accent-text",
                      "data-[disabled=true]:text-faint data-[disabled=true]:cursor-not-allowed data-[disabled=true]:opacity-70",
                    )}
                  >
                    <span className="truncate">{command.label}</span>
                    {command.hint ? (
                      <kbd className="text-faint shrink-0 font-mono text-[12px] tabular-nums">
                        {command.hint}
                      </kbd>
                    ) : null}
                  </CommandItem>
                ))}
              </CommandGroup>
            ))}
          </CommandList>
        </CommandRoot>
      </DialogContent>
    </Dialog>
  );
}
