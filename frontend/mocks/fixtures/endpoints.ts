import type { EndpointCreatedDto, EndpointDto, EndpointUpdateDto } from "@/lib/api/dto";

/**
 * The endpoint directory — a **mutable** store, unlike the read-only fixtures
 * this file used to be.
 *
 * Phase 3 is the first phase that writes: registering an endpoint has to make it
 * appear in the next list read, editing it has to persist, deleting it has to
 * remove it. A mock that answered every request from a frozen array could not
 * test an optimistic mutation at all — the rollback and the reconciliation look
 * identical when the server's answer never changes.
 *
 * Module scope is the store, exactly as `users.ts` has it: every consumer (the
 * Vitest node server, the `next dev` instrumentation server, the browser worker)
 * imports the same module, so the handlers close over one directory rather than
 * three that drift.
 */

/**
 * `satisfies` rather than a type annotation: the literal keeps its exact shape
 * for handlers to filter on, while a contract change still breaks the fixture at
 * compile time instead of producing a mock that lies about the API.
 */
export const ENDPOINT_IDS = {
  orders: "6f1c9a2e-5b47-4d0e-9c31-2a8f7b6d41c5",
  ops: "b3d47e18-0a52-4f96-8c7d-1e5b9a2c6403",
  staging: "9a2f5d61-7c38-4b0a-95e2-6d41c8f3b70e",
} as const;

export const endpointFixtures = [
  {
    id: ENDPOINT_IDS.orders,
    url: "https://api.acme.example/hooks/orders",
    event_types: ["order.created", "order.updated", "order.cancelled"],
    is_active: true,
    failure_count: 0,
    created_at: "2026-05-02T11:20:04.000Z",
  },
  {
    id: ENDPOINT_IDS.ops,
    url: "https://ops.northwind.example/webhooks/hookforge",
    event_types: ["order.created", "invoice.paid"],
    is_active: true,
    failure_count: 3,
    created_at: "2026-06-17T08:45:39.512Z",
  },
  {
    // Disabled by the failure counter — the surface an endpoints list has to show.
    id: ENDPOINT_IDS.staging,
    url: "https://staging.zephyr.example/ingest",
    event_types: ["invoice.paid"],
    is_active: false,
    failure_count: 12,
    created_at: "2026-07-09T16:02:57.881Z",
  },
] satisfies EndpointDto[];

/**
 * The live directory. Seeded from the literal above and reset between tests, so
 * a spec that registers an endpoint cannot change what the next one sees.
 */
let endpoints: EndpointDto[] = [...endpointFixtures];

export function listEndpointRows(): EndpointDto[] {
  // A copy, so a handler that sorts or splices its result cannot reorder the
  // store as a side effect.
  return [...endpoints];
}

export function findEndpointRow(id: string): EndpointDto | null {
  return endpoints.find((endpoint) => endpoint.id === id) ?? null;
}

/**
 * The 201 body, secret included — the one response in the contract that carries
 * one.
 *
 * The secret is generated here and **not** stored: the real backend keeps a hash
 * and can never show the value again, and a mock that kept the plaintext around
 * would make it possible to write a passing test for a "reveal it again" feature
 * the API does not have.
 */
export function createEndpointRow(body: {
  url: string;
  event_types: string[];
  secret?: string | null;
}): EndpointCreatedDto {
  const endpoint: EndpointDto = {
    id: crypto.randomUUID(),
    url: body.url,
    event_types: [...body.event_types],
    is_active: true,
    failure_count: 0,
    created_at: new Date().toISOString(),
  };

  // Newest first, matching the order the console renders and the order an
  // optimistic insert assumes.
  endpoints = [endpoint, ...endpoints];

  return { ...endpoint, secret: body.secret || generateSecret() };
}

export function updateEndpointRow(id: string, patch: EndpointUpdateDto): EndpointDto | null {
  const existing = findEndpointRow(id);
  if (existing === null) return null;

  const updated: EndpointDto = {
    ...existing,
    ...(patch.url === undefined || patch.url === null ? null : { url: patch.url }),
    ...(patch.event_types === undefined || patch.event_types === null
      ? null
      : { event_types: [...patch.event_types] }),
    ...(patch.is_active === undefined || patch.is_active === null
      ? null
      : {
          is_active: patch.is_active,
          // Re-activating resets the counter, which is what `Endpoint.activate()`
          // does in the domain — a mock that left it at 12 would show a
          // re-enabled endpoint one failure from being disabled again.
          ...(patch.is_active ? { failure_count: 0 } : null),
        }),
  };

  endpoints = endpoints.map((endpoint) => (endpoint.id === id ? updated : endpoint));
  return updated;
}

export function deleteEndpointRow(id: string): boolean {
  const before = endpoints.length;
  endpoints = endpoints.filter((endpoint) => endpoint.id !== id);
  return endpoints.length < before;
}

/** Every active endpoint subscribed to a type — the fan-out `/events/send` performs. */
export function subscribersOf(eventType: string): EndpointDto[] {
  return endpoints.filter(
    (endpoint) => endpoint.is_active && endpoint.event_types.includes(eventType),
  );
}

/** `whsec_` + 32 hex characters, the shape the backend's generator produces. */
function generateSecret(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return `whsec_${[...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

export function resetEndpointStore(): void {
  endpoints = [...endpointFixtures];
}
