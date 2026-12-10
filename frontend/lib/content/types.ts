/**
 * Client-safe content types. `loader.ts` and `manifest.ts` touch the
 * filesystem, so anything a client island needs to *type* against lives here,
 * where importing it drags no `node:fs` into the bundle.
 */

/** One doc's place in the nav — everything the chrome needs, none of the body. */
export interface DocNavEntry {
  /** URL slug under `/docs` — `""` for the index page. */
  readonly slug: string;
  /** `/docs` or `/docs/<slug>` — precomputed so no component re-derives it. */
  readonly href: string;
  /** Sidebar/pager label ("Home", "Python"). */
  readonly navLabel: string;
  /** Page title ("Hookforge", "Python SDK"). */
  readonly title: string;
  readonly description: string;
  /** Sidebar group, when the doc belongs to one ("SDK Reference"). */
  readonly section: string | null;
}

/** A sidebar block: ungrouped docs get `label: null`, groups carry their name. */
export interface DocsSidebarGroup {
  readonly label: string | null;
  readonly docs: readonly DocNavEntry[];
}

export interface DocsManifest {
  /** Every doc in nav order — the single ordering everything derives from. */
  readonly docs: readonly DocNavEntry[];
  /** The same docs, folded into sidebar groups (consecutive same-section runs). */
  readonly groups: readonly DocsSidebarGroup[];
}

/** One on-page heading, for the scroll-spy TOC. */
export interface TocEntry {
  readonly id: string;
  readonly text: string;
  /** Heading depth — 2 or 3; the TOC indents h3 under its h2. */
  readonly depth: 2 | 3;
}
