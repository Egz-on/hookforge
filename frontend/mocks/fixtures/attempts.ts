import type { DeliveryAttemptDto } from "@/lib/api/dto";

import { DELIVERY_IDS } from "./deliveries";

/**
 * Keyed by delivery so the attempts endpoint can answer without scanning, and so
 * a delivery with no attempts yet (the queued one) is representable as an
 * absence rather than as an empty array somebody forgot to add.
 */
export const attemptFixtures: Record<string, DeliveryAttemptDto[]> = {
  [DELIVERY_IDS.landed]: [
    {
      id: "1b0e94a7-3c62-4d18-9f05-8a7e2c4b6d39",
      message_delivery_id: DELIVERY_IDS.landed,
      attempt_number: 1,
      attempted_at: "2026-07-21T09:14:22.275Z",
      http_status_code: 200,
      latency_ms: 143,
      response_body: '{"ok":true}',
      status: "success",
    },
  ],

  // The escalating backoff a timeline component has to render legibly.
  [DELIVERY_IDS.backingOff]: [
    {
      id: "3f7c21d8-6b40-49e5-8a13-0d5e9c2f7b64",
      message_delivery_id: DELIVERY_IDS.backingOff,
      attempt_number: 1,
      attempted_at: "2026-07-21T09:16:03.902Z",
      http_status_code: 503,
      latency_ms: 3871,
      response_body: "service unavailable",
      status: "failed",
    },
    {
      id: "0c94b7e2-8d51-4a36-b7f9-2e6a1d0c5384",
      message_delivery_id: DELIVERY_IDS.backingOff,
      attempt_number: 2,
      attempted_at: "2026-07-21T09:17:41.118Z",
      http_status_code: null,
      latency_ms: null,
      response_body: null,
      status: "timeout",
    },
    {
      id: "d5a86f30-1e79-4c02-93b4-6f8c7a2d0e51",
      message_delivery_id: DELIVERY_IDS.backingOff,
      attempt_number: 3,
      attempted_at: "2026-07-21T09:19:12.640Z",
      http_status_code: 503,
      latency_ms: 4120,
      response_body: "service unavailable",
      status: "failed",
    },
  ],

  [DELIVERY_IDS.deadLettered]: [
    {
      id: "6e2d0b95-7f18-4a43-8c60-3b9e5d1a2f78",
      message_delivery_id: DELIVERY_IDS.deadLettered,
      attempt_number: 1,
      attempted_at: "2026-07-21T08:31:05.443Z",
      http_status_code: 500,
      latency_ms: 8102,
      response_body: "internal server error",
      status: "failed",
    },
    {
      id: "b17f4c68-0a93-4e25-97d1-5c8b3e0f6a29",
      message_delivery_id: DELIVERY_IDS.deadLettered,
      attempt_number: 6,
      attempted_at: "2026-07-21T08:52:11.007Z",
      http_status_code: 500,
      latency_ms: 9987,
      response_body: "internal server error",
      status: "failed",
    },
  ],
};
