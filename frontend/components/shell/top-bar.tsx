import Link from "next/link";
import type { ReactNode } from "react";

import { Wordmark } from "@/components/marketing/wordmark";

export interface TopBarProps {
  workspaceSwitcher?: ReactNode;
  commandTrigger?: ReactNode;
  userMenu?: ReactNode;
}

/**
 * Slots, not components: the top bar is rendered by the `(app)` shell root,
 * which is the only place that has a session, a workspace and a command
 * registry to fill them with. Every slot is optional so a story, a test, or the
 * loading state can mount the chrome with nothing behind it.
 */
export function TopBar({ workspaceSwitcher, commandTrigger, userMenu }: TopBarProps) {
  return (
    <header className="border-hairline bg-panel flex h-16 items-center gap-2 border-b px-3 sm:gap-3 sm:px-4">
      {/* The wordmark is the route home. The sidebar deliberately has no
          "Dashboard" item — a brand mark that goes nowhere is a wasted 44px, and
          two ways to reach one route is one more than the nav needs. */}
      <Link href="/dashboard" className="text-text flex h-11 shrink-0 items-center gap-2.5 pr-1">
        <Wordmark size="sm" />
      </Link>

      {workspaceSwitcher ? (
        <>
          {/* A path separator rather than a border: it reads as "Hookforge /
              acme", which is what the pair actually means. */}
          <span aria-hidden="true" className="text-faint hidden shrink-0 md:inline">
            /
          </span>
          {/* Search offers workspace switching and creation below `md`, where
              the wordmark, switcher, search trigger and avatar do not fit. */}
          <div className="hidden min-w-0 md:block">{workspaceSwitcher}</div>
        </>
      ) : null}

      {/* `ml-auto` on the group, so the two right-hand slots stay together when
          the workspace label grows and pushes against them. */}
      <div className="ml-auto flex shrink-0 items-center gap-2">
        {commandTrigger}
        {userMenu}
      </div>
    </header>
  );
}
