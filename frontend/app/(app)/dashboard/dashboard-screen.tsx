"use client";

import { useMemo, useState } from "react";

import { ErrorState } from "@/components/feedback/error-state";
import { RollingNumber } from "@/components/ui/rolling-number";
import { useAnalyticsOverview } from "@/features/analytics/hooks/use-analytics-overview";
import { useDeliveries } from "@/features/deliveries/hooks/use-deliveries";
import { useEndpoints } from "@/features/endpoints/hooks/use-endpoints";
import { ConnectionIndicator } from "@/features/realtime/components/connection-indicator";
import { endpointLabel } from "@/features/realtime/components/endpoint-label";
import { LiveFeed } from "@/features/realtime/components/live-feed";
import { ThroughputStrip } from "@/features/realtime/components/throughput-strip";
import { useConnectionStatus } from "@/features/realtime/hooks/use-connection-status";
import { useOutcomeRate } from "@/features/realtime/hooks/use-outcome-rate";
import { useWireBoard } from "@/features/realtime/hooks/use-wire-board";
import { NO_DELIVERY_FILTERS, type DeliveryFilters } from "@/lib/domain/delivery-filters";
import type { LiveDeliveryEvent } from "@/lib/domain/types";
import { formatCount, formatLatency } from "@/lib/utils/format";

import { EndpointHealth } from "./endpoint-health";

/**
 * The live dashboard: a hero, the feed, endpoint health.
 *
 * It composes four slices — analytics, deliveries, endpoints, realtime — which
 * is why it lives in `app/` rather than inside any of them: the routing layer
 * is the only one the dependency rule lets reach across. It is also the only
 * place hooks meet these components; the feed and the strip take everything
 * as props and could render from a storybook fixture.
 *
 * The *numbers* are REST and the *motion* is the stream, and that split is the
 * design (faza4.md § C): the stream is at-most-once, so no number on this
 * screen is ever derived from it. The headline and the stats are the server's
 * overview, rolled into place when a refetch moves them; the realtime provider
 * invalidates the overview on every (re)connect and nudges it while outcomes
 * stream in, so they track a busy stream at a refetch's latency and a missed
 * frame can never make them lie. The throughput strip *is* stream-derived, and
 * says so on its face: it is the live tail since this page opened, a picture of
 * now rather than a count.
 */

/**
 * Module-level so the query key is one stable object across renders — an
 * inline literal would still hash identically, but this also documents that
 * "the pending page" is a single, deliberate query, not a per-render filter.
 */
const PENDING_FILTERS: DeliveryFilters = { ...NO_DELIVERY_FILTERS, status: "pending" };

export function DashboardScreen() {
  const connection = useConnectionStatus();
  const { overview, error: overviewError, refetch: refetchOverview } = useAnalyticsOverview();

  /**
   * "In retry" has no server-side rollup, so it is counted off the first page
   * of durable-`pending` rows — the derived `retrying` state is a client fact
   * (`deriveDeliveryState`), invisible to any `status=` filter. A *bounded
   * sample* by construction, and the stat's hint says so rather than letting
   * a fifty-row page impersonate a total.
   */
  const { deliveries: pendingSample } = useDeliveries(PENDING_FILTERS);
  const inRetry = useMemo(
    () => pendingSample.filter((delivery) => delivery.state === "retrying").length,
    [pendingSample],
  );

  const { endpoints, error: endpointsError, refetch: refetchEndpoints } = useEndpoints();
  const endpointLabels = useMemo(
    () => new Map(endpoints.map((endpoint) => [endpoint.id, endpointLabel(endpoint.url)])),
    [endpoints],
  );

  const { rows } = useWireBoard();
  const { series } = useOutcomeRate();

  /**
   * Pause is a *snapshot*, not a valve: the frozen rows are whatever was on
   * screen at the click, and the hook underneath keeps folding the stream —
   * so resuming shows the true present (including everything missed), and
   * the counters never stopped. State lives here rather than in `LiveFeed`
   * because pausing is a decision about what data flows down, and the feed
   * component is deliberately pure.
   */
  const [frozenRows, setFrozenRows] = useState<readonly LiveDeliveryEvent[] | null>(null);
  const paused = frozenRows !== null;
  const togglePause = () => {
    setFrozenRows((current) => (current === null ? rows : null));
  };

  return (
    <div className="mx-auto flex w-full max-w-[1240px] flex-col gap-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-text text-[24px] leading-tight font-semibold tracking-[-0.01em]">
            Dashboard
          </h1>
          <p className="text-muted mt-2 max-w-[62ch] text-[14px] leading-relaxed">
            The workspace live: outcomes stream in as the engine reports them, and the numbers
            reconcile against the server on every reconnect.
          </p>
        </div>

        <ConnectionIndicator status={connection} />
      </header>

      <section
        aria-label="Overview"
        className="border-hairline hf-glow overflow-hidden rounded-3xl border"
      >
        <div className="grid gap-8 p-6 md:p-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] lg:items-end">
          {overviewError ? (
            <ErrorState
              title="The overview didn't load"
              description="Retrying re-runs just this request — the live feed keeps its own connection."
              onRetry={refetchOverview}
            />
          ) : (
            <div>
              <p className="text-muted text-[13px]">Events received, all time</p>
              {/* Geist rather than the display face: Clash has no tabular
                  figures, so a rolling counter in it would change width as its
                  digits turn. */}
              <p className="text-text mt-2 font-sans text-[56px] leading-none font-semibold tracking-[-0.04em] md:text-[72px]">
                <RollingNumber
                  value={overview === null ? "—" : formatCount(overview.totalEvents)}
                />
              </p>

              {/* "—" while null: a rate nobody computed yet is not a rate of
                  zero, exactly the distinction the latency formatter draws. */}
              <dl className="mt-8 grid max-w-[460px] grid-cols-2 gap-x-8 gap-y-6">
                <HeroStat
                  label="Success rate"
                  tone="text-success-text"
                  value={overview === null ? "—" : `${overview.successRate.toFixed(1)}%`}
                />
                <HeroStat
                  label="Failed attempts (24h)"
                  tone="text-failed-text"
                  value={overview === null ? "—" : formatCount(overview.failedLast24h)}
                />
                <HeroStat
                  label="p95 latency"
                  value={overview === null ? "—" : formatLatency(overview.p95LatencyMs)}
                  hint="server-computed"
                />
                <HeroStat
                  label="In retry"
                  tone="text-retrying-text"
                  value={formatCount(inRetry)}
                  hint="of newest pending page"
                />
              </dl>
            </div>
          )}

          <ThroughputStrip series={series} />
        </div>
      </section>

      <div className="grid gap-8 lg:grid-cols-[minmax(0,1.9fr)_minmax(0,1fr)]">
        <LiveFeed
          rows={frozenRows ?? rows}
          endpointLabels={endpointLabels}
          paused={paused}
          onTogglePause={togglePause}
        />

        {endpointsError ? (
          <ErrorState
            title="The endpoints didn't load"
            description="Endpoint health needs the endpoint list; the rest of the dashboard is unaffected."
            onRetry={refetchEndpoints}
          />
        ) : (
          <EndpointHealth endpoints={endpoints} />
        )}
      </div>
    </div>
  );
}

function HeroStat({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: string;
  hint?: string;
  /** The label's status colour, when the stat *is* a status. */
  tone?: string;
}) {
  return (
    <div>
      <dt className={tone ?? "text-faint"}>
        <span className="text-[12px]">{label}</span>
      </dt>
      {/* The hint rides inside the `dd`: a `dl` group may hold only dt/dd. */}
      <dd className="mt-1">
        <RollingNumber
          value={value}
          className="text-text block font-mono text-[20px] leading-none font-medium"
        />
        {hint ? <span className="text-faint mt-1.5 block text-[11px]">{hint}</span> : null}
      </dd>
    </div>
  );
}
