import type { ReactNode } from "react";

export interface AppShellProps {
  /** The full-width chrome row. `TopBar`, in the app; a stub in a story. */
  topBar: ReactNode;
  sidebar: ReactNode;
  children: ReactNode;
}

/**
 * The authenticated frame: one grid, one scroll region, one landmark per role.
 *
 * `h-dvh` with the content region owning its own overflow, rather than a
 * document-height page with a `sticky` top bar. Sticky inside a grid item only
 * works when the item is taller than what sticks to it, so a sticky header would
 * have needed a wrapper sized against the row it already fills — and the
 * dashboard's tables and the wire feed (Phase 4) want a scroll container they
 * can pin a header inside anyway.
 *
 * Both tracks are `minmax(0, 1fr)`: a bare `1fr` keeps an automatic *minimum* of
 * min-content, so one wide delivery URL in a table would push the column past
 * the viewport and scroll the whole shell sideways, chrome included.
 *
 * The nav column is `auto` and stays that way at every width. That is what lets
 * `Sidebar` own the narrow-viewport rule by itself — it drops to a 68px rail
 * below `md` and this column follows it down — instead of the same breakpoint
 * being written twice, in two files, to be edited once.
 */
export function AppShell({ topBar, sidebar, children }: AppShellProps) {
  return (
    <div className="relative grid h-dvh grid-cols-[auto_minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)]">
      {/* First in the DOM, so it is the first thing Tab reaches.

          Parked off the top edge and pulled down on focus rather than the usual
          `sr-only focus:not-sr-only`: `sr-only` is already `position: absolute`,
          and `not-sr-only` resets it to `static` — which would make the link a
          real grid item the instant it took focus, claiming row 1 column 1 and
          shoving the top bar down a row while the user reads it. Absolutely
          positioned children are not laid out by the grid at all, so this can
          never move anything. It appears instantly: it is reached only by Tab,
          and a keyboard-summoned control that slides in is latency. */}
      <a
        href="#main"
        className="border-hairline bg-raised text-text shadow-panel absolute -top-20 left-3 z-[60] inline-flex h-11 items-center rounded-[10px] border px-4 text-[14px] font-semibold focus:top-3"
      >
        Skip to content
      </a>

      {/* The top bar spans both columns, so the brand mark and the user menu
          hold still while the sidebar changes width underneath them. The slot is
          wrapped because the span has to be declared on the grid item and the
          caller hands us an opaque node. */}
      <div className="col-span-2">{topBar}</div>

      {sidebar}

      {/* `tabIndex={-1}` is what makes the skip link land: without it the browser
          scrolls to `#main` and leaves focus behind on the link, so the next Tab
          walks back into the chrome the user just skipped. It is also the target
          the router-level focus move aims at on navigation. */}
      <main id="main" tabIndex={-1} className="overflow-y-auto px-4 py-6 sm:px-6 lg:px-8">
        {children}
      </main>
    </div>
  );
}
