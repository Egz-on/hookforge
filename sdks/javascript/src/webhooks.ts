/**
 * Webhook signature verification via Web Crypto — runs in Node 22+, browsers, and
 * edge runtimes (no `node:crypto` import). Reproduces the server scheme byte-for-byte:
 *
 *   X-Hookforge-Signature: t=<unix_ts>,v1=<hex_hmac_sha256>
 *
 * signed content = `${t}.` + raw body bytes. The comparison is constant-time.
 *
 * `verify` is async because Web Crypto's HMAC is async. Pass the RAW request body —
 * never a re-serialized object (faza5 § In-depth D). Keep the secret server-side; never
 * ship it to a browser. Delivery is at-least-once — dedupe on the message id.
 */

import { SignatureVerificationError } from "./errors";

const DEFAULT_TOLERANCE = 300;
const encoder = new TextEncoder();

function parseHeader(header: string): { t: string; v1: string } {
  const parts: Record<string, string> = {};
  for (const segment of header.split(",")) {
    const idx = segment.indexOf("=");
    if (idx === -1) {
      throw new SignatureVerificationError("malformed signature header");
    }
    parts[segment.slice(0, idx).trim()] = segment.slice(idx + 1).trim();
  }
  const t = parts["t"];
  const v1 = parts["v1"];
  if (!t || !v1) {
    throw new SignatureVerificationError(
      "signature header missing 't' or 'v1'",
    );
  }
  return { t, v1 };
}

function hexToBytes(hex: string): Uint8Array | null {
  if (hex.length === 0 || hex.length % 2 !== 0) return null;
  // Lowercase-only: the server (and the Python SDK's `hexdigest()` compare) emit and
  // accept lowercase hex, so mixed/upper case must be rejected here for cross-SDK
  // parity — otherwise the same header verifies in JS and is rejected in Python.
  if (!/^[0-9a-f]+$/.test(hex)) return null; // reject non-canonical hex up front
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    const byte = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    if (Number.isNaN(byte)) return null;
    out[i] = byte;
  }
  return out;
}

/** Constant-time byte comparison (both inputs are fixed-length HMAC digests). */
function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= (a[i] as number) ^ (b[i] as number);
  }
  return diff === 0;
}

function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

async function hmacSha256(
  subtle: SubtleCrypto,
  secret: string,
  data: Uint8Array,
): Promise<Uint8Array> {
  // TextEncoder / new Uint8Array are always ArrayBuffer-backed, so casting to
  // BufferSource is safe (TS 5.7+ narrows Uint8Array<ArrayBufferLike> out of it).
  const key = await subtle.importKey(
    "raw",
    encoder.encode(secret) as BufferSource,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await subtle.sign("HMAC", key, data as BufferSource);
  return new Uint8Array(signature);
}

/**
 * The runtime's Web Crypto, or a `SignatureVerificationError` when there is none (e.g.
 * an older Node.js that exposes it only behind a flag). Read through `globalThis` with
 * optional chaining so a missing global can never raise a `ReferenceError`/`TypeError`
 * that would escape the caller's `catch (SignatureVerificationError)`.
 */
function webCrypto(): SubtleCrypto {
  const subtle: SubtleCrypto | undefined = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new SignatureVerificationError(
      "Web Crypto is unavailable in this runtime (Node 22+ required)",
    );
  }
  return subtle;
}

/**
 * Verify a webhook signature and return the parsed JSON payload.
 *
 * @param payload  the raw request body (string is UTF-8 encoded).
 * @param header   the `X-Hookforge-Signature` header value.
 * @param secret   the endpoint signing secret.
 * @param toleranceSeconds  max clock skew (default 300); pass `null` to skip.
 * @throws SignatureVerificationError on a bad/malformed signature or stale timestamp.
 */
export async function verify(
  payload: string | Uint8Array,
  header: string,
  secret: string,
  toleranceSeconds: number | null = DEFAULT_TOLERANCE,
): Promise<unknown> {
  // Fail closed on an empty/missing secret. Web Crypto throws a raw `DataError` on a
  // zero-length HMAC key, which is not a `SignatureVerificationError` and would escape
  // the caller's `catch`; raise the documented error instead (parity with the Python SDK).
  if (!secret) {
    throw new SignatureVerificationError("signing secret is empty");
  }
  // Environment check before touching attacker-controlled input (the header).
  const subtle = webCrypto();

  const body = typeof payload === "string" ? encoder.encode(payload) : payload;
  const { t, v1 } = parseHeader(header);

  // Recompute over the exact signed bytes using the timestamp string AS RECEIVED.
  const signedContent = concat(encoder.encode(`${t}.`), body);
  const expected = await hmacSha256(subtle, secret, signedContent);
  const received = hexToBytes(v1);
  if (received === null || !timingSafeEqual(expected, received)) {
    throw new SignatureVerificationError("signature mismatch");
  }

  if (toleranceSeconds !== null) {
    // Canonical decimal only — mirror Python's `int(t)`, which rejects "1e3", "0x10",
    // "12.0". `Number()`/`Number.isInteger` would accept those, so the two SDKs would
    // disagree on the same header.
    if (!/^\d+$/.test(t)) {
      throw new SignatureVerificationError("invalid timestamp");
    }
    const sentAt = Number(t);
    const now = Math.floor(Date.now() / 1000);
    if (Math.abs(now - sentAt) > toleranceSeconds) {
      throw new SignatureVerificationError(
        "timestamp outside tolerance window",
      );
    }
  }

  return JSON.parse(new TextDecoder().decode(body));
}

export const webhooks = { verify };
