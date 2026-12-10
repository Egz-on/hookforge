import * as Sentry from "@sentry/nextjs";

import { CLIENT_SENTRY_DSN, TRACES_SAMPLE_RATE } from "@/lib/observability/sentry";
import { scrubBreadcrumb, scrubEvent } from "@/lib/observability/scrub";

/**
 * Next's client startup hook — the browser twin of `instrumentation.ts`,
 * loaded once before the app's own modules hydrate.
 *
 * Everything here is gated on a configured DSN: a self-hosted deployment that
 * set no `NEXT_PUBLIC_SENTRY_DSN` initialises nothing and sends nothing. When
 * it *is* set, every outbound event and every buffered breadcrumb passes the
 * scrubber first — `beforeSend`/`beforeBreadcrumb` are the enforcement point
 * for the rule `lib/observability/scrub.ts` states: tokens, API keys, invite
 * tokens, emails and request payloads do not leave this origin, ever.
 *
 * `sendDefaultPii` stays false and `browserTracingIntegration` carries the
 * Core Web Vitals on its pageload spans; the explicit reporter in
 * `app/(app)/web-vitals-reporter.tsx` adds the breadcrumb trail and the
 * poor-rating events on top.
 */
if (CLIENT_SENTRY_DSN !== "") {
  Sentry.init({
    dsn: CLIENT_SENTRY_DSN,
    integrations: [Sentry.browserTracingIntegration()],
    tracesSampleRate: TRACES_SAMPLE_RATE,
    sendDefaultPii: false,
    beforeSend: (event) => scrubEvent(event),
    // Separate hook, same scrubber: `beforeSend` runs only for *error* events —
    // transactions route exclusively through this one. Without it, pageload
    // traces carry `request.url` = the full address, and on `/invite/[token]`
    // that URL *is* a bearer capability. The walker's `/invite/` pattern is
    // what collapses it.
    beforeSendTransaction: (event) => scrubEvent(event),
    beforeBreadcrumb: (breadcrumb) => scrubBreadcrumb(breadcrumb),
  });
}

/**
 * Exported unconditionally — Next reads the export's existence at build time,
 * and the SDK no-ops when `init` never ran. This is what stitches App Router
 * navigations into traces.
 */
export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
