"use client";

import { useRef, type ReactNode } from "react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { WorkspaceSummary } from "@/lib/domain/session";

export interface WorkspaceSwitcherProps {
  current: WorkspaceSummary | null;
  /** Every workspace the signed-in user belongs to, as `GET /me` reported them. */
  workspaces: readonly WorkspaceSummary[];
  onSelect(id: string): void;
  onAdd(): void;
}

/**
 * What the trigger says before `/me` answers, and for a user with no membership
 * at all — a real state, since the last one can be removed without deactivating
 * the account. Not a name and not pretending to be one: the control still has to
 * name *itself* while it has nothing to name itself after.
 */
const UNNAMED_WORKSPACE = "Your workspace";

export function WorkspaceSwitcher({
  current,
  workspaces,
  onSelect,
  onAdd,
}: WorkspaceSwitcherProps) {
  const label = current?.name ?? UNNAMED_WORKSPACE;
  const openingDialog = useRef(false);

  return (
    <DropdownMenu>
      {/* The visible text is a workspace name, which on its own could be
          anything; the name has to say what kind of control this is.
          `aria-label` rather than a hidden prefix span, because the name
          computation trims each text node before joining them — a `"Workspace: "`
          sibling comes out as "Workspace:acme". It still *contains* the visible
          word, so a voice-control user can say what they can see (WCAG 2.5.3). */}
      <DropdownMenuTrigger
        aria-label={`Workspace: ${label}`}
        className="border-hairline bg-raised text-text hover:border-accent flex h-11 max-w-[240px] min-w-0 cursor-pointer items-center gap-2 rounded-[10px] border px-3 text-[13px] font-medium transition-colors"
      >
        <span className="truncate">{label}</span>
        <ChevronIcon />
      </DropdownMenuTrigger>

      <DropdownMenuContent
        align="start"
        onCloseAutoFocus={() => {
          // Let the menu release its focus trap and restore the trigger before
          // mounting the dialog, so the two overlays never compete for focus.
          if (!openingDialog.current) return;
          openingDialog.current = false;
          onAdd();
        }}
      >
        <DropdownMenuLabel className="tracking-[0.08em] uppercase">Workspace</DropdownMenuLabel>

        {workspaces.length === 0 ? (
          // Either `/me` has not answered or the account holds no membership.
          // The wording covers both without claiming to know which — "no
          // workspaces" would be a statement of fact one round-trip too early.
          <InertItem>No workspace to show</InertItem>
        ) : (
          // `menuitemradio`, not `menuitem`: exactly one workspace is current at
          // a time, and that is what a radio group means. The tick then comes
          // free with the primitive.
          <DropdownMenuRadioGroup value={current?.id ?? ""} onValueChange={onSelect}>
            {workspaces.map((workspace) => (
              <DropdownMenuRadioItem key={workspace.id} value={workspace.id}>
                <span className="truncate">{workspace.name}</span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        )}

        <DropdownMenuSeparator />

        <DropdownMenuItem
          onSelect={() => {
            openingDialog.current = true;
          }}
        >
          Add workspace
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Announced as unavailable, still reachable.
 *
 * `aria-disabled` rather than Radix's `disabled` prop, because `disabled` takes
 * the item out of the roving-focus candidates. While `/me` is in flight — and on
 * every cold reload, it is — the scaffold is the *whole* menu, so `disabled`
 * everywhere means opening it from the keyboard focuses nothing: no arrow keys,
 * no typeahead, a surface the user opened and cannot move around in. Keeping a
 * disabled item focusable is what the ARIA practices ask for anyway; it is how
 * someone finds out the affordance exists rather than that it is missing.
 *
 * `onSelect` is cancelled instead, so a press runs nothing *and* leaves the menu
 * open — closing on a press that did nothing reads as the action having worked.
 * The dimming is spelled out here because the primitive's own `data-[disabled]:`
 * rules key off the prop this deliberately does not pass.
 */
function InertItem({ children }: { children: ReactNode }) {
  return (
    <DropdownMenuItem
      aria-disabled="true"
      onSelect={(event) => event.preventDefault()}
      className="cursor-default opacity-50"
    >
      {children}
    </DropdownMenuItem>
  );
}

function ChevronIcon() {
  return (
    <svg
      viewBox="0 0 16 16"
      className="text-muted size-3.5 shrink-0"
      fill="none"
      stroke="currentColor"
      aria-hidden="true"
    >
      <path d="M4 6.5L8 10.5l4-4" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
