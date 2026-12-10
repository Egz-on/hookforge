"use client";

import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";

import en from "../messages/en.json";

/**
 * The i18n seam — installed now, translated later (faza6 decision #9).
 *
 * Phase 6 deliberately ships *scaffolding only*: this provider, one `en`
 * catalog, and the discipline that new user-facing copy on the tenancy
 * surfaces goes through `useTranslations` instead of being inlined. What that
 * buys is the shape of the work later: adding `de` becomes a catalog file and
 * a locale switch, not a cross-cutting refactor of a data-dense console.
 *
 * `locale` is pinned to `en` — there is no negotiation, no routing prefix and
 * no cookie, because none of those decisions should be made before a second
 * locale exists to force them. The existing `lib/utils/format.ts` stays the
 * home of number/date formatting (already `Intl`-based and deliberately
 * pinned; see its hydration rationale) — the catalog owns sentences, the
 * formatters own values.
 *
 * A client component, deliberately: rendered from a server component,
 * `NextIntlClientProvider` consults next-intl's *server* request config for
 * defaults — a config this scaffolding pointedly does not install (it exists
 * to serve locale negotiation, which is a decision deferred with the second
 * locale; installing it would also wrap `next.config` in the library's build
 * plugin). As a client provider with explicit `locale` and `messages` props
 * it consults nothing and prerenders cleanly. The cost is the `en` catalog in
 * the client bundle — a few hundred bytes of strings the screens would ship
 * anyway if they were inlined.
 */
export function IntlProvider({ children }: { children: ReactNode }) {
  return (
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={en}>
      {children}
    </NextIntlClientProvider>
  );
}
