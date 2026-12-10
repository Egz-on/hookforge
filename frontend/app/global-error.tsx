"use client";

/**
 * The last boundary. `error.tsx` cannot catch a throw from the layout of its own
 * segment, and the root layout is where `ThemeProvider` mounts and where the
 * fonts are wired — so without this file a failure in either escapes every
 * boundary in the tree and the user gets Next's unstyled "Application error"
 * page, with the raw message going to the console instead of the redacted digest
 * `error.tsx` was written to enforce.
 *
 * It replaces the root layout rather than rendering inside it, which is why the
 * html/body tags are here and why the styling is inline: the failure this
 * catches may be the very thing that would have loaded the stylesheet, and a
 * fallback that depends on what broke is not a fallback.
 */
export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
  return (
    <html lang="en" data-theme="light" style={{ colorScheme: "light" }}>
      <body
        style={{
          margin: 0,
          minHeight: "100vh",
          display: "grid",
          placeItems: "center",
          padding: "24px",
          background: "#F6F1E9",
          color: "#1A1613",
          fontFamily:
            "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
        }}
      >
        <main style={{ maxWidth: "42ch", textAlign: "center" }}>
          <h1 style={{ fontSize: "22px", fontWeight: 600, letterSpacing: "-0.01em", margin: 0 }}>
            Something broke on our side
          </h1>

          <p style={{ marginTop: "12px", fontSize: "14px", lineHeight: 1.6, color: "#5C5249" }}>
            The application could not start. Reloading is usually enough; if it is not, quote the
            reference below and we can find this exact failure in the logs.
          </p>

          <p
            style={{
              marginTop: "20px",
              fontSize: "12px",
              fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
              color: "#6F655B",
            }}
          >
            Reference: {error.digest ?? "unavailable — client-side error"}
          </p>

          {/* A plain anchor, and a full document load, on purpose: the root
              layout is what threw, so `reset()` or a client-side `<Link>` would
              re-run the code that failed inside the runtime that failed with it.
              This is the one place a hard navigation is the correct escape. */}
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
          <a
            href="/"
            style={{
              display: "inline-block",
              marginTop: "24px",
              padding: "12px 24px",
              borderRadius: "11px",
              background: "#8E1B1B",
              color: "#FBF3EA",
              fontWeight: 600,
              fontSize: "15px",
              textDecoration: "none",
            }}
          >
            Reload Hookforge
          </a>
        </main>
      </body>
    </html>
  );
}
