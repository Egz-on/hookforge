import type { ReactNode } from "react";

import type { DocNavContext } from "@/lib/content/manifest";
import type { DocsManifest, TocEntry } from "@/lib/content/types";

import { DocsBreadcrumb } from "./docs-breadcrumb";
import { DocsPager } from "./docs-pager";
import { DocsSidebar } from "./docs-sidebar";
import { DocsToc } from "./docs-toc";

/**
 * The docs page frame: sidebar · article · TOC. Server-rendered; the only
 * island inside is the TOC's scroll-spy. On small viewports the sidebar folds
 * into a native `<details>` — a disclosure that costs no JavaScript.
 *
 * `id="top"` receives the marketing layout's skip link, and the article is the
 * `main` landmark; the two `nav`s carry their own labels.
 */
export interface DocsShellProps {
  manifest: DocsManifest;
  nav: DocNavContext;
  toc: readonly TocEntry[];
  children: ReactNode;
}

export function DocsShell({ manifest, nav, toc, children }: DocsShellProps) {
  return (
    <div
      id="top"
      className="mx-auto grid w-full max-w-[1200px] grid-cols-1 gap-8 px-6 pt-10 pb-20 lg:grid-cols-[210px_minmax(0,1fr)] xl:grid-cols-[210px_minmax(0,1fr)_190px]"
    >
      <details className="border-hairline bg-panel rounded-[13px] border px-4 py-3 lg:hidden">
        <summary className="text-text cursor-pointer text-[14px] font-semibold">
          Documentation
        </summary>
        <div className="pt-3">
          <DocsSidebar manifest={manifest} activeSlug={nav.entry.slug} />
        </div>
      </details>

      <aside className="hidden lg:block">
        <div className="sticky top-24">
          <DocsSidebar manifest={manifest} activeSlug={nav.entry.slug} />
        </div>
      </aside>

      <main className="min-w-0">
        <DocsBreadcrumb nav={nav} />
        <article className="doc-prose">{children}</article>
        <DocsPager nav={nav} />
      </main>

      <aside className="hidden xl:block">
        <div className="sticky top-24">
          <DocsToc toc={toc} />
        </div>
      </aside>
    </div>
  );
}
