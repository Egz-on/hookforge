import type { TimeRange } from "@/lib/domain/time-range";

/**
 * Cache identity for the analytics slice.
 *
 * `overview` carries no range — the contract computes its own windows — while
 * `series` does, because the derived buckets are a pure function of the window
 * they were cut from. Both sit outside the `"session"` namespace so a
 * workspace switch sweeps them (see `WorkspaceProvider`), and the realtime
 * slice invalidates `overview` on every reconnect as the reconcile step.
 */
export const analyticsKeys = {
  all: ["analytics"] as const,
  overview: () => [...analyticsKeys.all, "overview"] as const,
  endpoint: (id: string) => [...analyticsKeys.all, "endpoint", id] as const,
  series: (range: TimeRange) => [...analyticsKeys.all, "series", range] as const,
};
