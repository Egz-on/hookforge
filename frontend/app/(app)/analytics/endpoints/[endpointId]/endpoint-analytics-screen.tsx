"use client";

import Link from "next/link";

import { ErrorState } from "@/components/feedback/error-state";
import { SkeletonPanel } from "@/components/feedback/skeleton-block";
import { Panel } from "@/components/ui/panel";
import { StatTile, StatTileRow } from "@/components/ui/stat-tile";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from "@/components/ui/table";
import { TimeAgo } from "@/components/ui/time-ago";
import { useEndpointAnalytics } from "@/features/analytics/hooks/use-endpoint-analytics";
import { useEndpoint } from "@/features/endpoints/hooks/use-endpoints";
import { isAppError } from "@/lib/api/errors";
import { formatCount, formatLatency, shortId } from "@/lib/utils/format";

/**
 * One endpoint's rollup — all server-computed, so unlike the workspace page
 * there is no derived series here and no honesty split to explain: every
 * number on this screen is authoritative.
 *
 * Two queries, two jobs: the analytics carry the numbers, the endpoint read
 * puts a URL in the heading so the reader knows *which* destination the
 * numbers judge. The screen composes both, which is why it lives in `app/`.
 */

export interface EndpointAnalyticsScreenProps {
  endpointId: string;
}

export function EndpointAnalyticsScreen({ endpointId }: EndpointAnalyticsScreenProps) {
  const { analytics, isLoading, error, refetch } = useEndpointAnalytics(endpointId);
  // The heading's label only; its own failure is not worth a second error
  // surface, so a missing endpoint read falls back to the short id.
  const { endpoint } = useEndpoint(endpointId);

  const backLink = (
    <Link
      href="/analytics"
      className="text-muted hover:text-text w-fit text-[13px] transition-colors duration-100"
    >
      ← Analytics
    </Link>
  );

  if (error) {
    // 404 is deliberately ambiguous on the wire — "not yours" and "does not
    // exist" answer identically so analytics cannot enumerate ids — and the
    // sentence keeps that ambiguity instead of resolving it.
    const notFound = isAppError(error) && error.kind === "not_found";
    return (
      <div className="mx-auto flex w-full max-w-[900px] flex-col gap-4">
        {backLink}
        <ErrorState
          title={notFound ? "This endpoint does not exist or is not yours" : "This didn't load"}
          description={
            notFound
              ? "It may have been deleted, or the link may belong to another workspace. The analytics overview is still there."
              : "The request failed before anything could be shown. Retrying usually clears it."
          }
          onRetry={notFound ? undefined : refetch}
        />
      </div>
    );
  }

  if (isLoading || analytics === null) {
    return <SkeletonPanel rows={5} />;
  }

  const reasons = [...analytics.failureReasons.entries()].sort((a, b) => b[1] - a[1]);
  const reasonTotal = reasons.reduce((total, [, count]) => total + count, 0);

  return (
    <div className="mx-auto flex w-full max-w-[900px] flex-col gap-6">
      <header className="flex flex-col gap-3">
        {backLink}

        <h1 className="font-display text-text min-w-0 text-[20px] leading-tight font-semibold break-all">
          {endpoint?.url ?? shortId(endpointId)}
        </h1>

        <p className="text-faint font-mono text-[12px]">
          {shortId(endpointId)} · server-computed rollup · last failure{" "}
          {analytics.lastFailure === null ? "never" : <TimeAgo value={analytics.lastFailure} />}
        </p>
      </header>

      <StatTileRow>
        <StatTile
          label="Success rate"
          value={`${analytics.successRate.toFixed(1)}%`}
          status="success"
        />
        <StatTile label="Total attempts" value={formatCount(analytics.totalDeliveries)} />
        <StatTile label="p50 latency" value={formatLatency(analytics.p50LatencyMs)} />
        <StatTile label="p95 latency" value={formatLatency(analytics.p95LatencyMs)} />
      </StatTileRow>

      <Panel
        as="section"
        aria-label="Failure reasons"
        header="Failure reasons"
        bodyClassName="p-0"
        footer="Reasons cover the last 24 hours only — the sealed daily rollups carry no reason detail."
      >
        <Table caption="Failure reasons over the last 24 hours" density="dense">
          <TableHead>
            <TableRow>
              <TableHeaderCell>Reason</TableHeaderCell>
              <TableHeaderCell numeric>Count</TableHeaderCell>
              <TableHeaderCell numeric>Share</TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody columnCount={3} empty="No failures in the last 24 hours.">
            {reasons.map(([reason, count]) => (
              <TableRow key={reason}>
                <TableCell className="font-mono text-[13px]">{reason}</TableCell>
                <TableCell numeric>{formatCount(count)}</TableCell>
                <TableCell numeric>
                  {reasonTotal === 0 ? "—" : `${((count / reasonTotal) * 100).toFixed(1)}%`}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Panel>
    </div>
  );
}
