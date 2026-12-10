"use client";

import Link from "next/link";

import { ErrorState } from "@/components/feedback/error-state";
import { Button } from "@/components/ui/button";
import { ChartEmpty } from "@/components/ui/charts/chart-empty";
import { ChartLegend, type ChartLegendItem } from "@/components/ui/charts/chart-legend";
import { ChartSkeleton } from "@/components/ui/charts/chart-skeleton";
import { DataTableFallback } from "@/components/ui/charts/data-table-fallback";
import { LatencyBandChart } from "@/components/ui/charts/latency-band-chart";
import { SuccessRateChart } from "@/components/ui/charts/success-rate-chart";
import { VolumeBars } from "@/components/ui/charts/volume-bars";
import { Panel } from "@/components/ui/panel";
import { StatTile, StatTileRow } from "@/components/ui/stat-tile";
import { TimeRangePicker } from "@/components/ui/time-range-picker";
import { useAnalyticsOverview } from "@/features/analytics/hooks/use-analytics-overview";
import { useDeliverySeries } from "@/features/analytics/hooks/use-delivery-series";
import { useTimeRange } from "@/features/analytics/hooks/use-time-range";
import { useEndpoints } from "@/features/endpoints/hooks/use-endpoints";
import { DEFAULT_TIME_RANGE } from "@/lib/domain/time-range";
import { formatCount, formatLatency, shortId } from "@/lib/utils/format";

/**
 * The analytics page, and the honesty split it is built around (faza4 §E):
 * the headline tiles are the server's rollup — authoritative, whole-history —
 * while the trend charts are derived in this tab from a bounded sample of
 * `GET /deliveries`. The page says so in its own prose, and again whenever the
 * sample provably hit its cap, because a chart that looks complete and is not
 * is worse than no chart.
 *
 * It composes three slices — analytics, the deliveries-derived series, and the
 * endpoints that seed the per-endpoint links — which is why it lives in `app/`
 * rather than inside any of them.
 */

const VOLUME_LEGEND: readonly ChartLegendItem[] = [
  { label: "Delivered", swatchClassName: "bg-success" },
  { label: "Dead-lettered", swatchClassName: "bg-failed" },
];

const LATENCY_LEGEND: readonly ChartLegendItem[] = [
  { label: "p50", swatchClassName: "bg-accent-text" },
  {
    label: "p50–p95 band",
    swatchClassName: "bg-[color-mix(in_srgb,var(--accent)_28%,transparent)]",
  },
];

const RATE_LEGEND: readonly ChartLegendItem[] = [
  { label: "Success rate", swatchClassName: "bg-success" },
];

export function AnalyticsScreen() {
  const { range, setRange } = useTimeRange();
  const overviewQuery = useAnalyticsOverview();
  const series = useDeliverySeries(range);
  const { endpoints } = useEndpoints();

  const overview = overviewQuery.overview;
  const empty = series.buckets.every((bucket) => bucket.total === 0);

  return (
    <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-text text-[24px] leading-tight font-semibold tracking-[-0.01em]">
            Analytics
          </h1>
          <p className="text-muted mt-2 max-w-[62ch] text-[14px] leading-relaxed">
            The tiles are computed on the server over your whole history. The trends beneath them
            are derived in this tab from a sample of recent deliveries — directional, not
            authoritative.
          </p>
        </div>

        <TimeRangePicker value={range} onChange={setRange} />
      </header>

      {overviewQuery.error ? (
        <ErrorState
          title="The overview didn't load"
          description="Retrying re-runs just this request — the range and the charts below stay as they are."
          onRetry={overviewQuery.refetch}
        />
      ) : (
        <StatTileRow>
          <StatTile
            label="Success rate"
            value={overview === null ? "—" : `${overview.successRate.toFixed(1)}%`}
            status="success"
          />
          <StatTile
            label="Total attempts"
            value={overview === null ? "—" : formatCount(overview.totalEvents)}
          />
          {/* `formatLatency` renders null as "—" on its own: a latency nobody
              measured is not a latency of zero. */}
          <StatTile
            label="p95 latency"
            value={overview === null ? "—" : formatLatency(overview.p95LatencyMs)}
          />
          <StatTile
            label="Failed"
            value={overview === null ? "—" : formatCount(overview.failedLast24h)}
            hint="24h"
            status="dead_letter"
          />
        </StatTileRow>
      )}

      {series.sampled ? (
        <p className="text-retrying-text text-[13px]">
          Showing the most recent 1,000 outcomes in this window — narrow the range for a complete
          picture.
        </p>
      ) : null}

      {series.error ? (
        <ErrorState
          title="The trends didn't load"
          description="The tiles above are a separate request and may still be current. Retrying re-runs only the series."
          onRetry={series.refetch}
        />
      ) : !series.isLoading && empty ? (
        <Panel as="section" aria-label="Delivery trends" header="Trends">
          <ChartEmpty
            action={
              range.preset === "7d" ? undefined : (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setRange({ ...DEFAULT_TIME_RANGE, preset: "7d" })}
                >
                  Widen to 7 days
                </Button>
              )
            }
          />
        </Panel>
      ) : (
        <>
          <Panel as="section" aria-label="Delivery volume" header="Volume by outcome">
            {series.isLoading ? (
              <ChartSkeleton />
            ) : (
              <div className="flex flex-col gap-3">
                <ChartLegend items={VOLUME_LEGEND} />
                <VolumeBars buckets={series.buckets} ariaLabel="Delivery volume by outcome" />
                <DataTableFallback
                  buckets={series.buckets}
                  caption="Delivery volume by outcome, per time bucket"
                />
              </div>
            )}
          </Panel>

          <Panel as="section" aria-label="Delivery latency" header="Latency (sampled)">
            {series.isLoading ? (
              <ChartSkeleton />
            ) : (
              <div className="flex flex-col gap-3">
                <ChartLegend items={LATENCY_LEGEND} />
                <LatencyBandChart
                  buckets={series.buckets}
                  ariaLabel="Delivery latency percentiles"
                />
                <DataTableFallback
                  buckets={series.buckets}
                  caption="Delivery latency percentiles, per time bucket"
                />
              </div>
            )}
          </Panel>

          <Panel as="section" aria-label="Delivery success rate" header="Success rate">
            {series.isLoading ? (
              <ChartSkeleton />
            ) : (
              <div className="flex flex-col gap-3">
                <ChartLegend items={RATE_LEGEND} />
                <SuccessRateChart buckets={series.buckets} ariaLabel="Delivery success rate" />
                <DataTableFallback
                  buckets={series.buckets}
                  caption="Delivery success rate, per time bucket"
                />
              </div>
            )}
          </Panel>
        </>
      )}

      <Panel
        as="section"
        aria-label="Per-endpoint analytics"
        header="Per-endpoint"
        bodyClassName="p-0"
      >
        {endpoints.length === 0 ? (
          <p className="text-muted px-5 py-6 text-[14px]">
            No endpoints yet — register one and its rollup appears here.
          </p>
        ) : (
          <ul>
            {endpoints.map((endpoint) => (
              <li key={endpoint.id} className="border-hairline border-b last:border-b-0">
                <Link
                  href={`/analytics/endpoints/${endpoint.id}`}
                  className="hover:bg-raised flex min-h-11 items-center justify-between gap-4 px-5 py-2.5 transition-colors duration-100"
                >
                  <span className="text-text min-w-0 truncate text-[14px]">{endpoint.url}</span>
                  <span className="text-faint font-mono text-[12px] whitespace-nowrap">
                    {shortId(endpoint.id)} →
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}
