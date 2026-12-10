"use client";

import { useRef, useState, type KeyboardEvent } from "react";

import { TIME_RANGE_PRESETS, type TimeRange, type TimeRangePreset } from "@/lib/domain/time-range";
import { cn } from "@/lib/utils/cn";

import { Button, SM_TARGET } from "./button";
import { Field } from "./field";
import { Input } from "./input";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";

/**
 * The analytics window control: three preset segments plus a custom-bounds
 * popover. Controlled and URL-ignorant — `useTimeRange` owns where the value
 * lives; this only knows how to offer the next one.
 *
 * The presets are a hand-rolled `role="radiogroup"` rather than Radix Tabs or
 * a dependency we do not have: tabs *show a panel*, but these segments *pick a
 * value* — a radio's contract — and the WAI-ARIA radio pattern (selection
 * follows focus, arrows wrap, roving tabindex) is a dozen lines against a
 * fixed three-item list. "Custom" sits beside the group instead of inside it
 * because activating it opens a dialog rather than picking a value, and
 * arrow-keying through radios must never pop surfaces open in passing.
 */

/** Same skin as the segmented Tabs variant, so the two controls read as one family. */
const SEGMENT = cn(
  "relative inline-flex h-8 cursor-pointer items-center justify-center rounded-md px-3",
  "text-muted hover:text-text text-[13px] font-semibold whitespace-nowrap transition-colors",
  // 38px pill, 44px target — the same pseudo-element trick the small Button uses.
  SM_TARGET,
);

const SEGMENT_ACTIVE = "bg-panel text-text shadow-[0_1px_2px_rgba(0,0,0,0.25)]";

const PRESET_LABEL: Record<Exclude<TimeRangePreset, "custom">, string> = {
  "1h": "1h",
  "24h": "24h",
  "7d": "7d",
};

/** For the active custom segment's label; module-level for the usual hydration reason. */
const CUSTOM_DATE = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });

const BARE_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Seed a `<input type="date">` from whatever the range holds — a bare date this
 * picker produced, or a full instant a shared link carried in.
 */
function toDraftDate(value: string | null): string {
  if (value === null) return "";
  if (BARE_DATE.test(value)) return value;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? "" : parsed.toISOString().slice(0, 10);
}

export interface TimeRangePickerProps {
  value: TimeRange;
  onChange(next: TimeRange): void;
  className?: string;
}

export function TimeRangePicker({ value, onChange, className }: TimeRangePickerProps) {
  const radioRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const [customOpen, setCustomOpen] = useState(false);
  const [draftSince, setDraftSince] = useState("");
  const [draftUntil, setDraftUntil] = useState("");

  const checkedIndex = TIME_RANGE_PRESETS.findIndex((preset) => preset === value.preset);

  const select = (preset: Exclude<TimeRangePreset, "custom">) =>
    onChange({ preset, since: null, until: null });

  /**
   * The WAI-ARIA radio pattern: arrows move focus *and* selection, wrapping at
   * either end. Selection-follows-focus is why "Custom" lives outside this
   * group — a popover opening because focus passed through would be a trap.
   */
  const onRadioKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const delta =
      event.key === "ArrowRight" || event.key === "ArrowDown"
        ? 1
        : event.key === "ArrowLeft" || event.key === "ArrowUp"
          ? -1
          : 0;
    if (delta === 0) return;

    event.preventDefault();
    const next = (index + delta + TIME_RANGE_PRESETS.length) % TIME_RANGE_PRESETS.length;
    const preset = TIME_RANGE_PRESETS[next];
    if (preset !== undefined) select(preset);
    radioRefs.current[next]?.focus();
  };

  // Strictly before, not "not after": `readTimeRange` rejects `since >= until`,
  // so offering an Apply that produced a range the reader would drop back to
  // the default is offering a lie.
  const draftValid =
    draftSince !== "" && draftUntil !== "" && Date.parse(draftSince) < Date.parse(draftUntil);
  const draftInvalid = draftSince !== "" && draftUntil !== "" && !draftValid;

  const customActive = value.preset === "custom";
  // `T00:00:00` pins the bare date to *local* midnight before formatting — a
  // bare date fed to `new Date` alone is UTC midnight, which renders as the
  // previous day for anyone west of Greenwich.
  const labelDate = (bound: string | null) =>
    CUSTOM_DATE.format(new Date(`${toDraftDate(bound)}T00:00:00`));
  const customLabel =
    customActive && value.since !== null && value.until !== null
      ? `${labelDate(value.since)} – ${labelDate(value.until)}`
      : "Custom…";

  return (
    <div
      className={cn(
        "inline-flex items-center gap-[3px] self-start rounded-lg p-[3px]",
        "bg-[color-mix(in_srgb,var(--hairline)_55%,transparent)]",
        className,
      )}
    >
      {/* `contents`, so the radios and the custom trigger share one pill row
          while the radiogroup still wraps exactly the radios and nothing else. */}
      <div role="radiogroup" aria-label="Time range" className="contents">
        {TIME_RANGE_PRESETS.map((preset, index) => {
          const checked = value.preset === preset;
          return (
            <button
              key={preset}
              ref={(element) => {
                radioRefs.current[index] = element;
              }}
              type="button"
              role="radio"
              aria-checked={checked}
              // Roving tabindex; with a custom range active no radio is checked,
              // so the first one takes the tab stop.
              tabIndex={checked || (checkedIndex === -1 && index === 0) ? 0 : -1}
              onClick={() => select(preset)}
              onKeyDown={(event) => onRadioKeyDown(event, index)}
              className={cn(SEGMENT, checked && SEGMENT_ACTIVE)}
            >
              {PRESET_LABEL[preset]}
            </button>
          );
        })}
      </div>

      <Popover
        open={customOpen}
        onOpenChange={(open) => {
          setCustomOpen(open);
          // Seeded on open rather than mirrored continuously: while the popover
          // is closed the drafts are dead state, and while it is open the user
          // owns them.
          if (open) {
            setDraftSince(toDraftDate(value.since));
            setDraftUntil(toDraftDate(value.until));
          }
        }}
      >
        <PopoverTrigger className={cn(SEGMENT, customActive && SEGMENT_ACTIVE)}>
          {customLabel}
        </PopoverTrigger>
        <PopoverContent aria-label="Custom time range" align="end" className="w-64">
          <form
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (!draftValid) return;
              onChange({ preset: "custom", since: draftSince, until: draftUntil });
              setCustomOpen(false);
            }}
          >
            <Field label="From">
              {(control) => (
                <Input
                  {...control}
                  type="date"
                  value={draftSince}
                  onChange={(event) => setDraftSince(event.target.value)}
                />
              )}
            </Field>
            <Field label="To" error={draftInvalid ? "Must be after the start date." : undefined}>
              {(control) => (
                <Input
                  {...control}
                  type="date"
                  value={draftUntil}
                  onChange={(event) => setDraftUntil(event.target.value)}
                />
              )}
            </Field>
            <Button type="submit" size="sm" disabled={!draftValid}>
              Apply range
            </Button>
          </form>
        </PopoverContent>
      </Popover>
    </div>
  );
}
