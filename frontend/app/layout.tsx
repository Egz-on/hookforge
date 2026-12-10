import { ThemeProvider } from "@/features/theme/hooks/use-theme";
import { SSR_THEME, themeBootScript } from "@/features/theme/theme-script";
import { fontVariables } from "@/lib/fonts";

import "./globals.css";

export { metadata, viewport } from "./metadata";

/**
 * The composition root. `ThemeProvider` is a client component but the layout is
 * not: `children` is passed through as a prop, so a page stays a server
 * component even though a context wraps it.
 *
 * Theme is the *only* provider mounted this high, because it is the only one
 * every route needs — it owns `data-theme`, and everything painted anywhere
 * reads it. Server state and toasts are mounted by `app/(console)/layout.tsx`
 * instead: hoisting them here bundled TanStack Query and Radix Toast into the
 * marketing landing page, which fetches nothing.
 */
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // `suppressHydrationWarning` covers exactly one attribute: the boot script
    // rewrites `data-theme` before React sees the document, so the server's
    // markup is *expected* to differ here and nowhere else.
    <html lang="en" data-theme={SSR_THEME} data-scroll-behavior="smooth" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeBootScript }} />
      </head>
      <body className={fontVariables}>
        <ThemeProvider>{children}</ThemeProvider>
      </body>
    </html>
  );
}
