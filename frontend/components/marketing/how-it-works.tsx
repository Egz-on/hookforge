import type { CSSProperties, ReactNode } from "react";

import { StatusPill } from "@/components/ui/status-pill";
import { STEPS } from "@/lib/marketing/content";

import { reveal } from "./motion";
import { SectionHeading } from "./section-heading";

/**
 * "How it works", as a pinned scroll story on desktop: the stage sticks while
 * the reader scrolls through a 300vh track, and that scroll *is* the timeline —
 * each step lights up in turn while the diagram beside it shows that step
 * happening to one real-shaped webhook (sign → retry on the real 1m/5m ladder →
 * 200 OK). All of it is CSS on the track's view timeline (`.hf-how*` in
 * globals.css).
 *
 * Everywhere that cannot or should not scrub — phones, reduced motion, browsers
 * without scroll-driven animation, no JS needed either way — the same markup
 * renders as the plain three-cell grid, and the purely illustrative diagram is
 * not shown at all.
 */
export function HowItWorks() {
  return (
    <section id="how" className="mx-auto max-w-[1200px] px-6 py-[72px]">
      <SectionHeading number="01" eyebrow="HOW IT WORKS">
        Three moves, every event.
      </SectionHeading>

      <div className="hf-how-track">
        <div className="hf-how-stage">
          {/* Base layout: the 1px "gap" is the grid's own background showing
              through — one hairline between cells, none doubled at the edges.
              The reveal sits on the list rather than on each cell, because
              `overflow-hidden` makes it a scroll container and a descendant's
              `view()` would resolve against it. */}
          <div className="relative">
            {/* Scroll progress through the three steps (enhanced layout only). */}
            <span aria-hidden="true" className="hf-how-progress" />
            <ol
              data-reveal
              style={reveal(0)}
              className="hf-how-steps border-hairline bg-hairline grid grid-cols-[repeat(auto-fit,minmax(260px,1fr))] gap-px overflow-hidden rounded-2xl border"
            >
              {STEPS.map((step, index) => (
                <li
                  key={step.number}
                  className="hf-how-step bg-panel flex flex-col gap-3.5 px-[26px] py-[30px]"
                  style={{ "--step": index } as CSSProperties}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-faint font-mono text-[13px] font-semibold">
                      {step.number}
                    </span>
                    <StatusPill state={step.pillState}>{step.pill}</StatusPill>
                  </div>
                  <h3 className="font-display text-[21px] font-semibold tracking-[-0.01em]">
                    {step.title}
                  </h3>
                  <p className="text-muted text-[15px] leading-[1.6] text-pretty">{step.body}</p>
                </li>
              ))}
            </ol>
          </div>

          <div aria-hidden="true" className="hf-how-diagram">
            <Frame step={0} label="POST /hooks/orders">
              <Code>
                <Line>{'{ "type": "order.paid",'}</Line>
                <Line>{'  "id": "evt_01JD4K…" }'}</Line>
              </Code>
              <Beat a="6%" b="14%">
                <div className="border-hairline mt-4 border-t pt-4 font-mono text-[12.5px] leading-[1.7]">
                  <span className="text-faint">X-Hookforge-Signature:</span>
                  <br />
                  <span className="text-text">t=1731489002,v1=</span>
                  <span className="text-accent-text">5f2c9e…a91b</span>
                </div>
              </Beat>
              <Stamp a="14%" b="22%" className="right-6 bottom-6">
                HMAC
                <br />
                SHA-256
              </Stamp>
            </Frame>

            <Frame step={1} label="Attempts · evt_01JD4K">
              <ul className="flex flex-col gap-2.5 font-mono text-[12.5px]">
                <Attempt
                  a="38%"
                  b="44%"
                  n="1"
                  tone="failed"
                  result="503"
                  note="Service Unavailable"
                />
                <Backoff a="43%" b="49%" wait="+1m" />
                <Attempt
                  a="48%"
                  b="54%"
                  n="2"
                  tone="failed"
                  result="timeout"
                  note="no response in 10s"
                />
                <Backoff a="53%" b="59%" wait="+5m" />
                <Attempt a="58%" b="64%" n="3" tone="success" result="200" note="OK · 143ms" />
              </ul>
            </Frame>

            <Frame step={2} label="Delivery log">
              <ul className="flex flex-col gap-2 font-mono text-[12.5px]">
                <Log a="70%" b="76%" status="200" endpoint="/hooks/orders" ms="143ms" />
                <Log a="74%" b="80%" status="200" endpoint="/hooks/payments" ms="88ms" />
                <Log a="78%" b="84%" status="200" endpoint="/hooks/users" ms="61ms" />
              </ul>
              <Stamp a="84%" b="92%" className="right-6 bottom-6">
                200
                <br />
                OK
              </Stamp>
            </Frame>
          </div>
        </div>
      </div>
    </section>
  );
}

/* ── Diagram pieces. Decorative (the whole diagram is aria-hidden); the step
   list beside it carries the meaning. ───────────────────────────────────── */

function Frame({ step, label, children }: { step: number; label: string; children: ReactNode }) {
  return (
    <div
      className="hf-how-frame border-hairline bg-panel shadow-panel flex flex-col overflow-hidden rounded-[18px] border"
      style={{ "--step": step } as CSSProperties}
    >
      <div className="border-hairline text-faint flex items-center gap-2 border-b px-5 py-3 font-mono text-[11px] tracking-[0.12em]">
        <span className="bg-accent size-1.5 rounded-full" />
        {label.toUpperCase()}
      </div>
      <div className="relative flex-1 p-6">{children}</div>
    </div>
  );
}

function beat(a: string, b: string): CSSProperties {
  return { "--beat-a": a, "--beat-b": b } as CSSProperties;
}

function Beat({ a, b, children }: { a: string; b: string; children: ReactNode }) {
  return (
    <div className="hf-how-beat" style={beat(a, b)}>
      {children}
    </div>
  );
}

function Code({ children }: { children: ReactNode }) {
  return <div className="text-text font-mono text-[13px] leading-[1.8]">{children}</div>;
}

function Line({ children }: { children: ReactNode }) {
  return <div className="whitespace-pre">{children}</div>;
}

function Stamp({
  a,
  b,
  className,
  children,
}: {
  a: string;
  b: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={`hf-stamp absolute ${className ?? ""}`}>
      <div
        className="hf-how-stamp border-accent text-accent-text grid size-[84px] place-items-center rounded-full border-2 text-center font-mono text-[11px] leading-[1.25] font-bold tracking-[0.08em]"
        style={beat(a, b)}
      >
        <span>{children}</span>
      </div>
    </div>
  );
}

function Attempt({
  a,
  b,
  n,
  tone,
  result,
  note,
}: {
  a: string;
  b: string;
  n: string;
  tone: "failed" | "success";
  result: string;
  note: string;
}) {
  return (
    <li
      className="hf-how-beat border-hairline bg-raised flex items-center gap-3 rounded-[10px] border px-3.5 py-2.5"
      style={beat(a, b)}
    >
      <span className="text-faint">#{n}</span>
      <span className={tone === "failed" ? "text-failed-text" : "text-success-text"}>{result}</span>
      <span className="text-muted ml-auto">{note}</span>
    </li>
  );
}

function Backoff({ a, b, wait }: { a: string; b: string; wait: string }) {
  return (
    <li className="hf-how-beat text-retrying-text flex items-center gap-2 pl-6" style={beat(a, b)}>
      <span aria-hidden="true">↻</span>
      backoff {wait}
    </li>
  );
}

function Log({
  a,
  b,
  status,
  endpoint,
  ms,
}: {
  a: string;
  b: string;
  status: string;
  endpoint: string;
  ms: string;
}) {
  return (
    <li
      className="hf-how-beat border-hairline flex items-center gap-3 border-b pb-2"
      style={beat(a, b)}
    >
      <span className="text-success-text">{status}</span>
      <span className="text-text">{endpoint}</span>
      <span className="text-faint ml-auto tabular-nums">{ms}</span>
    </li>
  );
}
