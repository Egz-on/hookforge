import type { Metadata } from "next";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Panel } from "@/components/ui/panel";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { StatusPill } from "@/components/ui/status-pill";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { MockDeliveriesPanel } from "@/features/_mock/components/mock-deliveries-panel";
import { ThemeToggle } from "@/features/theme/components/theme-toggle";
import type { DeliveryState } from "@/lib/domain/types";

import { FieldDemo } from "./field-demo";
import { ToastDemo } from "./toast-demo";

/**
 * The primitives lab: every component in `components/ui` in every variant, on
 * one route, so a token change can be eyeballed across the whole system in both
 * themes at once. It is also what the CI axe sweep points at — a violation in a
 * primitive shows up here whether or not any product page uses it yet.
 *
 * Deliberately not `/`: that route is the marketing landing page. This is a
 * development surface and carries `noindex` accordingly.
 */
export const metadata: Metadata = {
  title: "Primitives lab",
  robots: { index: false, follow: false },
};

const BUTTON_VARIANTS = ["primary", "secondary", "ghost", "danger"] as const;
const BUTTON_SIZES = ["sm", "md", "lg"] as const;
const STATES: DeliveryState[] = ["success", "pending", "retrying", "failed", "dead_letter"];

interface DemoRow {
  id: string;
  event: string;
  state: DeliveryState;
  attempts: number;
  status: number | null;
}

/** Hand-written, not fixtures: the table is presentational, so it proves nothing about the pipeline. */
const ROWS: DemoRow[] = [
  { id: "d_8f21ac", event: "invoice.paid", state: "success", attempts: 1, status: 204 },
  { id: "d_5c0b7e", event: "user.created", state: "pending", attempts: 0, status: null },
  { id: "d_1a94d3", event: "invoice.paid", state: "retrying", attempts: 3, status: 502 },
  { id: "d_77e2b0", event: "order.refunded", state: "failed", attempts: 8, status: 500 },
];

/** One `h2` per section, each naming its own region — the outline is the nav. */
function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={`${id}-heading`} className="flex flex-col gap-5">
      <h2
        id={`${id}-heading`}
        className="font-display text-text text-[20px] font-semibold tracking-[-0.01em]"
      >
        {title}
      </h2>
      {children}
    </section>
  );
}

function Legend({ children }: { children: ReactNode }) {
  return <p className="text-faint font-mono text-[11px] tracking-[0.12em] uppercase">{children}</p>;
}

function ArrowIcon() {
  return (
    <svg
      viewBox="0 0 16 16"
      className="size-4"
      fill="none"
      stroke="currentColor"
      aria-hidden="true"
    >
      <path
        d="M3 8h10M9 4l4 4-4 4"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export default function LabPage() {
  return (
    <main className="mx-auto flex w-full max-w-[1100px] flex-col gap-16 px-4 py-16 sm:px-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-2.5">
          <span className="text-accent-text font-mono text-[12px] tracking-[0.16em]">
            SIGNAL ROOM
          </span>
          <h1 className="font-display text-text text-[clamp(28px,4vw,38px)] font-semibold tracking-[-0.02em]">
            Primitives lab
          </h1>
          <p className="text-muted max-w-[58ch] text-[15px] leading-relaxed">
            Every design-system primitive, every variant, both themes. The deliveries panel at the
            bottom is served by MSW fixtures, so it renders with no backend running.
          </p>
        </div>
        <ThemeToggle />
      </header>

      <Section id="buttons" title="Button">
        <div className="flex flex-col gap-5">
          {BUTTON_SIZES.map((size) => (
            <div key={size} className="flex flex-col gap-2.5">
              <Legend>{size}</Legend>
              <div className="flex flex-wrap items-center gap-2.5">
                {BUTTON_VARIANTS.map((variant) => (
                  <Button key={variant} variant={variant} size={size}>
                    {variant}
                  </Button>
                ))}
              </div>
            </div>
          ))}

          <div className="flex flex-col gap-2.5">
            <Legend>states and icon slots</Legend>
            <div className="flex flex-wrap items-center gap-2.5">
              <Button loading>Sending</Button>
              <Button disabled>Disabled</Button>
              <Button variant="ghost" leadingIcon={<ArrowIcon />}>
                Leading icon
              </Button>
              <Button variant="secondary" trailingIcon={<ArrowIcon />}>
                Trailing icon
              </Button>
            </div>
          </div>
        </div>
      </Section>

      <Section id="surfaces" title="Panel">
        <div className="grid gap-5 sm:grid-cols-2">
          <Panel header="Panel surface" footer="Sits directly on the ink.">
            <p className="text-muted text-[14px] leading-relaxed">
              The console&rsquo;s default ground: hairline border, no shadow.
            </p>
          </Panel>
          <Panel variant="raised" header="Raised surface" footer="Sits on a panel.">
            <p className="text-muted text-[14px] leading-relaxed">
              The only variant that earns a shadow — depth is a pair, not a colour.
            </p>
          </Panel>
        </div>
      </Section>

      <Section id="fields" title="Field, Label and Input">
        <FieldDemo />
      </Section>

      <Section id="status" title="StatusPill">
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2.5">
            <Legend>md</Legend>
            {STATES.map((state) => (
              <StatusPill key={state} state={state} />
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <Legend>sm</Legend>
            {STATES.map((state) => (
              <StatusPill key={state} state={state} size="sm" />
            ))}
            <StatusPill state="retrying" size="sm">
              BACKOFF
            </StatusPill>
          </div>
        </div>
      </Section>

      <Section id="tables" title="Table">
        <div className="flex flex-col gap-5">
          <Table caption="Recent deliveries, comfortable density" captionVisible>
            <TableHead>
              <TableRow>
                <TableHeaderCell>Delivery</TableHeaderCell>
                <TableHeaderCell>Event</TableHeaderCell>
                <TableHeaderCell>State</TableHeaderCell>
                <TableHeaderCell numeric>Attempts</TableHeaderCell>
                <TableHeaderCell numeric>Last status</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody columnCount={5}>
              {ROWS.map((row) => (
                <TableRow key={row.id}>
                  <TableCell className="font-mono text-[13px]">{row.id}</TableCell>
                  <TableCell className="text-muted">{row.event}</TableCell>
                  <TableCell>
                    <StatusPill state={row.state} />
                  </TableCell>
                  <TableCell numeric>{row.attempts}</TableCell>
                  <TableCell numeric>{row.status ?? "—"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>

          <Table caption="Recent deliveries, dense density" captionVisible density="dense">
            <TableHead>
              <TableRow>
                <TableHeaderCell>Delivery</TableHeaderCell>
                <TableHeaderCell>Event</TableHeaderCell>
                <TableHeaderCell numeric>Attempts</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody columnCount={3}>
              {ROWS.map((row) => (
                <TableRow key={row.id}>
                  <TableCell className="font-mono text-[13px]">{row.id}</TableCell>
                  <TableCell className="text-muted">{row.event}</TableCell>
                  <TableCell numeric>{row.attempts}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>

          <Table caption="A table with no rows" captionVisible>
            <TableHead>
              <TableRow>
                <TableHeaderCell>Delivery</TableHeaderCell>
                <TableHeaderCell>Event</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody
              columnCount={2}
              empty={
                <EmptyState
                  title="No deliveries yet"
                  description="Send a test event and the first attempt will land here."
                />
              }
            >
              {[]}
            </TableBody>
          </Table>
        </div>
      </Section>

      <Section id="tabs" title="Tabs">
        <div className="grid gap-6 sm:grid-cols-2">
          <Tabs defaultValue="overview">
            <TabsList aria-label="Line tabs">
              <TabsTrigger value="overview">Overview</TabsTrigger>
              <TabsTrigger value="attempts">Attempts</TabsTrigger>
              <TabsTrigger value="payload" disabled>
                Payload
              </TabsTrigger>
            </TabsList>
            <TabsContent value="overview">
              Arrow keys move between tabs; Home and End jump.
            </TabsContent>
            <TabsContent value="attempts">Eight attempts, last one 24 minutes ago.</TabsContent>
            <TabsContent value="payload">
              Disabled triggers are skipped by the roving focus.
            </TabsContent>
          </Tabs>

          <Tabs defaultValue="live" variant="segmented">
            <TabsList aria-label="Segmented tabs">
              <TabsTrigger value="live">Live</TabsTrigger>
              <TabsTrigger value="hour">1h</TabsTrigger>
              <TabsTrigger value="day">24h</TabsTrigger>
            </TabsList>
            <TabsContent value="live">Streaming every attempt as it lands.</TabsContent>
            <TabsContent value="hour">The last sixty minutes of traffic.</TabsContent>
            <TabsContent value="day">A full day, bucketed by the minute.</TabsContent>
          </Tabs>
        </div>
      </Section>

      <Section id="overlays" title="Dialog, Popover and Toast">
        <div className="flex flex-col gap-5">
          <div className="flex flex-col gap-2.5">
            <Legend>dialog</Legend>
            <div className="flex flex-wrap gap-2.5">
              {(["sm", "md", "lg"] as const).map((size) => (
                <Dialog key={size}>
                  <DialogTrigger asChild>
                    <Button variant="ghost">Open {size} dialog</Button>
                  </DialogTrigger>
                  <DialogContent
                    size={size}
                    title="Rotate signing secret"
                    description="The previous secret keeps verifying for 24 hours, so a deploy can lag the rotation."
                    footer={
                      <>
                        <DialogClose asChild>
                          <Button variant="ghost">Cancel</Button>
                        </DialogClose>
                        <DialogClose asChild>
                          <Button variant="danger">Rotate</Button>
                        </DialogClose>
                      </>
                    }
                  >
                    <p className="text-muted text-[14px] leading-relaxed">
                      Focus is trapped here, Escape closes, and focus returns to the trigger.
                    </p>
                  </DialogContent>
                </Dialog>
              ))}

              <Dialog>
                <DialogTrigger asChild>
                  <Button variant="ghost">Open non-dismissable</Button>
                </DialogTrigger>
                <DialogContent
                  dismissable={false}
                  title="Confirm before continuing"
                  description="No close button, no Escape, no outside click — only the action below."
                  footer={
                    <DialogClose asChild>
                      <Button>Understood</Button>
                    </DialogClose>
                  }
                >
                  <p className="text-muted text-[14px] leading-relaxed">
                    Radix still owns the focus trap; only its dismiss events are cancelled.
                  </p>
                </DialogContent>
              </Dialog>
            </div>
          </div>

          <div className="flex flex-col gap-2.5">
            <Legend>popover</Legend>
            <div className="flex flex-wrap gap-2.5">
              <Popover>
                <PopoverTrigger asChild>
                  <Button variant="ghost">Filter deliveries</Button>
                </PopoverTrigger>
                <PopoverContent>
                  Anchored to the trigger, flips away from a viewport edge, and dismisses on Escape
                  or an outside click.
                </PopoverContent>
              </Popover>

              <Popover>
                <PopoverTrigger asChild>
                  <Button variant="ghost">Aligned end, no arrow</Button>
                </PopoverTrigger>
                <PopoverContent align="end" side="bottom" arrow={false}>
                  Placement is a prop; the surface sits on the raised token so it reads as floating
                  above the panel it was opened from.
                </PopoverContent>
              </Popover>
            </div>
          </div>

          <div className="flex flex-col gap-2.5">
            <Legend>toast</Legend>
            <ToastDemo />
          </div>
        </div>
      </Section>

      <Section id="feedback" title="Skeleton, Spinner and EmptyState">
        <div className="grid gap-5 sm:grid-cols-2">
          <Panel header="Skeleton">
            <div className="flex flex-col gap-4">
              <Skeleton lines={3} />
              <Skeleton variant="block" />
              <Skeleton variant="circle" />
            </div>
          </Panel>

          <Panel header="Spinner">
            <div className="text-accent-text flex items-center gap-5">
              <Spinner size="sm" label="Loading, small" />
              <Spinner size="md" label="Loading, medium" />
              <Spinner size="lg" label="Loading, large" />
            </div>
          </Panel>

          <Panel header="EmptyState" className="sm:col-span-2" bodyClassName="p-0">
            <EmptyState
              icon={<ArrowIcon />}
              title="No endpoints yet"
              description="Register the first URL Hookforge should deliver to, and its deliveries appear here."
              action={<Button>Add endpoint</Button>}
            />
          </Panel>
        </div>
      </Section>

      <Section id="pipeline" title="Mock data pipeline">
        <p className="text-muted max-w-[68ch] text-[14px] leading-relaxed">
          Fetcher → Zod at the edge → mapper → view-model → component. The rows below never touch a
          DTO field, and the request is answered by MSW rather than a network.
        </p>
        <MockDeliveriesPanel />
      </Section>
    </main>
  );
}
