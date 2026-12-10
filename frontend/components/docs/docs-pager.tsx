import Link from "next/link";

import type { DocNavContext } from "@/lib/content/manifest";

/**
 * Prev/next footer navigation, derived from the manifest order — the same
 * ordering the sidebar and sitemap use, so the three can never disagree.
 */
export interface DocsPagerProps {
  nav: DocNavContext;
}

const LINK_CLASS =
  "border-hairline bg-panel hover:border-accent group flex min-w-0 flex-1 flex-col gap-1 rounded-[13px] border px-4 py-3.5 no-underline transition-colors";

export function DocsPager({ nav }: DocsPagerProps) {
  if (!nav.prev && !nav.next) return null;

  return (
    <nav aria-label="Docs pages" className="mt-10 flex flex-wrap gap-3">
      {nav.prev ? (
        <Link href={nav.prev.href} rel="prev" className={LINK_CLASS}>
          <span className="text-faint font-mono text-[11px] tracking-[0.14em]">← PREVIOUS</span>
          <span className="text-text group-hover:text-accent-text truncate text-[14.5px] font-semibold transition-colors">
            {nav.prev.navLabel}
          </span>
        </Link>
      ) : (
        <span aria-hidden="true" className="flex-1" />
      )}
      {nav.next ? (
        <Link href={nav.next.href} rel="next" className={`${LINK_CLASS} items-end text-right`}>
          <span className="text-faint font-mono text-[11px] tracking-[0.14em]">NEXT →</span>
          <span className="text-text group-hover:text-accent-text truncate text-[14.5px] font-semibold transition-colors">
            {nav.next.navLabel}
          </span>
        </Link>
      ) : (
        <span aria-hidden="true" className="flex-1" />
      )}
    </nav>
  );
}
