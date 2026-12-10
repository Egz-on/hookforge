/**
 * The console's number and time formatting, in one place and with one locale.
 *
 * `"en-US"` is pinned rather than left to the runtime, and that is a hydration
 * requirement before it is a style choice: `Intl` with an implicit locale reads
 * the *server's* on the first render and the *browser's* on the second, so a
 * number formatted with a thin space in Node and a comma in Chrome is a
 * hydration mismatch on every list that shows one. (The wire board already pins
 * it, for the same reason.)
 *
 * Every function here takes the clock it needs rather than reading one. A helper
 * that called `Date.now()` would be an impure function called during render —
 * the value would change between two renders with nothing to explain it, which
 * is the rule `react-hooks/purity` enforces and the bug it names.
 */

const LOCALE = "en-US";

const INTEGER = new Intl.NumberFormat(LOCALE);

const RELATIVE = new Intl.RelativeTimeFormat(LOCALE, { numeric: "auto" });

const DATE_TIME = new Intl.DateTimeFormat(LOCALE, {
  dateStyle: "medium",
  timeStyle: "medium",
});

/** Largest unit first: the loop takes the first threshold the gap clears. */
const UNITS: ReadonlyArray<[Intl.RelativeTimeFormatUnit, number]> = [
  ["year", 365 * 24 * 60 * 60_000],
  ["month", 30 * 24 * 60 * 60_000],
  ["day", 24 * 60 * 60_000],
  ["hour", 60 * 60_000],
  ["minute", 60_000],
  ["second", 1000],
];

/**
 * "3 minutes ago", "in 42 seconds". `numeric: "auto"` is what turns the
 * one-unit cases into "yesterday" and "now" rather than "1 day ago".
 */
export function formatRelativeTime(value: Date, now: number): string {
  const deltaMs = value.getTime() - now;

  for (const [unit, size] of UNITS) {
    if (Math.abs(deltaMs) >= size) {
      return RELATIVE.format(Math.round(deltaMs / size), unit);
    }
  }

  // Under a second in either direction. `0, "second"` is "now" under
  // `numeric: "auto"`, which is more useful than "in 0 seconds".
  return RELATIVE.format(0, "second");
}

/** The absolute instant, for a `title` beside a relative one. */
export function formatDateTime(value: Date): string {
  return DATE_TIME.format(value);
}

/**
 * Latency, in the unit that keeps a column scannable.
 *
 * Milliseconds up to ten seconds and seconds beyond it: an attempt that took
 * `9987ms` is legible, one that took `128400ms` is a number nobody parses at a
 * glance. `null` renders as an em dash rather than as `0ms` — a measurement
 * nobody took is not a measurement of zero, and that distinction is the whole
 * point of the field being nullable in the contract.
 */
export function formatLatency(ms: number | null): string {
  if (ms === null) return "—";
  if (ms < 10_000) return `${INTEGER.format(ms)}ms`;

  return `${(ms / 1000).toFixed(1)}s`;
}

/** An HTTP status, or an em dash when the attempt never got one (a timeout). */
export function formatHttpStatus(status: number | null): string {
  return status === null ? "—" : String(status);
}

export function formatCount(value: number): string {
  return INTEGER.format(value);
}

/**
 * A UUID, shortened for a table cell.
 *
 * The first segment only — eight hex characters, which is enough to tell two
 * rows apart by eye and short enough not to push a column off a laptop screen.
 * Never used as an identifier: every link and every request carries the whole
 * thing, and this is what gets rendered next to it.
 */
export function shortId(id: string): string {
  return id.split("-")[0] ?? id;
}
