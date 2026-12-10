import Link from "next/link";

import { cn } from "@/lib/utils/cn";
import type { DocsManifest } from "@/lib/content/types";

/**
 * The docs nav tree — server-rendered from the manifest, active item marked
 * with `aria-current`. No client state: the "highlight" is knowing which page
 * we are on, and the server knows that better than any effect.
 */
export interface DocsSidebarProps {
  manifest: DocsManifest;
  activeSlug: string;
}

export function DocsSidebar({ manifest, activeSlug }: DocsSidebarProps) {
  return (
    <nav aria-label="Documentation" className="flex flex-col gap-5">
      {manifest.groups.map((group, index) => (
        <div key={group.label ?? `flat-${index}`} className="flex flex-col gap-0.5">
          {group.label ? (
            <p className="text-faint mb-1.5 font-mono text-[11px] font-semibold tracking-[0.14em] uppercase">
              {group.label}
            </p>
          ) : null}
          {group.docs.map((doc) => {
            const active = doc.slug === activeSlug;
            return (
              <Link
                key={doc.slug}
                href={doc.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "rounded-lg px-2.5 py-1.5 text-[13.5px] leading-snug no-underline transition-colors",
                  active
                    ? "text-accent-text bg-[color-mix(in_srgb,var(--accent)_12%,transparent)] font-semibold"
                    : "text-muted hover:text-text",
                )}
              >
                {doc.navLabel}
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );
}
