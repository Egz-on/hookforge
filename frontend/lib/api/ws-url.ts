import { API_BASE_URL, REALTIME_URL } from "./client-config";

/**
 * Where the delivery stream lives, as an absolute `ws(s)://` URL.
 *
 * The socket bypasses everything the fetcher owns — no headers, no refresh
 * loop — but it must still agree with the fetcher about *where the API is*,
 * which is why this bridge sits in `lib/api` next to `client-config` rather
 * than in `lib/realtime` (which may not import it). The feature layer reads
 * this and hands the finished URL to the transport.
 *
 * Three answers, first configured one wins:
 *
 *   1. `REALTIME_URL` — the stream's own origin, for a deployment whose host
 *      proxies data calls but not WebSocket upgrades (see `client-config`).
 *   2. `API_BASE_URL` — the API is elsewhere, so the stream is too.
 *   3. The page's own origin — same-origin by default, like every data call, so
 *      MSW and the e2e harness intercept identically; the scheme follows the
 *      page's (`https:` → `wss:`).
 *
 * `proxy.ts` builds `connect-src` from the same `streamOrigin()` below, so the
 * URL the socket dials and the origin the policy allows cannot drift apart.
 */

const STREAM_PATH = "/ws/deliveries";

/**
 * The WebSocket origin a configured value names, or `null` when it names none.
 *
 * `http(s):` and `ws(s):` are both accepted and normalised to the WebSocket
 * scheme; anything else, and anything `URL` cannot parse, is `null`. Lenient on
 * purpose: a typo in an env file then means "fall through to the next answer"
 * in both places that read it — the socket goes same-origin and the policy
 * allows only `'self'` — rather than a crash in one and a wider CSP in the
 * other.
 */
export function streamOrigin(configured: string): string | null {
  if (!configured) return null;

  let url: URL;
  try {
    url = new URL(configured);
  } catch {
    return null;
  }

  switch (url.protocol) {
    case "https:":
    case "wss:":
      return `wss://${url.host}`;
    case "http:":
    case "ws:":
      return `ws://${url.host}`;
    default:
      return null;
  }
}

/**
 * The stream origin the build was configured with, ignoring the page's own.
 * `null` means "same-origin", which `'self'` already covers in the CSP.
 */
export function configuredStreamOrigin(): string | null {
  return streamOrigin(REALTIME_URL) ?? streamOrigin(API_BASE_URL);
}

export function deliveryStreamUrl(): string {
  const configured = configuredStreamOrigin();
  if (configured !== null) return `${configured}${STREAM_PATH}`;

  if (typeof window === "undefined") {
    // Server-rendered code has no socket to open; a caller that gets here is a
    // bug, and an empty string fails the URL parse loudly rather than dialling
    // a host nobody chose.
    return "";
  }

  const scheme = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${scheme}//${window.location.host}${STREAM_PATH}`;
}
