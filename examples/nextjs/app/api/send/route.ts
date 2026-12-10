// Hookforge + Next.js (App Router) — send an event.
// POST /api/send

import { Hookforge } from "hookforge";
import { NextResponse } from "next/server";

const API_KEY = process.env.HOOKFORGE_API_KEY;
if (!API_KEY) {
  // Without this the client would send requests with no Authorization header and 401.
  throw new Error("HOOKFORGE_API_KEY is not set");
}

const hf = new Hookforge({
  apiKey: API_KEY,
  baseUrl: process.env.HOOKFORGE_BASE_URL ?? "http://localhost:8000",
});

export async function POST() {
  const result = await hf.events.send(
    "order.created",
    { orderId: 456, amount: 99.99 },
    { idempotencyKey: "ord-456-v1" },
  );
  return NextResponse.json(result);
}
