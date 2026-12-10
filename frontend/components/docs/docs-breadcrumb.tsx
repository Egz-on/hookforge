import Link from "next/link";
import { Fragment } from "react";

import type { DocNavContext } from "@/lib/content/manifest";

/**
 * Docs → [section] → page. The trailing crumb is the current page and is not a
 * link; `aria-current` says so to assistive tech.
 */
export interface DocsBreadcrumbProps {
  nav: DocNavContext;
}

export function DocsBreadcrumb({ nav }: DocsBreadcrumbProps) {
  return (
    <nav aria-label="Breadcrumb" className="text-faint mb-4 font-mono text-[12px]">
      <ol className="flex flex-wrap items-center gap-1.5">
        <li>
          <Link href="/docs" className="hover:text-text no-underline transition-colors">
            Docs
          </Link>
        </li>
        {nav.breadcrumb.map((crumb, index) => {
          const last = index === nav.breadcrumb.length - 1;
          return (
            <Fragment key={crumb}>
              <li aria-hidden="true">/</li>
              <li
                aria-current={last ? "page" : undefined}
                className={last ? "text-muted" : undefined}
              >
                {crumb}
              </li>
            </Fragment>
          );
        })}
      </ol>
    </nav>
  );
}
