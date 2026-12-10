import type { CSSProperties } from "react";

import { SectionHeading } from "./section-heading";

/**
 * The numbers are the product's real defaults — `retry_delays_seconds` is
 * (60, 300, 1800, 7200) in `src/infrastructure/config/settings.py`, so one
 * attempt plus four retries before the dead-letter queue, and signatures are
 * HMAC-SHA256 (`signature_service.py`). If those defaults change, so must this.
 */
const PROOF: ReadonlyArray<{ value: number; suffix?: string; label: string }> = [
  { value: 5, label: "delivery attempts per event before it parks in the dead-letter queue" },
  { value: 4, label: "backoff steps on a fixed ladder — 1 min, 5 min, 30 min, 2 h" },
  { value: 256, suffix: "-bit", label: "HMAC-SHA256 signature on every payload, timestamped" },
  { value: 0, label: "per-event fees. MIT-licensed, self-hosted, yours" },
];

/** Illustrative event types for the marquee — decoration, not data. */
const EVENTS = [
  "order.paid",
  "invoice.finalized",
  "user.created",
  "subscription.renewed",
  "payment.failed",
  "shipment.delivered",
  "refund.issued",
  "account.updated",
] as const;

/**
 * Counters roll up from zero as the strip arrives (`.hf-count`, a registered
 * integer on a view timeline). The animated number is decoration layered over
 * the truth: its base value *is* the figure, a screen reader gets the figure
 * as text, and any browser that cannot animate it simply shows it.
 */
export function ProofStrip() {
  return (
    <section id="numbers" className="mx-auto max-w-[1200px] px-6 pt-6 pb-20">
      <SectionHeading number="03" eyebrow="BY THE NUMBERS">
        Reliability you can count.
      </SectionHeading>

      <dl className="border-hairline grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] border-t">
        {PROOF.map((item) => (
          <div key={item.label} className="border-hairline flex flex-col gap-2 border-b py-6 pr-6">
            <dt className="text-muted order-2 text-[14.5px] leading-[1.55] text-pretty">
              {item.label}
            </dt>
            <dd className="font-display text-text order-1 text-[clamp(44px,5vw,64px)] leading-none font-semibold tracking-[-0.03em]">
              <span className="sr-only">
                {item.value}
                {item.suffix}
              </span>
              <span aria-hidden="true">
                {item.value > 0 ? (
                  <span
                    className="hf-count"
                    style={
                      { "--to": item.value, "--digits": String(item.value).length } as CSSProperties
                    }
                  />
                ) : (
                  item.value
                )}
                {item.suffix ? (
                  <span className="text-faint text-[0.45em] tracking-normal">{item.suffix}</span>
                ) : null}
              </span>
            </dd>
          </div>
        ))}
      </dl>

      <div aria-hidden="true" className="hf-marquee mt-10">
        <div className="hf-marquee-track">
          {[0, 1].map((copy) => (
            <ul key={copy} className="flex shrink-0 gap-3 pr-3">
              {EVENTS.map((event) => (
                <li
                  key={event}
                  className="border-hairline bg-panel text-muted inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 font-mono text-[12px] whitespace-nowrap"
                >
                  <span
                    className={`size-1.5 rounded-full ${event === "payment.failed" ? "bg-retrying" : "bg-success"}`}
                  />
                  {event}
                </li>
              ))}
            </ul>
          ))}
        </div>
      </div>
    </section>
  );
}
