"use client";

import Link from "next/link";

import { TimeAgo } from "@/components/ui/time-ago";
import { useEndpointAnalytics } from "@/features/analytics/hooks/use-endpoint-analytics";
import type { Endpoint } from "@/lib/domain/types";
import { cn } from "@/lib/utils/cn";
import { formatCount, formatLatency } from "@/lib/utils/format";

/**
 * Per-endpoint health beside the live feed: one row per endpoint, each with the
 * server's success rate drawn as a bar.
 *
 * The numbers are the analytics rollups, not the stream — the same rule as the
 * tiles (see `DashboardScreen`): a missed frame must never make a bar lie. The
 * realtime provider invalidates the analytics namespace on every reconnect, so
 * these reconcile with everything else on the screen.
 *
 * It composes two slices (endpoints for the list, analytics for the numbers),
 * which is why it lives beside the screen in `app/` rather than in either.
 * Each row owns its own query — hooks cannot run in a loop — and the list is
 * capped so a large workspace does not fan out a request per endpoint here;
 * the analytics screen is where the whole set lives.
 */

const MAX_ROWS = 6;

export interface EndpointHealthProps {
  endpoints: readonly Endpoint[];
}

export function EndpointHealth({ endpoints }: EndpointHealthProps) {
  // Active endpoints first: a disabled one has nothing live to report.
  const shown = [...endpoints]
    .sort((a, b) => Number(b.isActive) - Number(a.isActive))
    .slice(0, MAX_ROWS);

  return (
    <section aria-labelledby="endpoint-health-heading">
      <h2
        id="endpoint-health-heading"
        className="font-display text-text mb-4 text-[20px] font-semibold tracking-[-0.01em]"
      >
        Endpoint health
      </h2>

      {shown.length === 0 ? (
        <p className="border-hairline text-faint rounded-2xl border border-dashed px-6 py-10 text-center text-[13px] leading-relaxed">
          No endpoints yet. Add one and its success rate shows up here.
        </p>
      ) : (
        <ul className="border-hairline flex flex-col rounded-2xl border">
          {shown.map((endpoint) => (
            <EndpointHealthRow key={endpoint.id} endpoint={endpoint} />
          ))}
        </ul>
      )}

      {endpoints.length > shown.length ? (
        <p className="text-faint mt-3 px-1 text-[12px]">
          Showing {shown.length} of {endpoints.length}. <Link href="/endpoints">All endpoints</Link>
        </p>
      ) : null}
    </section>
  );
}

function splitUrl(url: string): { host: string; path: string } {
  try {
    const parsed = new URL(url);
    return { host: parsed.host, path: parsed.pathname === "/" ? "" : parsed.pathname };
  } catch {
    return { host: url, path: "" };
  }
}

/** ≥ 99% reads healthy, ≥ 90% needs a look, anything lower is failing. */
function tone(rate: number): { bar: string; text: string } {
  if (rate >= 99) return { bar: "bg-success", text: "text-success-text" };
  if (rate >= 90) return { bar: "bg-retrying", text: "text-retrying-text" };
  return { bar: "bg-failed", text: "text-failed-text" };
}

function EndpointHealthRow({ endpoint }: { endpoint: Endpoint }) {
  const { analytics, error } = useEndpointAnalytics(endpoint.id);
  const { host, path } = splitUrl(endpoint.url);
  /**
   * A rate is only drawn once something has been *measured*: deliveries that
   * are all still pending give a success rate of 0 with no latency and no
   * failure, and a red "0.0%" beside "never failed" would be a contradiction
   * the user has to resolve. Until an attempt has completed either way, the
   * row says so instead.
   */
  const hasTraffic =
    analytics !== null &&
    analytics.totalDeliveries > 0 &&
    (analytics.p50LatencyMs !== null || analytics.lastFailure !== null);
  const colours = hasTraffic ? tone(analytics.successRate) : null;

  return (
    <li className="border-hairline border-b last:border-b-0">
      <Link
        href={`/analytics/endpoints/${endpoint.id}`}
        // The whole row is one link, so without a name of its own it would be
        // announced as every word in it ("… 1,204 deliveries never failed"). It
        // starts with the visible host, so speech input still finds it.
        aria-label={`${host}${path}: ${
          hasTraffic ? `${analytics.successRate.toFixed(1)}% success` : "no data yet"
        }, open analytics`}
        // `hover:opacity-100` cancels the global link-hover dim: the row's own
        // background already answers the pointer.
        className="hover:bg-raised block px-4 py-3.5 transition-colors duration-150 hover:opacity-100"
      >
        <div className="flex items-baseline justify-between gap-3">
          <span className="text-text min-w-0 truncate text-[13px] font-medium" title={endpoint.url}>
            {host}
          </span>
          <span
            className={cn(
              "shrink-0 font-mono text-[12px] tabular-nums",
              colours?.text ?? "text-faint",
            )}
          >
            {hasTraffic ? `${analytics.successRate.toFixed(1)}%` : "—"}
          </span>
        </div>

        <div className="text-faint mt-0.5 flex justify-between gap-3 font-mono text-[11px]">
          <span className="min-w-0 truncate">{path || "/"}</span>
          <span className="shrink-0">
            {!endpoint.isActive ? (
              "disabled"
            ) : error !== null ? (
              "couldn't load"
            ) : analytics === null ? (
              "loading…"
            ) : analytics.totalDeliveries === 0 ? (
              "no deliveries yet"
            ) : !hasTraffic ? (
              "nothing completed yet"
            ) : (
              <>p50 {formatLatency(analytics.p50LatencyMs)}</>
            )}
          </span>
        </div>

        <div className="bg-hairline mt-2.5 h-1 overflow-hidden rounded-full">
          <div
            className={cn(
              "h-full origin-left rounded-full motion-safe:transition-transform motion-safe:duration-500 motion-safe:ease-[var(--ease-out)]",
              colours?.bar ?? "bg-transparent",
            )}
            style={{ transform: `scaleX(${hasTraffic ? analytics.successRate / 100 : 0})` }}
          />
        </div>

        {hasTraffic ? (
          <div className="text-faint mt-2 flex justify-between gap-3 text-[11px]">
            <span>
              {formatCount(analytics.totalDeliveries)}{" "}
              {analytics.totalDeliveries === 1 ? "delivery" : "deliveries"}
            </span>
            <span>
              {analytics.lastFailure === null ? (
                "never failed"
              ) : (
                <>
                  last failure <TimeAgo past value={analytics.lastFailure} />
                </>
              )}
            </span>
          </div>
        ) : null}
      </Link>
    </li>
  );
}
