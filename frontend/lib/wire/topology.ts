import { PATH_LENGTH } from "@/lib/demo/wire-simulation";

/**
 * The board's geometry, shared by the server-rendered SVG frame and the canvas
 * renderer so the two are the same picture — the hydration swap is invisible.
 *
 * Moved from `features/deliveries/components` in Phase 4, when the live
 * dashboard board (the realtime slice) started needing the same layout as the
 * marketing demo — a feature slice may not reach into another's components, but
 * both may read `lib/`. Geometry only; anything that fetches or subscribes
 * stays in the slice that owns it.
 */

export const WIRE_ENDPOINTS = ["/orders", "/payments", "/emails"] as const;

export const SOURCE_LABEL = "YOUR APP";
export const HUB_LABEL = "HOOKFORGE";

export const BOARD_HEIGHT = 380;

export const RADIUS = { source: 9, hub: 15, endpoint: 9 } as const;

/** Fractions of the board's width/height. */
const SOURCE_X = 0.13;
const HUB_X = 0.5;
const ENDPOINT_X = 0.87;
const ENDPOINT_Y_TOP = 0.24;
const ENDPOINT_Y_BOTTOM = 0.76;

export interface Node {
  x: number;
  y: number;
  r: number;
}

export interface WireLayout {
  source: Node;
  hub: Node;
  endpoints: Node[];
}

/**
 * Vertical fractions for `count` endpoints, spread evenly across the band the
 * three-endpoint demo established — so the demo's `[0.24, 0.5, 0.76]` is the
 * `count === 3` case of the rule rather than a second copy of it. One endpoint
 * sits at the hub's own height; zero endpoints is a legal, empty column (a
 * fresh workspace), not an error.
 */
export function endpointYFractions(count: number): number[] {
  if (count <= 0) return [];
  if (count === 1) return [0.5];
  const span = ENDPOINT_Y_BOTTOM - ENDPOINT_Y_TOP;
  return Array.from({ length: count }, (_, index) => ENDPOINT_Y_TOP + (span * index) / (count - 1));
}

export function layoutWire(
  width: number,
  height: number,
  endpointCount: number = WIRE_ENDPOINTS.length,
): WireLayout {
  return {
    source: { x: width * SOURCE_X, y: height * 0.5, r: RADIUS.source },
    hub: { x: width * HUB_X, y: height * 0.5, r: RADIUS.hub },
    endpoints: endpointYFractions(endpointCount).map((fraction) => ({
      x: width * ENDPOINT_X,
      y: height * fraction,
      r: RADIUS.endpoint,
    })),
  };
}

/** Position of a packet at progress `t` (0→1 source→hub, 1→2 hub→endpoint). */
export function pointAt(
  layout: WireLayout,
  endpointIndex: number,
  t: number,
): { x: number; y: number } {
  const clamped = Math.max(0, Math.min(PATH_LENGTH, t));
  const [from, to] =
    clamped < 1
      ? [layout.source, layout.hub]
      : [layout.hub, layout.endpoints[endpointIndex] ?? layout.hub];
  const progress = clamped < 1 ? clamped : clamped - 1;

  return {
    x: from.x + (to.x - from.x) * progress,
    y: from.y + (to.y - from.y) * progress,
  };
}

export const STATE_VAR = {
  success: "var(--status-success)",
  pending: "var(--status-pending)",
  retrying: "var(--status-retrying)",
  failed: "var(--status-failed)",
  /**
   * The demo never produces one — a board that exhausted a retry budget would be
   * a very slow animation — but `DeliveryState` has five members and this map is
   * indexed by it, so the fifth is present rather than resolving to `undefined`
   * and painting a packet with no `stopColor` at all. Same red as `failed`, as
   * the pill has it.
   */
  dead_letter: "var(--status-failed)",
} as const;
