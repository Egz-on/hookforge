import type { InstallRecipe } from "./install-commands";
import { INSTALL_RECIPES } from "./install-commands";

/**
 * The SDK pages' content, kept out of the components so the pages stay
 * layout-only. Snippets are quoted from the SDK READMEs (`sdks/python`,
 * `sdks/javascript`) — the READMEs are canonical; if they change, this file is
 * the single place that drifts and the docs review catches it.
 */

export type SdkLang = "python" | "javascript";

export const SDK_LANGS: readonly SdkLang[] = ["python", "javascript"];

export function isSdkLang(value: string): value is SdkLang {
  return (SDK_LANGS as readonly string[]).includes(value);
}

export interface SdkResourceRow {
  readonly resource: string;
  readonly calls: string;
  readonly note: string;
}

export interface SdkContent {
  readonly lang: SdkLang;
  /** Fence language for Shiki. */
  readonly fence: "python" | "ts";
  readonly eyebrow: string;
  readonly name: string;
  readonly headline: string;
  readonly sub: string;
  readonly install: InstallRecipe;
  readonly send: { readonly title: string; readonly code: string };
  readonly verify: { readonly title: string; readonly code: string };
  readonly resources: readonly SdkResourceRow[];
  readonly docsHref: string;
  readonly otherLang: SdkLang;
}

export const SDK_CONTENT: Record<SdkLang, SdkContent> = {
  python: {
    lang: "python",
    fence: "python",
    eyebrow: "PYTHON SDK",
    name: "Python",
    headline: "Ship webhooks from Python in three lines.",
    sub: "One client for the whole surface — send, verify, replay, and stream. Typed results, honest errors, Python 3.9+, and a single runtime dependency.",
    install: INSTALL_RECIPES.pip,
    send: {
      title: "Send an event",
      code: `from hookforge import Hookforge

hf = Hookforge(api_key="hf_live_...", base_url="https://hooks.yourcompany.com")
result = hf.events.send("order.created", {"order_id": 456, "amount": 99.99})
# result.message_id, result.delivery_ids, result.duplicate`,
    },
    verify: {
      title: "Verify an inbound webhook",
      code: `from hookforge import Webhook

sig = request.headers.get("X-Hookforge-Signature", "")  # absent -> "" (not KeyError)
event = Webhook.verify(raw_body, sig, SECRET)`,
    },
    resources: [
      {
        resource: "events",
        calls: "send(event_type, payload, idempotency_key=…)",
        note: "202 on new, duplicate=True on an idempotent replay",
      },
      {
        resource: "endpoints",
        calls: "create · list · get · update · delete",
        note: "create returns the signing secret exactly once",
      },
      {
        resource: "api_keys",
        calls: "create · list · revoke",
        note: "raw_key shown only at creation",
      },
      {
        resource: "deliveries",
        calls: "list · get · replay · stream()",
        note: "stream() is AsyncHookforge-only ([realtime] extra)",
      },
      {
        resource: "analytics",
        calls: "overview · endpoint",
        note: "success rates, latency percentiles, volume",
      },
      {
        resource: "alerts",
        calls: "rules CRUD · notifications",
        note: "fire when a delivery stream degrades",
      },
      {
        resource: "Webhook",
        calls: "verify(raw_body, signature, secret)",
        note: "static — no client, no network",
      },
    ],
    docsHref: "/docs/sdk-python",
    otherLang: "javascript",
  },
  javascript: {
    lang: "javascript",
    fence: "ts",
    eyebrow: "JAVASCRIPT / TYPESCRIPT SDK",
    name: "JavaScript",
    headline: "Ship webhooks from JavaScript in three lines.",
    sub: "One Promise-based client on native fetch — Node 22+, browsers, and edge runtimes. ESM and CJS, fully typed, camelCase in, snake_case on the wire.",
    install: INSTALL_RECIPES.npm,
    send: {
      title: "Send an event",
      code: `import { Hookforge } from "hookforge";

const hf = new Hookforge({ apiKey: "hf_live_...", baseUrl: "https://hooks.yourcompany.com" });
const result = await hf.events.send("order.created", { orderId: 456, amount: 99.99 });
// result.messageId, result.deliveryIds, result.duplicate`,
    },
    verify: {
      title: "Verify an inbound webhook (server-side only)",
      code: `import { webhooks } from "hookforge";

const event = await webhooks.verify(rawBody, headers["x-hookforge-signature"], SECRET);`,
    },
    resources: [
      {
        resource: "events",
        calls: "send(eventType, payload, { idempotencyKey })",
        note: "202 on new, duplicate: true on an idempotent replay",
      },
      {
        resource: "endpoints",
        calls: "create · list · get · update · delete",
        note: "create returns the signing secret exactly once",
      },
      {
        resource: "apiKeys",
        calls: "create · list · revoke",
        note: "rawKey shown only at creation",
      },
      {
        resource: "deliveries",
        calls: "list · get · replay · stream()",
        note: "stream uses the built-in WebSocket on Node 22+; ws as an optional fallback",
      },
      {
        resource: "analytics",
        calls: "overview · endpoint",
        note: "success rates, latency percentiles, volume",
      },
      {
        resource: "alerts",
        calls: "rules CRUD · notifications",
        note: "fire when a delivery stream degrades",
      },
      {
        resource: "webhooks",
        calls: "verify(rawBody, signature, secret)",
        note: "async — Web Crypto HMAC, runs on edge unchanged",
      },
    ],
    docsHref: "/docs/sdk-javascript",
    otherLang: "python",
  },
};
