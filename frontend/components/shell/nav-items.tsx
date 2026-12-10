import type { ReactNode } from "react";

import type { NavItem } from "./sidebar";

/**
 * The sections of the authenticated app.
 *
 * Built ahead of its routes on purpose — the shell was reviewed against its
 * real nav rather than a single placeholder, so the collapsed width, the
 * truncation and the active-item rule were exercised before the pages existed
 * (`/endpoints` and `/deliveries` landed in Phase 3, `/analytics` and `/alerts`
 * in Phase 4, `/settings` is Phase 6). The dashboard itself is reached through
 * the wordmark, not another item.
 *
 * A plain module constant rather than a hook: the list is static in Phase 2, and
 * RBAC-gated nav (Phase 6) will filter it upstream in the shell root where the
 * membership is known.
 */
export const NAV_ITEMS: NavItem[] = [
  {
    href: "/endpoints",
    label: "Endpoints",
    icon: (
      <Glyph>
        <rect x="3" y="4.5" width="18" height="6" rx="1.5" />
        <rect x="3" y="13.5" width="18" height="6" rx="1.5" />
        <path d="M6.5 7.5h.01M6.5 16.5h.01" />
      </Glyph>
    ),
  },
  {
    href: "/deliveries",
    label: "Deliveries",
    icon: (
      <Glyph>
        <path d="M3 5h18v6H3z" />
        <path d="M3 11l2 8h14l2-8" />
        <path d="M10 14.5h4" />
      </Glyph>
    ),
  },
  {
    href: "/analytics",
    label: "Analytics",
    icon: (
      <Glyph>
        <path d="M4 20V4" />
        <path d="M4 20h16" />
        <path d="M8 16v-4M12.5 16V7M17 16v-6" />
      </Glyph>
    ),
  },
  {
    href: "/alerts",
    label: "Alerts",
    icon: (
      <Glyph>
        <path d="M18 9.5c0-3.3-2.7-6-6-6s-6 2.7-6 6c0 5-2 6-2 6h16s-2-1-2-6" />
        <path d="M10.2 19.5a2 2 0 0 0 3.6 0" />
      </Glyph>
    ),
  },
  {
    href: "/settings",
    label: "Settings",
    icon: (
      <Glyph>
        <circle cx="12" cy="12" r="3" />
        <path d="M12 3v2.2M12 18.8V21M4.2 7.5l1.9 1.1M17.9 15.4l1.9 1.1M4.2 16.5l1.9-1.1M17.9 8.6l1.9-1.1" />
      </Glyph>
    ),
  },
];

/**
 * Line icons on `currentColor`, so an item's glyph and its label change together
 * on hover and on the active state instead of drifting apart.
 *
 * `aria-hidden` is set here as well as by the sidebar's wrapper: these are also
 * handed to the command palette (Phase 2's registry) and to future breadcrumbs,
 * neither of which owes them a wrapper.
 */
function Glyph({ children }: { children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className="size-[18px]"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}
