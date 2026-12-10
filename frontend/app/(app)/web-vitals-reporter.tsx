"use client";

import * as Sentry from "@sentry/nextjs";
import { useReportWebVitals } from "next/web-vitals";

import { CLIENT_SENTRY_DSN } from "@/lib/observability/sentry";
import {
  isReportablyPoor,
  webVitalBreadcrumb,
  type WebVitalMetric,
} from "@/lib/observability/web-vitals";

/**
 * The console's Core Web Vitals, forwarded to telemetry.
 *
 * Mounted once in the `(app)` layout — the marketing site deliberately carries
 * no reporter, because the pages worth budgeting are the ones an operator
 * lives in. `useReportWebVitals` is Next's own subscription (the `web-vitals`
 * library under a hook), and everything it delivers goes through the pure
 * shapers in `lib/observability/web-vitals.ts`: a breadcrumb always, a
 * standalone event only for a budgeted vital the browser rated poor.
 *
 * Renders nothing, and does nothing at all without a configured DSN — the
 * subscription still runs (hooks cannot be conditional) but every callback
 * returns before touching the SDK.
 */
export function WebVitalsReporter() {
  useReportWebVitals((metric: WebVitalMetric) => {
    if (CLIENT_SENTRY_DSN === "") return;

    Sentry.addBreadcrumb(webVitalBreadcrumb(metric));

    if (isReportablyPoor(metric)) {
      Sentry.captureEvent({
        message: `web-vital ${metric.name} poor`,
        level: "warning",
        tags: { "web-vital": metric.name },
        extra: { value: metric.value, id: metric.id },
      });
    }
  });

  return null;
}
