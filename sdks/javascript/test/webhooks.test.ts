import { describe, expect, it, vi } from "vitest";
import { SignatureVerificationError, verify, webhooks } from "../src";

const SECRET = "whsec_test";
// t=1700000000 over '{"hello":"world"}' — the same golden vector as the Python SDK,
// produced by the server's SignatureService. Only Web Crypto is used here, so this
// is exactly the code path an edge runtime executes.
const GOLDEN_HEADER =
  "t=1700000000,v1=f592bbf3951cfc94e560eecfb5d9dd4da6b0fff2e626235f8ab4b54860925d0b";
const GOLDEN_BODY = '{"hello":"world"}';

async function sign(body: string, secret: string, t: number): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(`${t}.${body}`));
  const hex = [...new Uint8Array(sig)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return `t=${t},v1=${hex}`;
}

const now = (): number => Math.floor(Date.now() / 1000);

describe("webhooks.verify", () => {
  it("verifies the golden vector (webhooks.verify === verify)", async () => {
    expect(webhooks.verify).toBe(verify);
    await expect(
      verify(GOLDEN_BODY, GOLDEN_HEADER, SECRET, null),
    ).resolves.toEqual({
      hello: "world",
    });
  });

  it("accepts a recent signature and returns the payload", async () => {
    const body = '{"orderId":456}';
    await expect(
      verify(body, await sign(body, SECRET, now()), SECRET),
    ).resolves.toEqual({
      orderId: 456,
    });
  });

  it("accepts a Uint8Array payload", async () => {
    const body = '{"orderId":456}';
    const header = await sign(body, SECRET, now());
    await expect(
      verify(new TextEncoder().encode(body), header, SECRET),
    ).resolves.toEqual({ orderId: 456 });
  });

  it("rejects a tampered body", async () => {
    const header = await sign('{"amount":1}', SECRET, now());
    await expect(
      verify('{"amount":999}', header, SECRET),
    ).rejects.toBeInstanceOf(SignatureVerificationError);
  });

  it("rejects a wrong secret", async () => {
    const body = '{"amount":1}';
    const header = await sign(body, SECRET, now());
    await expect(verify(body, header, "wrong-secret")).rejects.toBeInstanceOf(
      SignatureVerificationError,
    );
  });

  it("rejects an out-of-tolerance timestamp", async () => {
    const body = '{"amount":1}';
    const header = await sign(body, SECRET, now() - 1000);
    await expect(verify(body, header, SECRET, 300)).rejects.toBeInstanceOf(
      SignatureVerificationError,
    );
  });

  it.each(["garbage", "t=1700000000", "v1=abc", ""])(
    "rejects the malformed header %j",
    async (header) => {
      await expect(verify("{}", header, SECRET)).rejects.toBeInstanceOf(
        SignatureVerificationError,
      );
    },
  );

  it("rejects a non-hex v1 as a mismatch (no crash)", async () => {
    const header = `t=1700000000,v1=café${"0".repeat(60)}`;
    await expect(
      verify(GOLDEN_BODY, header, SECRET, null),
    ).rejects.toBeInstanceOf(SignatureVerificationError);
  });

  // Spec scenario "Runtime without Web Crypto" (javascript-sdk): e.g. Node 18, where the
  // global only exists behind a flag. The documented error must surface, never a raw
  // ReferenceError/TypeError that escapes a receiver's `catch`.
  it("rejects with the documented error when Web Crypto is unavailable", async () => {
    vi.stubGlobal("crypto", undefined);
    try {
      const outcome = verify(GOLDEN_BODY, GOLDEN_HEADER, SECRET, null);
      await expect(outcome).rejects.toBeInstanceOf(SignatureVerificationError);
      await expect(outcome).rejects.toThrow(/Web Crypto/);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
