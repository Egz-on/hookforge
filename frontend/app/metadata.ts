import type { Metadata, Viewport } from "next";

import { SITE_URL } from "@/lib/seo/metadata";

/**
 * The document-level defaults, kept out of `layout.tsx` so the layout reads as
 * what it is — the provider stack — and so a route group can import and spread
 * these instead of restating the title template.
 */
export const metadata: Metadata = {
  /** Absolute-URL base for OG/twitter images and canonicals (Phase 5). */
  metadataBase: new URL(SITE_URL),
  title: {
    default: "Hookforge — Ship webhooks that actually arrive",
    template: "%s · Hookforge",
  },
  description:
    "Sign, queue, retry, and deliver every event — then watch each attempt land on a live board. A calm operator console for the signals your app sends into the world.",
  applicationName: "Hookforge",
};

/**
 * One colour, matching `DEFAULT_THEME`, because the app's theme is *not* keyed to
 * `prefers-color-scheme`: an unstored visitor resolves dark whatever the OS says
 * (see `features/theme/theme-script.ts` for why). Keying the chrome to the media
 * query instead put a white address bar above a black page for every first-time
 * visitor on a light machine — the majority case, not an edge one.
 *
 * A stored dark choice still cold-loads under paper chrome for the moment before
 * hydration; `ThemeProvider` then re-tints this tag from the live `--ink` token
 * and keeps it in sync with the toggle from there on. The value is Paper's
 * `--ink` — a literal because metadata is serialised server-side, where no
 * stylesheet has resolved yet.
 */
export const viewport: Viewport = {
  themeColor: "#F6F1E9",
};
