import type { DeliveryState } from "@/lib/domain/types";

/** Landing copy, kept out of the components so the sections stay layout-only. */

export interface Step {
  readonly number: string;
  readonly pill: string;
  /** Pill colour encodes the delivery state the step is about. */
  readonly pillState: DeliveryState;
  readonly title: string;
  readonly body: string;
}

export const STEPS: readonly Step[] = [
  {
    number: "01",
    pill: "HMAC",
    pillState: "pending",
    title: "Sign",
    body: "Every payload is HMAC-SHA256 signed with your secret and a timestamp, so receivers can verify authenticity and reject replays before touching a byte.",
  },
  {
    number: "02",
    pill: "BACKOFF",
    pillState: "retrying",
    title: "Queue & retry",
    body: "Non-2xx responses retry with exponential backoff. Exhausted deliveries land in a dead-letter queue you can inspect and replay — nothing is silently dropped.",
  },
  {
    number: "03",
    pill: "LOGGED",
    pillState: "success",
    title: "Deliver & log",
    body: "Watch every attempt hit its endpoint on the live board, with status, latency, and response code logged per try. The signal is never a black box.",
  },
];

export type FeatureIcon = "lock" | "refresh" | "inbox" | "activity" | "bars" | "server";

export interface Feature {
  readonly icon: FeatureIcon;
  readonly title: string;
  readonly body: string;
}

export const FEATURES: readonly Feature[] = [
  {
    icon: "lock",
    title: "HMAC signing",
    body: "SHA-256 signatures with timestamped headers and a verification helper in every SDK. Constant-time comparison, replay windows, key rotation.",
  },
  {
    icon: "refresh",
    title: "Backoff retries",
    body: "Automatic exponential-backoff retries with jitter and a configurable ceiling. Transient failures resolve themselves; you only look when they don’t.",
  },
  {
    icon: "inbox",
    title: "Dead-letter queue",
    body: "When retries are exhausted, the event parks in a dead-letter queue — searchable, inspectable, and replayable in one click when the endpoint recovers.",
  },
  {
    icon: "activity",
    title: "Live delivery board",
    body: "The wire, in real time: your app → Hookforge → your endpoints, each node pulsing by delivery state over a WebSocket feed. Signals you can watch land.",
  },
  {
    icon: "bars",
    title: "Analytics",
    body: "Success rates, latency percentiles, and volume per endpoint, with tabular numerics that never jitter. Alert rules fire when a delivery stream degrades.",
  },
  {
    icon: "server",
    title: "Self-host",
    body: "One docker compose up and the whole console is yours — data, keys, and wire on your own infrastructure. Or run it managed. The choice stays open.",
  },
];

export const PRIMARY_NAV = [
  { label: "Product", href: "/#how" },
  { label: "Features", href: "/#features" },
  { label: "Docs", href: "/docs" },
  { label: "SDKs", href: "/sdks/python" },
] as const;

export const FOOTER_NAV = [
  { label: "Product", href: "/#features" },
  { label: "Docs", href: "/docs" },
  { label: "SDKs", href: "/sdks/python" },
  { label: "GitHub", href: "https://github.com/Egz-on/hookforge" },
  { label: "Status", href: "/docs" },
] as const;

export const GITHUB_URL = "https://github.com/Egz-on/hookforge";
export const QUICKSTART_URL = "/docs/quickstart";
export const DASHBOARD_URL = "/dashboard";
