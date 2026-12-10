"use client";

import { useState } from "react";

import { isBareDate } from "@/lib/domain/audit-filters";
import { cn } from "@/lib/utils/cn";

import { Button, SM_TARGET } from "./button";
import { Field } from "./field";
import { Input } from "./input";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";

/**
 * A from/to date pair for filter bars — the custom-bounds half of
 * `TimeRangePicker`, extracted, because the audit ledger wants a window without
 * wanting the preset segments: "the last hour" is an analytics question, and a
 * ledger question is "what happened between these two days".
 *
 * Controlled and URL-ignorant, like its sibling: the caller owns where the value
 * lives (in practice a URL codec), and this only knows how to offer the next
 * one. The bounds travel as bare `YYYY-MM-DD` strings — exactly what a
 * `<input type="date">` produces — and the codec owns turning them into
 * instants, because "which midnight is that" is a request-shaping question that
 * does not belong beside an input.
 */

/** The same skin as the time-range segments, so the two pickers read as one family. */
const SEGMENT = cn(
  "relative inline-flex h-8 cursor-pointer items-center justify-center rounded-md px-3",
  "text-muted hover:text-text text-[13px] font-semibold whitespace-nowrap transition-colors",
  // 38px pill, 44px target — the same pseudo-element trick the small Button uses.
  SM_TARGET,
);

const SEGMENT_ACTIVE = "bg-panel text-text shadow-[0_1px_2px_rgba(0,0,0,0.25)]";

/** For the trigger's label; module-level for the usual hydration reason. */
const RANGE_DATE = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });

const BARE_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Seed a `<input type="date">` from whatever the value holds — the bare date
 * this picker produced, or a full instant an old link carried in.
 */
function toDraftDate(value: string | null): string {
  if (value === null) return "";
  if (BARE_DATE.test(value)) return value;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? "" : parsed.toISOString().slice(0, 10);
}

/**
 * `T00:00:00` pins the bare date to *local* midnight before formatting — a bare
 * date fed to `new Date` alone is UTC midnight, which renders as the previous
 * day for anyone west of Greenwich.
 */
function labelDate(bound: string): string {
  return RANGE_DATE.format(new Date(`${toDraftDate(bound)}T00:00:00`));
}

export interface DateRangeValue {
  readonly from: string | null;
  readonly to: string | null;
}

export interface DateRangePickerProps {
  value: DateRangeValue;
  onChange(next: DateRangeValue): void;
  /** Names the popover for assistive tech; the trigger's name is the value itself. */
  label?: string;
  className?: string;
}

export function DateRangePicker({
  value,
  onChange,
  label = "Date range",
  className,
}: DateRangePickerProps) {
  const [open, setOpen] = useState(false);
  const [draftFrom, setDraftFrom] = useState("");
  const [draftTo, setDraftTo] = useState("");

  /**
   * Two gates, both about not offering an Apply that lies.
   *
   * Each bound must be a day the URL codec will accept, checked with the
   * codec's own `isBareDate`: a `<input type="date">` happily emits years
   * 0001–0099, which `readAuditFilters` silently drops — so an Apply here
   * would write a filter that vanished on the next read, with no feedback.
   *
   * The pair must not be inverted — an inverted pair can only ever produce an
   * empty list. `<=`, not strictly-before: the codec widens `to` to the
   * *exclusive* next-day midnight, so `from === to` is the legitimate one-day
   * window, not an empty one. Either bound alone is a legitimate open-ended
   * window, so only the both-set case can be inverted.
   */
  const fromInvalid = draftFrom !== "" && !isBareDate(draftFrom);
  const toInvalid = draftTo !== "" && !isBareDate(draftTo);
  const bothSet = draftFrom !== "" && draftTo !== "";
  const ordered = !bothSet || Date.parse(draftFrom) <= Date.parse(draftTo);
  const draftValid = !fromInvalid && !toInvalid && ordered;
  const draftInverted = bothSet && !fromInvalid && !toInvalid && !ordered;

  const active = value.from !== null || value.to !== null;
  const triggerLabel =
    value.from !== null && value.to !== null
      ? `${labelDate(value.from)} – ${labelDate(value.to)}`
      : value.from !== null
        ? `From ${labelDate(value.from)}`
        : value.to !== null
          ? `Until ${labelDate(value.to)}`
          : "All time";

  return (
    <div
      className={cn(
        "inline-flex items-center gap-[3px] self-start rounded-lg p-[3px]",
        "bg-[color-mix(in_srgb,var(--hairline)_55%,transparent)]",
        className,
      )}
    >
      <Popover
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          // Seeded on open rather than mirrored continuously: while the popover
          // is closed the drafts are dead state, and while it is open the user
          // owns them.
          if (next) {
            setDraftFrom(toDraftDate(value.from));
            setDraftTo(toDraftDate(value.to));
          }
        }}
      >
        <PopoverTrigger className={cn(SEGMENT, active && SEGMENT_ACTIVE)}>
          {triggerLabel}
        </PopoverTrigger>
        {/* An explicit name rather than the borrowed trigger label: the trigger
            reads "All time" or a date pair, and a dialog named after its own
            current value is a dialog whose name changes under the reader. */}
        <PopoverContent aria-label={label} align="end" className="w-64">
          <form
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (!draftValid) return;
              onChange({
                from: draftFrom === "" ? null : draftFrom,
                to: draftTo === "" ? null : draftTo,
              });
              setOpen(false);
            }}
          >
            <Field label="From" error={fromInvalid ? "Use a four-digit year." : undefined}>
              {(control) => (
                <Input
                  {...control}
                  type="date"
                  value={draftFrom}
                  onChange={(event) => setDraftFrom(event.target.value)}
                />
              )}
            </Field>
            <Field
              label="To"
              error={
                toInvalid
                  ? "Use a four-digit year."
                  : draftInverted
                    ? "Can't be before the start date."
                    : undefined
              }
            >
              {(control) => (
                <Input
                  {...control}
                  type="date"
                  value={draftTo}
                  onChange={(event) => setDraftTo(event.target.value)}
                />
              )}
            </Field>

            <div className="flex items-center justify-between gap-2">
              {/* Clearing is a decision, not a submission — a plain button that
                  answers "both bounds gone" without passing the validity gate. */}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  onChange({ from: null, to: null });
                  setOpen(false);
                }}
              >
                Clear
              </Button>
              <Button type="submit" size="sm" disabled={!draftValid}>
                Apply range
              </Button>
            </div>
          </form>
        </PopoverContent>
      </Popover>
    </div>
  );
}
