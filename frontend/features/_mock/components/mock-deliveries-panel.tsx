"use client";

import { EmptyState } from "@/components/ui/empty-state";
import { Panel } from "@/components/ui/panel";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusPill } from "@/components/ui/status-pill";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from "@/components/ui/table";

import { useMockDeliveries } from "../hooks/use-mock-deliveries";

/**
 * TEMPORARY SCAFFOLDING — part of the `features/_mock` slice, deleted in Phase 2.
 * See `../hooks/use-mock-deliveries` for what it is proving.
 */

const COLUMNS = ["Delivery", "Endpoint", "State", "Attempts", "Last status"] as const;

/** Placeholder rows while the request is in flight — enough to hint at a list. */
const SKELETON_ROWS = 3;

/** A uuid is unscannable at full length; the prefix is what an operator matches on. */
function shortId(id: string): string {
  return id.slice(0, 8);
}

export function MockDeliveriesPanel() {
  const { deliveries, isLoading, errorMessage } = useMockDeliveries();

  return (
    <Panel
      as="section"
      aria-label="Mock deliveries"
      header="Deliveries"
      // The skeletons are hidden from assistive tech, so the region that owns
      // them is what announces the wait.
      aria-busy={isLoading || undefined}
      bodyClassName="p-0"
    >
      {/* The panel already draws the border and the corners; a second set from
          the table would double the hairline. */}
      <Table caption="Mock deliveries served by MSW fixtures" className="rounded-none border-0">
        <TableHead>
          <TableRow>
            {COLUMNS.map((column) => (
              <TableHeaderCell
                key={column}
                numeric={column === "Attempts" || column === "Last status"}
              >
                {column}
              </TableHeaderCell>
            ))}
          </TableRow>
        </TableHead>

        <TableBody
          columnCount={COLUMNS.length}
          empty={
            errorMessage ? (
              <EmptyState title="Deliveries could not be loaded" description={errorMessage} />
            ) : (
              <EmptyState
                title="No deliveries yet"
                description="Send a test event and the first attempt will land here."
              />
            )
          }
        >
          {isLoading
            ? Array.from({ length: SKELETON_ROWS }, (_, index) => (
                <TableRow key={index}>
                  {COLUMNS.map((column) => (
                    <TableCell key={column}>
                      <Skeleton />
                    </TableCell>
                  ))}
                </TableRow>
              ))
            : deliveries.map((delivery) => (
                <TableRow key={delivery.id}>
                  <TableCell className="font-mono text-[13px]" title={delivery.id}>
                    {shortId(delivery.id)}
                  </TableCell>
                  <TableCell className="text-muted font-mono text-[13px]">
                    {shortId(delivery.endpointId)}
                  </TableCell>
                  <TableCell>
                    <StatusPill state={delivery.state} />
                  </TableCell>
                  <TableCell numeric>{delivery.attemptCount}</TableCell>
                  <TableCell numeric>{delivery.lastHttpStatus ?? "—"}</TableCell>
                </TableRow>
              ))}
        </TableBody>
      </Table>
    </Panel>
  );
}
