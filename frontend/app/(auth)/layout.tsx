import type { Metadata } from "next";

import { AppProviders } from "@/app/providers";

/** Auth screens carry a session flow, not content — keep them unindexed. */
export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

/**
 * The two front-door routes, `/login` and `/register`.
 *
 * A route group rather than a segment, so the URLs stay `/login` and `/register`
 * — the paths the gate in `proxy.ts` redirects to, the ones a user types, and the
 * ones the backend's own docs name.
 *
 * It mounts the same `AppProviders` the console does, and the same one on
 * purpose: the login mutation calls `beginSession` on the session provider and
 * the register mutation chains a login through TanStack Query, so both contexts
 * have to exist *before* the credentials are submitted. Standing up a smaller,
 * auth-only stack here would mean two provider orders to keep in step, and the
 * one that is exercised less often is the one that rots.
 *
 * The cost is one refresh request per cold visit to `/login`: `SessionProvider`
 * boots by asking whether a session survives, and here the answer is usually no.
 * It is a request the BFF answers without touching the backend — `refresh/route.ts`
 * short-circuits to 401 when there is no cookie — and it is what makes a *warm*
 * visit correct: someone whose cookie is still good is signed in by the time the
 * form paints, which is the state the gate assumed when it let them through.
 *
 * It reads nothing off the request. It used to decode `hf_sess` for a display
 * identity; that cookie is a contentless marker now, and the `/me` query behind
 * it does not run here at all — `SessionProvider` gates it on holding a token,
 * which a visitor to `/login` does not.
 */
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <AppProviders>
      {/*
        The `<main>` lives here rather than in `AuthCard`, which renders no
        landmark on purpose: a card is a card on whichever page mounts it, and
        two nested landmarks would give a screen reader two places to call
        "main". The card owns the centring, so this element adds no layout.
      */}
      <main>{children}</main>
    </AppProviders>
  );
}
