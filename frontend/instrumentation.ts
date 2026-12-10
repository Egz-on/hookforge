/**
 * Next's server startup hook. It runs once per server runtime, before any route
 * handler does — which is the only moment early enough to install a fetch
 * interceptor that the BFF routes will then go through.
 *
 * Why it exists: `app/api/session/*` runs in Node and calls the Python API with
 * `fetch`. The MSW *service worker* cannot help there — it lives in the browser
 * and this request never leaves the Node process — so without this file, running
 * the frontend means running the backend, Postgres and Redis first. With it,
 * `HF_MOCK_API=1 next dev` gives a working register/login/refresh/logout against
 * `mocks/handlers.ts`, and the whole phase is demoable and e2e-testable on its
 * own.
 *
 * Why an explicit env flag rather than `NODE_ENV === "development"`: both of the
 * cases that matter would be wrong. The e2e suite runs a *production* build and
 * still needs the fake backend, so a dev-only check would leave it with nothing
 * to talk to; and a developer who *is* running the real API in dev must be able
 * to reach it, which a dev-only check would silently prevent. Faking the backend
 * is a choice about this run, not about this build, so it is spelled as one.
 */
export async function register(): Promise<void> {
  // This module is loaded once per runtime, and the Edge one cannot host an
  // interceptor (no `http` module, no `msw/node`). Bailing before the dynamic
  // import is what keeps the Edge bundle from trying to resolve it at all.
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  if (process.env.HF_REDACT_LOGS === "1") {
    const { installServerLogRedaction } = await import("@/lib/observability/server-logs");
    installServerLogRedaction();
  }

  await registerSentry();

  if (process.env.HF_MOCK_API !== "1") return;

  const [{ setupServer }, { handlers }] = await Promise.all([
    import("msw/node"),
    import("@/mocks/handlers"),
  ]);

  // Only the backend handlers. The BFF routes are the code under test here —
  // they must really run, really read the cookie and really rotate it; faking
  // them in the same process would leave nothing but a mock talking to a mock.
  setupServer(...handlers).listen({
    // `bypass`, not `warn`: this interceptor sees every fetch the Next server
    // makes — RSC payloads, font files, the dev overlay — and none of them are
    // its business. Warning on each would bury the API call being debugged.
    onUnhandledRequest: "bypass",
  });
}

/**
 * Server-side Sentry, gated the same way the client is: no DSN, no init, no
 * telemetry — a self-hosted deployment that configured nothing sends nothing.
 * Dynamically imported so a DSN-less runtime never loads the SDK at all, and
 * the same scrubber the browser uses runs on every server event; the BFF
 * session routes pass through here, which is exactly where an unscrubbed
 * event could carry a refresh token.
 */
async function registerSentry(): Promise<void> {
  const { serverSentryDsn, TRACES_SAMPLE_RATE } = await import("@/lib/observability/sentry");
  const dsn = serverSentryDsn();
  if (dsn === "") return;

  const [Sentry, { scrubEvent, scrubBreadcrumb }] = await Promise.all([
    import("@sentry/nextjs"),
    import("@/lib/observability/scrub"),
  ]);

  Sentry.init({
    dsn,
    tracesSampleRate: TRACES_SAMPLE_RATE,
    sendDefaultPii: false,
    beforeSend: (event) => scrubEvent(event),
    // Transactions bypass `beforeSend` entirely (error events only) — this is
    // the hook that scrubs them, and the invite route's URL-as-credential is
    // why it is not optional. Same rule as `instrumentation-client.ts`.
    beforeSendTransaction: (event) => scrubEvent(event),
    beforeBreadcrumb: (breadcrumb) => scrubBreadcrumb(breadcrumb),
  });
}

/**
 * Server-component and route-handler errors, reported through the same gate.
 * The SDK no-ops when `init` never ran, so this export is safe unconditionally
 * — Next only checks that it exists.
 */
export async function onRequestError(
  ...args: Parameters<(typeof import("@sentry/nextjs"))["captureRequestError"]>
): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  const { captureRequestError } = await import("@sentry/nextjs");
  captureRequestError(...args);
}
