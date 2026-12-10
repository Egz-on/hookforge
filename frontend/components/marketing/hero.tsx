import type { CSSProperties } from "react";

import { CommandStrip } from "@/components/ui/command-strip";
import { LinkButton } from "@/components/ui/link-button";
import { WireBoard } from "@/features/deliveries/components/wire-board";
import { GITHUB_URL, QUICKSTART_URL } from "@/lib/marketing/content";

import { HeroPointer } from "./hero-pointer";
import { enter } from "./motion";

export interface HeroProps {
  /** Wire spawn rate. `bold` is roughly three times busier. */
  flow?: "restrained" | "bold";
  backdropGrid?: boolean;
}

/**
 * The headline, word by word. Each word rises through its own mask on load
 * (`.hf-rise`, staggered by `--i`), which reads as the line being set in type.
 * The real spaces between the masks stay as text, so the accessible name is
 * the plain sentence and the line still wraps at word boundaries.
 */
const HEADLINE: ReadonlyArray<{ word: string; accent?: boolean }> = [
  { word: "Ship" },
  { word: "webhooks" },
  { word: "that" },
  { word: "actually" },
  { word: "arrive", accent: true },
];

export function Hero({ flow = "restrained", backdropGrid = true }: HeroProps) {
  return (
    <section className="relative mx-auto max-w-[1200px] px-6 pt-[88px] pb-10">
      {backdropGrid ? (
        // Falls behind as the hero scrolls away (`.hf-parallax`), the first of
        // the page's depth cues.
        <div
          aria-hidden="true"
          className="hf-grid hf-parallax pointer-events-none absolute inset-0"
        />
      ) : null}

      {/* The intro hairline: the first thing drawn, left to right, before the
          headline sets. */}
      <span
        aria-hidden="true"
        className="hf-rule hf-intro-rule pointer-events-none absolute top-0 right-6 left-6"
      />

      {/* Cursor spotlight + magnetic CTAs. Fine pointers only; renders an inert
          layer everywhere else. */}
      <HeroPointer />

      <div className="relative flex flex-col items-center gap-[26px] text-center">
        <span
          data-enter
          style={enter(0)}
          className="border-hairline bg-panel text-muted inline-flex items-center gap-[9px] rounded-full border px-3 py-1.5 font-mono text-xs tracking-[0.14em]"
        >
          {/* Static: nothing here is live, so a blinking dot would be decoration
              that never stops asking for attention. */}
          <span className="bg-success size-[7px] rounded-full" />
          WEBHOOK&nbsp;INFRASTRUCTURE
        </span>

        <h1 className="font-display max-w-[16ch] text-[clamp(40px,6.4vw,80px)] leading-[1.02] font-semibold tracking-[-0.03em] text-balance">
          {HEADLINE.map(({ word, accent }, index) => (
            <span key={word}>
              {index > 0 ? " " : null}
              <span className="hf-rise-mask">
                <span className="hf-rise" style={{ "--i": index } as CSSProperties}>
                  {accent ? <span className="text-accent">{word}</span> : word}
                  {index === HEADLINE.length - 1 ? "." : null}
                </span>
              </span>
            </span>
          ))}
        </h1>

        <p
          data-enter
          style={enter(300)}
          className="text-muted max-w-[58ch] text-[clamp(17px,1.7vw,20px)] leading-[1.55] text-pretty"
        >
          Sign, queue, retry, and deliver every event — then watch each attempt land on a live
          board. A calm operator console for the signals your app sends into the world.
        </p>

        <div data-enter style={enter(360)} className="flex flex-wrap justify-center gap-3">
          <span data-magnetic>
            <LinkButton href={QUICKSTART_URL}>Read the quickstart →</LinkButton>
          </span>
          <span data-magnetic>
            <LinkButton
              href={GITHUB_URL}
              variant="secondary"
              rel="noreferrer noopener"
              target="_blank"
            >
              View on GitHub
            </LinkButton>
          </span>
        </div>
      </div>

      <div data-enter style={enter(420)} className="relative mt-[52px]">
        <WireBoard flow={flow} />
      </div>

      <div data-enter style={enter(480)} className="relative mt-[26px] flex justify-center">
        <CommandStrip />
      </div>
    </section>
  );
}
