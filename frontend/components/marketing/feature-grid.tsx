import { FEATURES } from "@/lib/marketing/content";

import { FEATURE_ICONS } from "./feature-icons";
import { reveal } from "./motion";
import { SectionHeading } from "./section-heading";

export function FeatureGrid() {
  return (
    <section id="features" className="mx-auto max-w-[1200px] px-6 pt-6 pb-20">
      <SectionHeading number="02" eyebrow="BUILT FOR DELIVERY">
        Everything a signal needs to land.
      </SectionHeading>

      <div className="grid grid-cols-[repeat(auto-fit,minmax(300px,1fr))] gap-4">
        {FEATURES.map((feature, index) => {
          const Icon = FEATURE_ICONS[feature.icon];
          return (
            <div
              key={feature.title}
              data-reveal
              style={reveal((index % 3) * 3)}
              className="border-hairline bg-panel hover:border-accent flex flex-col gap-3.5 rounded-[15px] border p-[26px] transition-[border-color,translate] duration-200 ease-[ease] pointer-fine:hover:-translate-y-0.5"
            >
              <div className="border-hairline bg-raised text-accent grid size-[42px] place-items-center rounded-[11px] border">
                <Icon />
              </div>
              <h3 className="font-display text-[19px] font-semibold tracking-[-0.01em]">
                {feature.title}
              </h3>
              <p className="text-muted text-[14.5px] leading-[1.6] text-pretty">{feature.body}</p>
            </div>
          );
        })}
      </div>
    </section>
  );
}
