import type { MetadataRoute } from "next";

/**
 * PWA-lite metadata: name and chrome colours only — the console is not an
 * offline app and ships no service worker. Theme colour matches the dark
 * `--ink` for the same reason `app/metadata.ts` documents: an unstored visitor
 * resolves dark regardless of the OS preference.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Hookforge",
    short_name: "Hookforge",
    description:
      "Self-hosted webhook delivery — sign, queue, retry, and deliver every event, then watch each attempt land on a live board.",
    start_url: "/",
    display: "browser",
    background_color: "#f6f1e9",
    theme_color: "#f6f1e9",
    icons: [
      { src: "/icon", sizes: "32x32", type: "image/png" },
      { src: "/apple-icon", sizes: "180x180", type: "image/png" },
    ],
  };
}
