/**
 * Transport core: a `fetch` wrapper with auth injection, timeout, and the
 * idempotent-only retry/backoff policy (Decision #8, faza5 § In-depth C).
 *
 * Retries fire only on idempotent requests — GET/DELETE by method, and
 * `POST /events/send` only when an `idempotencyKey` was supplied — on 429 (honoring
 * `Retry-After`), 5xx, and network errors, with exponential backoff + full jitter,
 * bounded by `maxRetries`. Credentials are never logged. Uses native `fetch`, so it
 * runs on Node 22+, browsers, and edge runtimes.
 */

import { HookforgeError, TransportError, errorFromStatus } from "./errors";
import { HOOKFORGE_API_VERSION, VERSION } from "./version";

export interface RequestSpec {
  method: string;
  path: string;
  query?: Record<string, string | number | null | undefined>;
  body?: unknown;
  /** undefined => infer from HTTP method; true/false => override. */
  idempotent?: boolean;
}

export interface TransportOptions {
  baseUrl: string;
  apiKey?: string;
  accessToken?: string;
  workspaceId?: string;
  timeoutMs?: number;
  maxRetries?: number;
  /** Injectable for tests / custom runtimes; defaults to the global `fetch`. */
  fetch?: typeof fetch;
  /** Injectable backoff sleep (internal/testing); defaults to real timers. */
  sleep?: (ms: number) => Promise<void>;
}

const IDEMPOTENT_METHODS = new Set(["GET", "HEAD", "OPTIONS", "DELETE"]);
const BASE_BACKOFF_MS = 500;
const MAX_BACKOFF_MS = 60_000;
const MAX_ERROR_DETAIL = 500;
const USER_AGENT = `hookforge-js/${VERSION}`;

function authHeaders(
  apiKey?: string,
  accessToken?: string,
): Record<string, string> {
  if (accessToken) return { Authorization: `Bearer ${accessToken}` };
  if (apiKey) return { Authorization: `ApiKey ${apiKey}` };
  return {};
}

function retryableStatus(status: number): boolean {
  return status === 429 || (status >= 500 && status < 600);
}

function parseRetryAfter(value: string | null): number | null {
  if (!value) return null;
  const seconds = Number(value);
  return Number.isFinite(seconds) ? Math.max(0, seconds) : null;
}

function backoffMs(attempt: number, retryAfterSeconds: number | null): number {
  if (retryAfterSeconds !== null) {
    return Math.min(retryAfterSeconds * 1000, MAX_BACKOFF_MS);
  }
  const ceiling = Math.min(BASE_BACKOFF_MS * 2 ** attempt, MAX_BACKOFF_MS);
  return Math.random() * ceiling; // full jitter
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

async function errorFromResponse(response: Response): Promise<HookforgeError> {
  let code: string | undefined;
  let detail: string | undefined;
  const text = await response.text().catch(() => "");
  if (text) {
    try {
      const body: unknown = JSON.parse(text);
      if (body && typeof body === "object") {
        const record = body as Record<string, unknown>;
        if (typeof record["code"] === "string") code = record["code"];
        if (typeof record["detail"] === "string") detail = record["detail"];
      }
    } catch {
      // non-JSON error body — fall back below
    }
  }
  if (!code) code = `http_${response.status}`;
  if (!detail)
    detail =
      text.trim().slice(0, MAX_ERROR_DETAIL) || `HTTP ${response.status}`;
  const retryAfter = parseRetryAfter(response.headers.get("retry-after"));
  return errorFromStatus(
    response.status,
    code,
    detail,
    retryAfter === null ? undefined : retryAfter,
  );
}

export class Transport {
  private readonly baseUrl: string;
  private readonly headers: Record<string, string>;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  readonly accessToken?: string;
  readonly workspaceId?: string;

  constructor(options: TransportOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.accessToken = options.accessToken;
    this.workspaceId = options.workspaceId;
    this.timeoutMs = options.timeoutMs ?? 30_000;
    this.maxRetries = Math.max(0, options.maxRetries ?? 3);
    const fetchImpl = options.fetch ?? globalThis.fetch;
    if (!fetchImpl) {
      throw new HookforgeError(
        "no global fetch available; use Node 22+ or pass `fetch`",
      );
    }
    this.fetchImpl = fetchImpl;
    this.sleep =
      options.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.headers = {
      "User-Agent": USER_AGENT,
      ...authHeaders(options.apiKey, options.accessToken),
      ...(options.workspaceId !== undefined
        ? { "X-Workspace-Id": options.workspaceId }
        : {}),
    };
  }

  /** True for a JWT (access-token) client — the mode that unlocks replay/stream. */
  get isUserAuth(): boolean {
    return this.accessToken !== undefined;
  }

  get base(): string {
    return this.baseUrl;
  }

  async send(spec: RequestSpec): Promise<Response> {
    const url = this.buildUrl(spec.path, spec.query);
    const idempotent =
      spec.idempotent ?? IDEMPOTENT_METHODS.has(spec.method.toUpperCase());
    const headers: Record<string, string> = { ...this.headers };
    const init: RequestInit = { method: spec.method, headers };
    if (spec.body !== undefined) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(spec.body);
    }

    let attempt = 0;
    for (;;) {
      let response: Response;
      try {
        response = await this.fetchWithTimeout(url, init);
      } catch (err) {
        if (idempotent && attempt < this.maxRetries) {
          await this.sleep(backoffMs(attempt, null));
          attempt += 1;
          continue;
        }
        throw new TransportError(`transport error: ${messageOf(err)}`);
      }
      if (response.status < 400) return response;
      if (
        idempotent &&
        attempt < this.maxRetries &&
        retryableStatus(response.status)
      ) {
        const retryAfter = parseRetryAfter(response.headers.get("retry-after"));
        // Release the connection before backing off (undici holds the body's
        // socket open until it is consumed or cancelled).
        void response.body?.cancel().catch(() => undefined);
        await this.sleep(backoffMs(attempt, retryAfter));
        attempt += 1;
        continue;
      }
      throw await errorFromResponse(response);
    }
  }

  private async fetchWithTimeout(
    url: string,
    init: RequestInit,
  ): Promise<Response> {
    if (this.timeoutMs <= 0) return this.fetchImpl(url, init);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await this.fetchImpl(url, {
        ...init,
        signal: controller.signal,
      });
      // Buffer the body while the timeout is still armed. `fetch` resolves when the
      // headers arrive, so without this a server that sends headers then stalls the
      // body would hang the later `response.json()` forever (the timer is cleared in
      // `finally`, and no signal reaches the body read). Reading here bounds the whole
      // exchange by `timeoutMs`; an abort mid-body rejects and is handled as a
      // transport error by `send`. An empty/null-body status stays null-bodied.
      const buffered = await response.arrayBuffer();
      const body = buffered.byteLength === 0 ? null : buffered;
      return new Response(body, {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  private buildUrl(
    path: string,
    query?: Record<string, string | number | null | undefined>,
  ): string {
    const base = `${this.baseUrl}/api/${HOOKFORGE_API_VERSION}${path}`;
    if (!query) return base;
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== null)
        params.append(key, String(value));
    }
    const qs = params.toString();
    return qs ? `${base}?${qs}` : base;
  }
}
