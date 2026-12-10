import { cn } from "@/lib/utils/cn";

/**
 * A formatted number whose digits roll into place when it changes.
 *
 * Each digit is a 0–9 strip parked by `translateY(-n × 10%)`; changing the
 * value changes the transform and the CSS transition in `globals.css` does the
 * rest — no JS per frame, and under reduced motion the transition simply is
 * not there, so the value changes in place.
 *
 * Digits are keyed from the *right*, so 999 → 1,000 adds a column on the left
 * instead of re-mounting the ones already showing (which would snap, not roll).
 *
 * The strip is one text node ("0\n1\n…9") rather than ten elements: it keeps
 * the DOM small, and it keeps a bare digit from matching a text query on its
 * own. Assistive tech hears the formatted value once, from the hidden copy.
 *
 * A value with no digits at all ("—" for a measurement nobody took) renders as
 * plain text: there is nothing to roll.
 */

const STRIP = "0\n1\n2\n3\n4\n5\n6\n7\n8\n9";

export interface RollingNumberProps {
  /** Already formatted — "12,840", "97.5%", "812ms". */
  value: string;
  className?: string;
}

export function RollingNumber({ value, className }: RollingNumberProps) {
  if (!/\d/.test(value)) return <span className={className}>{value}</span>;

  const chars = value.split("");
  return (
    <span className={className}>
      <span className="sr-only">{value}</span>
      <span aria-hidden="true" className="hf-roll">
        {chars.map((char, index) => {
          const key = chars.length - index;
          return /\d/.test(char) ? (
            <span key={key} className="hf-roll-digit">
              <span
                className="hf-roll-strip"
                style={{ transform: `translateY(${-Number(char) * 10}%)` }}
              >
                {STRIP}
              </span>
            </span>
          ) : (
            <span key={`${key}${char}`} className={cn(char === " " && "w-[0.3em]")}>
              {char}
            </span>
          );
        })}
      </span>
    </span>
  );
}
