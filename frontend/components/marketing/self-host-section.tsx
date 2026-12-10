import { CommandStrip } from "@/components/ui/command-strip";
import { LinkButton } from "@/components/ui/link-button";
import { SELF_HOST_RECIPE } from "@/lib/marketing/install-commands";

import { reveal } from "./motion";
import { SectionHeading } from "./section-heading";

const OWNERSHIP = [
  {
    title: "Your database, your keys",
    body: "Events, endpoints, and signing secrets live in your Postgres. Nothing leaves your infrastructure unless you deliver it.",
  },
  {
    title: "No per-event pricing",
    body: "MIT-licensed and self-hosted — the bill does not grow with your traffic, and the wire never rate-limits your own product.",
  },
  {
    title: "One compose file",
    body: "API, worker, beat, Postgres, and Redis come up together. A reverse proxy in front and you are in production.",
  },
] as const;

export function SelfHostSection() {
  return (
    <section id="self-host" className="mx-auto max-w-[1200px] px-6 pt-6 pb-20">
      <SectionHeading number="04" eyebrow="SELF-HOST">
        Own the wire, own the data.
      </SectionHeading>

      <div className="grid items-center gap-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <div data-reveal style={reveal(0)} className="flex flex-col gap-6">
          <ul className="flex flex-col gap-5">
            {OWNERSHIP.map((item) => (
              <li key={item.title} className="flex flex-col gap-1">
                <h3 className="font-display text-[18px] font-semibold tracking-[-0.01em]">
                  {item.title}
                </h3>
                <p className="text-muted text-[14.5px] leading-[1.6] text-pretty">{item.body}</p>
              </li>
            ))}
          </ul>
          <div>
            <LinkButton href="/docs/self-hosting" variant="secondary">
              Read the self-hosting guide →
            </LinkButton>
          </div>
        </div>

        <div data-reveal style={reveal(3)} className="flex justify-center lg:justify-end">
          <CommandStrip recipe={SELF_HOST_RECIPE} title="hookforge — self-host" />
        </div>
      </div>
    </section>
  );
}
