// Hookforge + Next.js (App Router) — receive and verify a webhook.
// POST /api/webhooks/hookforge
//
// App Router route handlers do NOT pre-parse the body, so `await request.text()`
// gives the exact raw bytes Hookforge signed — no bodyParser config needed (that is
// only for the legacy Pages API).

import { SignatureVerificationError, webhooks } from "hookforge";
import { NextResponse } from "next/server";

// A missing secret would otherwise reach verify() as undefined -> a zero-length HMAC
// key -> a raw DataError (not SignatureVerificationError) on EVERY genuine delivery.
// Read it explicitly so misconfiguration is an obvious error, not a silent 500 storm.
const ENDPOINT_SECRET = process.env.HOOKFORGE_ENDPOINT_SECRET;
if (!ENDPOINT_SECRET) {
  throw new Error("HOOKFORGE_ENDPOINT_SECRET is not set");
}

export async function POST(request: Request) {
  const raw = await request.text(); // raw body — never request.json()
  const signature = request.headers.get("x-hookforge-signature") ?? "";
  try {
    const event = await webhooks.verify(raw, signature, ENDPOINT_SECRET);
    // `event` is trusted. Delivery is at-least-once, so dedupe before acting.
    console.log("verified event:", event);
    return new NextResponse(null, { status: 200 });
  } catch (err) {
    if (err instanceof SignatureVerificationError) {
      return new NextResponse(null, { status: 400 }); // forged or replayed — reject
    }
    throw err;
  }
}
