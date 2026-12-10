"use client";

import { cn } from "@/lib/utils/cn";
import type { TocEntry } from "@/lib/content/types";

import { useActiveHeading } from "./use-active-heading";

/**
 * The on-page heading list. One of the docs surface's two islands — it
 * hydrates only to follow the scroll position; the links themselves work
 * without JavaScript. Decorative navigation: it never traps focus and is
 * hidden from small viewports by the shell.
 */
export interface DocsTocProps {
  toc: readonly TocEntry[];
}

export function DocsToc({ toc }: DocsTocProps) {
  const active = useActiveHeading(toc.map((entry) => entry.id));

  if (toc.length === 0) return null;

  return (
    <nav aria-label="On this page" className="flex flex-col gap-1">
      <p className="text-faint mb-1 font-mono text-[11px] font-semibold tracking-[0.14em] uppercase">
        On this page
      </p>
      {toc.map((entry) => (
        <a
          key={entry.id}
          href={`#${entry.id}`}
          aria-current={active === entry.id ? "true" : undefined}
          className={cn(
            "border-l py-0.5 pr-2 text-[12.5px] leading-snug no-underline transition-colors",
            entry.depth === 3 ? "pl-5" : "pl-3",
            active === entry.id
              ? "border-accent text-accent-text"
              : "border-hairline text-muted hover:text-text",
          )}
        >
          {entry.text}
        </a>
      ))}
    </nav>
  );
}
