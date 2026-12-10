import { reveal } from "./motion";

export interface SectionHeadingProps {
  /** Editorial section number ("01"); omitted on pages without a sequence. */
  number?: string;
  eyebrow: string;
  children: React.ReactNode;
}

export function SectionHeading({ number, eyebrow, children }: SectionHeadingProps) {
  return (
    <div data-reveal style={reveal(0)} className="mb-10 flex flex-col gap-2.5">
      {/* 12px accent-on-ink is the small-text case, so it takes `--accent-text`
          rather than the fill accent. The short rule between number and
          eyebrow draws itself in as the heading arrives (`.hf-rule-reveal`). */}
      <span className="text-accent-text flex items-center gap-3 font-mono text-xs tracking-[0.16em]">
        {number ? <span className="tabular-nums">{number}</span> : null}
        <span aria-hidden="true" className="hf-rule hf-rule-reveal w-10 shrink-0" />
        {eyebrow}
      </span>
      <h2 className="font-display text-[clamp(28px,3.6vw,42px)] font-semibold tracking-[-0.02em]">
        {children}
      </h2>
    </div>
  );
}
