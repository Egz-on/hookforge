"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";

import { VisuallyHidden } from "@/components/ui/visually-hidden";
import { cn } from "@/lib/utils/cn";

export interface NavItem {
  href: string;
  label: string;
  /** Decorative. The label is the accessible name in both widths — see below. */
  icon: ReactNode;
}

export interface SidebarProps {
  items: readonly NavItem[];
  collapsed: boolean;
  onToggleCollapsed(): void;
  /**
   * The current URL path, passed in rather than read from `usePathname()`.
   *
   * The hook would tie this component to a mounted App Router: every test and
   * every story would need one stood up to render a nav item, and the shell
   * would stop being the pure, prop-driven thing the dependency rule asks for.
   * The `(app)` shell root reads the path once and hands it down.
   */
  currentPath: string;
}

/**
 * A nav item stays current for everything beneath it: `/deliveries/dlv_9f2c41`
 * is still the Deliveries section, and a sidebar that drops its highlight the
 * moment you open a detail page tells the user they have left the section they
 * are looking at. The `/` guard is what keeps `/endpoints-archive` from matching
 * `/endpoints`.
 */
function isActive(currentPath: string, href: string): boolean {
  return currentPath === href || currentPath.startsWith(`${href}/`);
}

/**
 * Below `md` the nav is the rail whatever `collapsed` says, and that override is
 * `max-md:` classes rather than a measured viewport.
 *
 * The width has to give somewhere: 236px of sidebar on a 375px phone leaves
 * `<main>` about 139px, which is roughly five characters of prose to the line.
 * The rail is the presentation this component already owns, so the narrow case
 * costs a handful of variants and no new state.
 *
 * Not a `useMediaQuery`: a breakpoint read during render has no answer on the
 * server, so the first client render would disagree with the HTML it is
 * hydrating and React would discard and redo the subtree — a visible jump in the
 * one component that frames every route. The `(app)` shell root already owns the
 * only thing here that *is* state, the user's choice — and pays for it with a
 * cookie the server reads so the width is right in the first HTML; a viewport is
 * not a choice, it is a fact the stylesheet can read for itself and re-read on
 * every resize for free.
 *
 * The nav labels go `sr-only` and never `hidden`: the text *is* each link's
 * accessible name — the glyph beside it is `aria-hidden` — so `display: none`
 * below `md` would leave a screen reader reading out four unnamed links.
 */
export function Sidebar({ items, collapsed, onToggleCollapsed, currentPath }: SidebarProps) {
  // The label fade is the answer to a toggle, so it waits for one: without
  // this, `@starting-style` would also replay it on every page load, where the
  // labels are simply already there.
  const [toggled, setToggled] = useState(false);

  return (
    <nav
      aria-label="Main"
      className={cn(
        "border-hairline bg-panel flex flex-col gap-1 overflow-y-auto border-r p-2.5",
        // The width snaps. Animating it would re-lay-out the whole main column
        // on every frame of the collapse; the labels fading in (below) carry
        // the change instead, on opacity alone.
        collapsed ? "w-[68px]" : "w-[236px] max-md:w-[68px]",
      )}
    >
      <ul className="flex flex-1 flex-col gap-1">
        {items.map((item) => {
          const active = isActive(currentPath, item.href);

          return (
            <li key={item.href}>
              <Link
                href={item.href}
                // The one honest signal of "you are here". Colour alone would
                // say nothing to a screen reader, and `aria-selected` is for
                // widgets — a nav link is a page pointer.
                aria-current={active ? "page" : undefined}
                // A native tooltip is the only label a sighted mouse user gets
                // once the text is gone. Dropped when expanded, where it would
                // only repeat the words already next to the cursor — and it
                // stays keyed to `collapsed` rather than to the width, because
                // an attribute cannot carry a media query. Paying for the narrow
                // desktop window with a tooltip on every item of every expanded
                // nav is the worse half of that trade.
                title={collapsed ? item.label : undefined}
                className={cn(
                  "relative flex h-11 items-center gap-3 rounded-[10px] text-[13px] font-medium transition-colors duration-150",
                  collapsed ? "justify-center px-0" : "px-3 max-md:justify-center max-md:px-0",
                  active
                    ? "bg-raised text-text before:bg-accent before:absolute before:top-1/2 before:left-0 before:h-5 before:w-[3px] before:-translate-y-1/2 before:rounded-r-full before:content-['']"
                    : "text-muted hover:bg-raised hover:text-text",
                )}
              >
                {/* Hidden from the accessibility tree here rather than trusting
                    each caller's SVG to carry `aria-hidden`: one that forgot it
                    would name this link twice over in collapsed mode, where the
                    glyph is all there is. */}
                <span aria-hidden="true" className="grid size-5 shrink-0 place-items-center">
                  {item.icon}
                </span>
                {collapsed ? (
                  <VisuallyHidden>{item.label}</VisuallyHidden>
                ) : (
                  // The same clip the collapsed branch applies, spelled as a
                  // variant because only the stylesheet knows the width. `sr-only`
                  // is `position: absolute`, so below `md` the words leave the
                  // flex row without leaving the accessibility tree and the icon
                  // centres itself as if they were never there.
                  // Fades in as the rail widens (`@starting-style`), after a
                  // toggle only; on collapse it simply goes, so the rail is
                  // never waiting on it.
                  <span
                    className={cn(
                      "truncate max-md:sr-only",
                      toggled &&
                        "motion-safe:transition-opacity motion-safe:duration-150 motion-safe:ease-[var(--ease-out)] motion-safe:starting:opacity-0",
                    )}
                  >
                    {item.label}
                  </span>
                )}
              </Link>
            </li>
          );
        })}
      </ul>

      {/* Kept below `md`, where it is the one control here whose press changes
          nothing on screen — the rail is the rail either way. It is still not
          decoration: `collapsed` is persisted, so the label's promise comes true
          the moment the window is wide enough to hold a wide nav, and a user who
          narrows a desktop window mid-session would otherwise watch the toggle
          vanish under their hands. */}
      <button
        type="button"
        onClick={() => {
          setToggled(true);
          onToggleCollapsed();
        }}
        // The name states what the press will do, so it has to flip with the
        // state. Deliberately no `aria-expanded`: nothing here is hidden — the
        // nav narrows and keeps every item reachable — and claiming otherwise
        // would tell a screen reader user there is content they cannot see.
        aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        className={cn(
          "border-hairline text-muted hover:border-accent hover:text-text flex h-11 shrink-0 cursor-pointer items-center gap-3 rounded-[10px] border text-[13px] font-medium transition-colors duration-150",
          collapsed ? "justify-center px-0" : "px-3 max-md:justify-center max-md:px-0",
        )}
      >
        <span aria-hidden="true" className="grid size-5 shrink-0 place-items-center">
          <ChevronIcon className={collapsed ? "rotate-180" : undefined} />
        </span>
        {/* `hidden`, not the `sr-only` the nav labels get: `aria-label` above
            already names this button and overrides its contents outright, so a
            clipped copy of the word would be dead weight in the tree rather
            than the name it is for a link. */}
        {collapsed ? null : <span className="max-md:hidden">Collapse</span>}
      </button>
    </nav>
  );
}

function ChevronIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      className={cn("size-4", className)}
      fill="none"
      stroke="currentColor"
      aria-hidden="true"
    >
      <path
        d="M10 3.5L5.5 8l4.5 4.5"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
