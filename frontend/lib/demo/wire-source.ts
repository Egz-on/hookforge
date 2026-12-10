import type { DeliveryEvent, DeliveryState } from "@/lib/domain/types";

/**
 * The hero board's event source.
 *
 * `GET /ws/deliveries` is auth-gated and closes 4401 without an access JWT, so a
 * public page has nothing to subscribe to. Instead the board replays a seeded,
 * deterministic schedule through the same `DeliveryEvent` view-model the live
 * dashboard feed produces — same component, different source.
 */

export type WireFlow = "restrained" | "bold";

export interface WireDemoSource {
  /** Next scheduled delivery. */
  next(): DeliveryEvent;
  /** Milliseconds until the following spawn. */
  intervalMs(): number;
  /** The frame shown when motion is not welcome: no timers, still meaningful. */
  staticFrame(): DeliveryEvent[];
}

export interface WireDemoOptions {
  endpointCount: number;
  flow?: WireFlow;
  seed?: number;
}

/** Small deterministic PRNG — same seed, same schedule, every render. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Roughly the real-world mix: most land, some retry, a few never make it. */
function pickState(r: number): DeliveryState {
  if (r < 0.68) return "success";
  if (r < 0.86) return "retrying";
  if (r < 0.94) return "pending";
  return "failed";
}

export function createWireDemoSource({
  endpointCount,
  flow = "restrained",
  seed = 0x48_46_00_01,
}: WireDemoOptions): WireDemoSource {
  const random = mulberry32(seed);
  let id = 0;

  return {
    next(): DeliveryEvent {
      return {
        id: id++,
        endpointIndex: Math.floor(random() * endpointCount),
        state: pickState(random()),
        speed: 0.8 + random() * 0.3,
      };
    },

    intervalMs(): number {
      return flow === "bold" ? 320 + random() * 240 : 1000 + random() * 900;
    },

    staticFrame(): DeliveryEvent[] {
      const frame: DeliveryEvent[] = [
        { id: -1, endpointIndex: 0, state: "success", speed: 0 },
        { id: -2, endpointIndex: 1, state: "pending", speed: 0 },
        { id: -3, endpointIndex: 2, state: "retrying", speed: 0 },
      ];
      return frame.slice(0, endpointCount);
    },
  };
}
