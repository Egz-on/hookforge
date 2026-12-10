import type { Metadata } from "next";
import { cookies } from "next/headers";

import { AppProviders } from "@/app/providers";

import { RealtimeProvider } from "./realtime-provider";
import { SIDEBAR_COOKIE, sidebarWidthFrom } from "./sidebar-preference";
import { ShellRoot } from "./shell-root";
import { WebVitalsReporter } from "./web-vitals-reporter";

/**
 * The console never belongs in a search index — `app/robots.ts` disallows the
 * paths, and this is the belt to that suspender for any crawler that arrives
 * via a link anyway.
 */
export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

/**
 * The composition root of the authenticated console.
 *
 * It mounts the provider stack and the shell around whatever page follows, and
 * deliberately does not authorise anybody. It used to also read the `hf_sess`
 * cookie so the first HTML could name the user; that cookie carries nothing now,
 * and the name comes from the `/me` query one round-trip later — which is the
 * honest trade, because a cookie the user can edit was never evidence of who
 * they are. The real gate is the client's boot refresh (which `ShellRoot`
 * watches) plus the API's own 401s.
 *
 * The one thing it does read off the request is the sidebar width, and that is
 * the whole point of `sidebar-preference.ts`: it is the only piece of console
 * state that has to be right in the *first* HTML, because the alternative is a
 * 200ms width animation running on every hydrated load.
 *
 * `children` is passed through as a prop, so every page under `(app)` stays a
 * server component even though the shell around it is client-rendered.
 */

/**
 * The console is dynamic because its **CSP** requires it, which is the one
 * reason worth stating out loud because it is not visible from this file.
 *
 * `proxy.ts` serves every `(app)` route the strict script policy: no
 * `'unsafe-inline'`, inline script allowed only with a per-request nonce. Next
 * stamps that nonce onto the flight scripts it emits **while rendering the
 * request** — so a route that was prerendered at build time ships inline scripts
 * with no nonce, under a header that forbids exactly them. The symptom is a
 * blank console and `Refused to execute inline script` in the browser's log,
 * which is the failure `proxy.ts` names and this line prevents.
 *
 * It was free until now: both route-group layouts read the `hf_sess` cookie, so
 * every console route was already dynamic and nobody had to say so. Emptying that
 * cookie left this page with no dynamic input at all, `next build` duly
 * prerendered it, and the strict tier broke on the route it exists to protect.
 * Declaring it is the honest replacement for a side-effect we were relying on.
 *
 * The `cookies()` call below would make it dynamic again, and the line stays
 * anyway. Deleting it would put the console's CSP back at the mercy of whether
 * some future edit still happens to read the request — which is the exact bug
 * described above, a second time.
 *
 * The cost is a server render per request for a page that would otherwise be
 * cached HTML. The alternative — dropping the console to the public policy so it
 * can be static — trades a real XSS mitigation on the only surface that holds a
 * session for a few milliseconds on a page that is about to make a network call
 * anyway.
 */
export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const jar = await cookies();

  return (
    <AppProviders>
      <RealtimeProvider>
        {/* Outside the shell: it renders nothing and must not remount with it. */}
        <WebVitalsReporter />
        <ShellRoot initialSidebarWidth={sidebarWidthFrom(jar.get(SIDEBAR_COOKIE)?.value)}>
          {children}
        </ShellRoot>
      </RealtimeProvider>
    </AppProviders>
  );
}
