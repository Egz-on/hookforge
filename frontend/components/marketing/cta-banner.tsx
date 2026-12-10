import { LinkButton } from "@/components/ui/link-button";
import { QUICKSTART_URL } from "@/lib/marketing/content";

import { reveal } from "./motion";

export function CTABanner() {
  return (
    // The section names the view timeline the stamp below runs on: the banner
    // is `overflow-hidden`, which makes it a scroll container, so an anonymous
    // `view()` inside it would resolve against the banner and never move.
    <section id="cta" className="hf-cta mx-auto max-w-[1200px] px-6 pb-24">
      <div
        data-reveal
        style={reveal(0)}
        className="border-hairline bg-panel shadow-panel relative overflow-hidden rounded-[22px] border p-[clamp(40px,6vw,72px)] text-center"
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(80%_120%_at_50%_0%,color-mix(in_srgb,var(--accent)_22%,transparent),transparent_60%)]"
        />

        {/* The flow line's destination: a "200 OK" stamp that lands as the
            banner comes into view. Decorative — the banner's copy says it. */}
        <div aria-hidden="true" className="hf-stamp absolute top-7 right-7 hidden md:block">
          <div className="hf-stamp-in border-accent text-accent-text rounded-[10px] border-2 px-3.5 py-2 font-mono text-[13px] font-bold tracking-[0.12em]">
            200 OK
          </div>
        </div>

        <div className="relative flex flex-col items-center gap-5">
          <h2 className="font-display max-w-[18ch] text-[clamp(30px,4.6vw,54px)] font-semibold tracking-[-0.025em]">
            Start sending in three lines.
          </h2>
          <p className="text-muted max-w-[52ch] text-[17px] leading-[1.55] text-pretty">
            Self-host it or run it managed. Either way, the wire stays yours — signed, retried, and
            logged from the first event.
          </p>
          <div className="mt-1 flex flex-wrap justify-center gap-3">
            <LinkButton href={QUICKSTART_URL} size="lg">
              Read the quickstart →
            </LinkButton>
            <LinkButton href="#how" variant="secondary" size="lg" filled={false}>
              See how it works
            </LinkButton>
          </div>
        </div>
      </div>
    </section>
  );
}
