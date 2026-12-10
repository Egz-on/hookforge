import type { Metadata } from "next";

import { IntlProvider } from "@/features/i18n/providers/intl-provider";
import { QueryProvider } from "@/features/query/providers/query-provider";

/** An invitation is addressed to one person; a crawler is never that person. */
export const metadata: Metadata = {
  title: "Invitation",
  robots: { index: false, follow: false },
};

/**
 * The public invite frame — deliberately *not* `AppProviders`.
 *
 * The invitee typically has no session, and must not be asked to prove one:
 * `SessionProvider` boots by calling the refresh route, and a dead cookie
 * would decorate "accept this invite" with a failed handshake it never needed.
 * The accept call itself is `authenticated: false` — the token in the URL is
 * the whole credential — so the only contexts this route can use are the query
 * client the mutation runs under and the i18n catalog the screen reads its
 * sentences from. No `ToastProvider` either: the screen renders every failure
 * inline, because a card that owns all four of its states has nowhere better
 * to say things than in itself.
 *
 * The frame mirrors `(auth)/layout.tsx`: one `<main>` landmark, no layout of
 * its own — the card owns the viewport centring, exactly as `AuthCard` does,
 * so a page that forgot would be obvious rather than subtly jammed upward.
 * The proxy serves this path the strict CSP (nonce-based, no
 * `unsafe-inline`), which costs nothing here: the route ships no inline
 * scripts, only ordinary components.
 */
export default function InviteLayout({ children }: { children: React.ReactNode }) {
  return (
    <QueryProvider>
      <IntlProvider>
        <main>{children}</main>
      </IntlProvider>
    </QueryProvider>
  );
}
