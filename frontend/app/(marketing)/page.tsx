import type { Metadata } from "next";

import { CTABanner } from "@/components/marketing/cta-banner";
import { FeatureGrid } from "@/components/marketing/feature-grid";
import { Finale } from "@/components/marketing/finale";
import { FlowLine } from "@/components/marketing/flow-line";
import { Hero } from "@/components/marketing/hero";
import { HowItWorks } from "@/components/marketing/how-it-works";
import { Manifesto } from "@/components/marketing/manifesto";
import { ProofStrip } from "@/components/marketing/proof-strip";
import { SelfHostSection } from "@/components/marketing/self-host-section";
import { organization, softwareApp } from "@/lib/seo/jsonld";

/**
 * The landing page. Every section is a server component; the only JavaScript on
 * this route is the wire board, the install strip, the theme toggle, and the
 * hero's pointer layer. Everything else that moves is CSS on scroll timelines
 * (`globals.css`, "Landing page motion"), so the page is complete without JS.
 *
 * One story, top to bottom: the flow line is a webhook travelling down the
 * page, from the hero's source to the finale's "200 OK".
 */
export const dynamic = "force-static";

/** Title and description stay the root defaults; the canonical is this page's. */
export const metadata: Metadata = {
  alternates: { canonical: "/" },
};

const JSON_LD = [
  softwareApp(
    "Open-source, self-hosted webhook delivery — HMAC signing, exponential-backoff retries, a dead-letter queue, and a live delivery board.",
  ),
  organization(),
];

export default function LandingPage() {
  return (
    <main id="top" className="relative">
      <script
        type="application/ld+json"
        // Build-time JSON of our own builders — a data block, not executable.
        dangerouslySetInnerHTML={{ __html: JSON.stringify(JSON_LD) }}
      />
      <FlowLine />
      <Hero />
      <HowItWorks />
      <Manifesto />
      <FeatureGrid />
      <ProofStrip />
      <SelfHostSection />
      <CTABanner />
      <Finale />
    </main>
  );
}
