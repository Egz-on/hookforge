/**
 * The one place the Sentry DSN is read, so "is telemetry on?" has one answer.
 *
 * Telemetry is opt-in by deployment: a self-hosted Hookforge with no DSN
 * configured must ship *zero* telemetry — no init, no transport, no queued
 * events — because observability someone did not ask for is just exfiltration
 * with a dashboard. Both init sites (`instrumentation-client.ts` for the
 * browser, `instrumentation.ts` for the server runtime) gate on this.
 *
 * `NEXT_PUBLIC_` because the browser bundle needs it inlined at build time;
 * the server reads `SENTRY_DSN` first so a deployment can point the two
 * runtimes at different projects without rebuilding the client.
 */
export const CLIENT_SENTRY_DSN = process.env.NEXT_PUBLIC_SENTRY_DSN ?? "";

export function serverSentryDsn(): string {
  return process.env.SENTRY_DSN ?? process.env.NEXT_PUBLIC_SENTRY_DSN ?? "";
}

/**
 * A conservative sample: performance traces are a budget, not a census. Errors
 * are never sampled — `beforeSend` filters content, not volume.
 */
export const TRACES_SAMPLE_RATE = 0.1;

/**
 * The ingest origin the CSP must allow, derived from the DSN rather than
 * configured twice. A DSN looks like `https://key@o123.ingest.sentry.io/456`;
 * `connect-src` needs `https://o123.ingest.sentry.io`. Returns `null` for an
 * empty or malformed DSN — a typo must not widen the policy to nothing or take
 * it down (the proxy treats `null` as "no extra source").
 */
export function sentryIngestOrigin(dsn: string): string | null {
  if (dsn === "") return null;
  try {
    return new URL(dsn).origin;
  } catch {
    return null;
  }
}
