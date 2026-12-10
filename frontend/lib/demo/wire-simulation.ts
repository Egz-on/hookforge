import { createWireDemoSource, type WireDemoOptions } from "@/lib/demo/wire-source";
import { isLanded, type DeliveryEvent } from "@/lib/domain/types";

/**
 * Pure, DOM-free simulation of the hero board. Keeping it framework-free means
 * the timing rules are testable without a canvas, and the React hook above it
 * only has to decide *when* to advance — never *what happens*.
 */

/** A packet walks t: 0→1 source→hub, 1→2 hub→endpoint. */
export const PATH_LENGTH = 2;

/** Beyond this the board reads as noise rather than signal. */
const MAX_CONCURRENT_PACKETS = 26;

/** Long frames (tab wake-up, GC pause) must not teleport packets. */
const MAX_FRAME_SECONDS = 0.05;

export interface Packet {
  readonly event: DeliveryEvent;
  t: number;
}

export interface WireMetrics {
  /** Lifetime deliveries, the headline counter. */
  delivered: number;
  /** Denominator for the success rate. */
  attempts: number;
  /** Attempts that eventually got a 2xx. */
  landed: number;
}

export interface WireSimulation {
  readonly packets: readonly Packet[];
  readonly metrics: Readonly<WireMetrics>;
  /** Advance by `dt` seconds; returns the deliveries that landed this tick. */
  advance(dt: number): DeliveryEvent[];
  /** Freeze a representative mid-flight moment (reduced motion, no timers). */
  freeze(): void;
}

export interface WireSimulationOptions extends WireDemoOptions {
  initialMetrics?: WireMetrics;
}

/**
 * The board opens on a plausible history rather than zeroes. Exported so the
 * server-rendered metric overlay shows exactly what the simulation will start
 * counting up from — two hardcoded copies would drift.
 */
export const DEFAULT_WIRE_METRICS: WireMetrics = {
  delivered: 12_840,
  attempts: 4_000,
  landed: 3_968,
};

export function createWireSimulation({
  endpointCount,
  flow,
  seed,
  initialMetrics = DEFAULT_WIRE_METRICS,
}: WireSimulationOptions): WireSimulation {
  const source = createWireDemoSource({ endpointCount, flow, seed });
  const packets: Packet[] = [];
  const metrics: WireMetrics = { ...initialMetrics };

  let untilNextSpawn = source.intervalMs() / 1000;

  return {
    packets,
    metrics,

    advance(dt: number): DeliveryEvent[] {
      const step = Math.min(dt, MAX_FRAME_SECONDS);

      untilNextSpawn -= step;
      if (untilNextSpawn <= 0) {
        untilNextSpawn = source.intervalMs() / 1000;
        if (packets.length < MAX_CONCURRENT_PACKETS) {
          packets.push({ event: source.next(), t: 0 });
        }
      }

      const arrived: DeliveryEvent[] = [];
      for (let i = packets.length - 1; i >= 0; i--) {
        const packet = packets[i];
        if (!packet) continue;

        packet.t += packet.event.speed * step;
        if (packet.t < PATH_LENGTH) continue;

        arrived.push(packet.event);
        metrics.delivered += 1;
        metrics.attempts += 1;
        if (isLanded(packet.event.state)) metrics.landed += 1;
        packets.splice(i, 1);
      }
      return arrived;
    },

    freeze(): void {
      packets.length = 0;
      const frozenAt = [1.4, 0.55, 1.75];
      source.staticFrame().forEach((event, index) => {
        packets.push({ event, t: frozenAt[index] ?? 1 });
      });
    },
  };
}

export function successRate(metrics: WireMetrics): number {
  return metrics.attempts === 0 ? 0 : (metrics.landed / metrics.attempts) * 100;
}
