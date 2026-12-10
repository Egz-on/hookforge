/**
 * Web-vitals → telemetry, as data.
 *
 * The component half (`app/(app)/web-vitals-reporter.tsx`) subscribes through
 * Next's `useReportWebVitals` and forwards each metric here; this module only
 * decides *what to say about it*, which keeps the shaping testable in jsdom
 * without an SDK or a real layout pass in sight.
 *
 * Two outputs per metric: a breadcrumb always (cheap context riding along with
 * whatever error comes next), and a standalone event only when the metric is
 * one the phase budgets (LCP/CLS/INP/TTFB) *and* the browser rated it poor —
 * a good vital is a fact for the breadcrumb trail, not an alert.
 */

/** The metric shape `useReportWebVitals` delivers — structural, no dependency. */
export interface WebVitalMetric {
  readonly id: string;
  readonly name: string;
  readonly value: number;
  readonly rating?: "good" | "needs-improvement" | "poor";
}

/** The vitals the phase budget names. Others (FCP, …) still breadcrumb. */
const BUDGETED: ReadonlySet<string> = new Set(["LCP", "CLS", "INP", "TTFB"]);

export interface WebVitalBreadcrumb {
  readonly category: "web-vital";
  readonly message: string;
  readonly level: "info";
  readonly data: { readonly id: string; readonly value: number; readonly rating: string };
}

export function webVitalBreadcrumb(metric: WebVitalMetric): WebVitalBreadcrumb {
  return {
    category: "web-vital",
    // CLS is unitless; everything else the API reports in milliseconds. One
    // decimal is plenty for a trail entry.
    message: `${metric.name} ${metric.name === "CLS" ? metric.value.toFixed(3) : `${metric.value.toFixed(1)}ms`}`,
    level: "info",
    data: { id: metric.id, value: metric.value, rating: metric.rating ?? "unknown" },
  };
}

/** `true` when the metric deserves an event of its own, not only a breadcrumb. */
export function isReportablyPoor(metric: WebVitalMetric): boolean {
  return BUDGETED.has(metric.name) && metric.rating === "poor";
}
