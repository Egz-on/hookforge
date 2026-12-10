// Hookforge + Express — send an event and receive-and-verify a webhook.
//
// Run:
//   npm install
//   HOOKFORGE_API_KEY=hf_live_... \
//   HOOKFORGE_BASE_URL=http://localhost:8000 \
//   HOOKFORGE_ENDPOINT_SECRET=whsec_... \
//   npm start

import express from "express";
import { Hookforge, SignatureVerificationError, webhooks } from "hookforge";

// Fail fast on missing config instead of crashing later on the first request.
for (const key of ["HOOKFORGE_API_KEY", "HOOKFORGE_ENDPOINT_SECRET"]) {
  if (!process.env[key]) {
    console.error(`missing required env var: ${key}`);
    process.exit(1);
  }
}

const hf = new Hookforge({
  apiKey: process.env.HOOKFORGE_API_KEY,
  baseUrl: process.env.HOOKFORGE_BASE_URL ?? "http://localhost:8000",
});
const ENDPOINT_SECRET = process.env.HOOKFORGE_ENDPOINT_SECRET;

const app = express();

// Express 4 does NOT forward a rejected async handler to error middleware — an
// unhandled rejection would crash the process. Wrap async handlers so rejections
// reach the error handler below.
const asyncHandler = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);

// Fan an event out to your registered endpoints.
app.post(
  "/send",
  express.json(),
  asyncHandler(async (_req, res) => {
    const result = await hf.events.send(
      "order.created",
      { orderId: 456, amount: 99.99 },
      { idempotencyKey: "ord-456-v1" },
    );
    res.json(result);
  }),
);

// Receive a webhook and verify its signature.
// RAW body on THIS route only — express.raw(), never the global express.json().
// (req.body is a Buffer, which is a Uint8Array — webhooks.verify accepts it directly.)
app.post(
  "/webhooks/hookforge",
  express.raw({ type: "application/json" }),
  asyncHandler(async (req, res) => {
    const signature = req.header("x-hookforge-signature") ?? "";
    try {
      const event = await webhooks.verify(req.body, signature, ENDPOINT_SECRET);
      // `event` is trusted. Delivery is at-least-once, so dedupe before acting.
      console.log("verified event:", event);
      res.sendStatus(200);
    } catch (err) {
      if (err instanceof SignatureVerificationError) {
        return res.sendStatus(400); // forged or replayed — reject
      }
      throw err; // unexpected — hand off to the error middleware (no crash)
    }
  }),
);

// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  console.error("request failed:", err);
  res.sendStatus(500);
});

app.listen(3000, () => console.log("listening on http://localhost:3000"));
