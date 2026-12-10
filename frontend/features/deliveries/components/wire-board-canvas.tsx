"use client";

import { useCallback, useEffect, useRef, type ReactNode } from "react";

import { useWireDemo } from "@/features/deliveries/hooks/use-wire-demo";
import { DEFAULT_WIRE_METRICS, successRate, type WireSimulation } from "@/lib/demo/wire-simulation";
import type { WireFlow } from "@/lib/demo/wire-source";
import type { DeliveryEvent, DeliveryState } from "@/lib/domain/types";

import {
  BOARD_HEIGHT,
  HUB_LABEL,
  SOURCE_LABEL,
  WIRE_ENDPOINTS,
  layoutWire,
  pointAt,
  type WireLayout,
} from "@/lib/wire/topology";

/** Fixed locale on both sides of hydration — `toLocaleString()` would drift. */
const NUMBER = new Intl.NumberFormat("en-US");

const INITIAL_DELIVERED = NUMBER.format(DEFAULT_WIRE_METRICS.delivered);
const INITIAL_RATE = `${successRate(DEFAULT_WIRE_METRICS).toFixed(1)}%`;

const TAIL_LENGTH = 0.14;
const GLOW_DURATION_MS = 900;
const HUB_RING_SPEED = 0.0006;
const MAX_DPR = 2;

interface BoardColors {
  hairline: string;
  accent: string;
  panel: string;
  raised: string;
  muted: string;
  faint: string;
  success: string;
  pending: string;
  retrying: string;
  failed: string;
  /**
   * The demo's source never emits one — exhausting a retry budget is not
   * something a marketing animation has time for — but `DeliveryState` includes
   * it, so `stateColor` is kept total rather than leaving one member of the
   * union to resolve to `undefined` and paint a transparent packet.
   */
  dead_letter: string;
  mono: string;
}

function readColors(element: HTMLElement): BoardColors {
  const styles = getComputedStyle(element);
  const read = (name: string) => styles.getPropertyValue(name).trim();
  return {
    hairline: read("--hairline"),
    accent: read("--accent"),
    panel: read("--panel"),
    raised: read("--raised"),
    muted: read("--muted"),
    faint: read("--faint"),
    success: read("--status-success"),
    pending: read("--status-pending"),
    retrying: read("--status-retrying"),
    failed: read("--status-failed"),
    dead_letter: read("--status-failed"),
    // next/font emits a hashed family name, so the stack has to be read, not guessed.
    mono: read("--font-mono") || "ui-monospace, monospace",
  };
}

function stateColor(colors: BoardColors, state: DeliveryState): string {
  return colors[state];
}

interface Glow {
  state: DeliveryState;
  startedAt: number;
}

export interface WireBoardCanvasProps {
  /** Server-rendered static frame; stays visible under reduced motion. */
  frame: ReactNode;
  flow?: WireFlow;
  seed?: number;
}

export function WireBoardCanvas({ frame, flow = "restrained", seed }: WireBoardCanvasProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const deliveredRef = useRef<HTMLSpanElement>(null);
  const rateRef = useRef<HTMLSpanElement>(null);

  const sizeRef = useRef({ width: 0, height: BOARD_HEIGHT });
  const contextRef = useRef<CanvasRenderingContext2D | null>(null);
  const layoutRef = useRef<WireLayout>(layoutWire(0, BOARD_HEIGHT));
  const colorsRef = useRef<BoardColors | null>(null);
  const glowsRef = useRef<Array<Glow | null>>(WIRE_ENDPOINTS.map(() => null));

  /* Sizing (DPR-aware) and token colors — both re-read on the events that can
     invalidate them, never per frame. */
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const context = canvas.getContext("2d");
    if (!context) return;
    contextRef.current = context;

    const relayout = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
      const rect = canvas.getBoundingClientRect();
      canvas.width = Math.max(1, Math.round(rect.width * dpr));
      canvas.height = Math.max(1, Math.round(rect.height * dpr));
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      sizeRef.current = { width: rect.width, height: rect.height };
      // The node graph depends on nothing but the box, so it is rebuilt here —
      // rebuilding it inside `paint` allocated a fresh one 60 times a second.
      layoutRef.current = layoutWire(rect.width, rect.height);
    };

    relayout();
    colorsRef.current = readColors(canvas);

    const resizeObserver = new ResizeObserver(relayout);
    resizeObserver.observe(canvas);

    // The theme toggle only flips an attribute; canvas colors don't cascade.
    const themeObserver = new MutationObserver(() => {
      colorsRef.current = readColors(canvas);
    });
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });

    return () => {
      resizeObserver.disconnect();
      themeObserver.disconnect();
    };
  }, []);

  const paint = useCallback((simulation: WireSimulation, now: number) => {
    const canvas = canvasRef.current;
    const colors = colorsRef.current;
    if (!canvas || !colors) return;

    const context = contextRef.current;
    if (!context) return;

    const { width, height } = sizeRef.current;
    const layout = layoutRef.current;
    const glows = glowsRef.current;

    context.clearRect(0, 0, width, height);

    /* wires */
    context.lineWidth = 1;
    context.strokeStyle = colors.hairline;
    const wire = (from: { x: number; y: number }, to: { x: number; y: number }) => {
      context.beginPath();
      context.moveTo(from.x, from.y);
      context.lineTo(to.x, to.y);
      context.stroke();
    };
    wire(layout.source, layout.hub);
    layout.endpoints.forEach((endpoint) => wire(layout.hub, endpoint));

    /* packets — under the nodes, so arrivals visually land *behind* the dot */
    context.save();
    simulation.packets.forEach((packet) => {
      const head = pointAt(layout, packet.event.endpointIndex, packet.t);
      const tail = pointAt(layout, packet.event.endpointIndex, Math.max(0, packet.t - TAIL_LENGTH));
      const color = stateColor(colors, packet.event.state);

      const gradient = context.createLinearGradient(tail.x, tail.y, head.x, head.y);
      gradient.addColorStop(0, "transparent");
      gradient.addColorStop(1, color);
      context.strokeStyle = gradient;
      context.lineWidth = 2.5;
      context.lineCap = "round";
      context.beginPath();
      context.moveTo(tail.x, tail.y);
      context.lineTo(head.x, head.y);
      context.stroke();

      context.shadowBlur = 12;
      context.shadowColor = color;
      context.fillStyle = color;
      context.beginPath();
      context.arc(head.x, head.y, 3.2, 0, Math.PI * 2);
      context.fill();
      context.shadowBlur = 0;
    });
    context.restore();

    /* hub's slowly rotating dashed ring */
    context.save();
    context.translate(layout.hub.x, layout.hub.y);
    context.rotate((now * HUB_RING_SPEED) % (Math.PI * 2));
    context.strokeStyle = colors.accent;
    context.globalAlpha = 0.55;
    context.lineWidth = 1.5;
    context.setLineDash([5, 7]);
    context.beginPath();
    context.arc(0, 0, layout.hub.r + 8, 0, Math.PI * 2);
    context.stroke();
    context.restore();

    /* nodes */
    const node = (n: { x: number; y: number; r: number }, fill: string, stroke: string) => {
      context.beginPath();
      context.arc(n.x, n.y, n.r, 0, Math.PI * 2);
      context.fillStyle = fill;
      context.fill();
      context.lineWidth = 1.5;
      context.strokeStyle = stroke;
      context.stroke();
    };

    node(layout.source, colors.panel, colors.hairline);
    node(layout.hub, colors.raised, colors.accent);
    context.fillStyle = colors.accent;
    context.beginPath();
    context.arc(layout.hub.x, layout.hub.y, 4.5, 0, Math.PI * 2);
    context.fill();

    layout.endpoints.forEach((endpoint, index) => {
      const glow = glows[index];
      let ring = colors.hairline;

      if (glow) {
        const elapsed = (now - glow.startedAt) / GLOW_DURATION_MS;
        if (elapsed >= 1) {
          glows[index] = null;
        } else {
          const color = stateColor(colors, glow.state);
          ring = color;
          context.save();
          context.globalAlpha = 1 - elapsed;
          context.strokeStyle = color;
          context.lineWidth = 2;
          context.beginPath();
          context.arc(endpoint.x, endpoint.y, endpoint.r + 4 + elapsed * 10, 0, Math.PI * 2);
          context.stroke();
          context.restore();
        }
      }

      node(endpoint, colors.panel, ring);

      if (glows[index]) {
        context.fillStyle = ring;
        context.beginPath();
        context.arc(endpoint.x, endpoint.y, 3.5, 0, Math.PI * 2);
        context.fill();
      }
    });

    /* labels */
    context.font = `600 10px ${colors.mono}`;
    context.textAlign = "center";
    context.fillStyle = colors.faint;
    context.fillText(SOURCE_LABEL, layout.source.x, layout.source.y + layout.source.r + 18);
    context.fillStyle = colors.muted;
    context.fillText(HUB_LABEL, layout.hub.x, layout.hub.y + layout.hub.r + 20);

    context.fillStyle = colors.faint;
    layout.endpoints.forEach((endpoint, index) => {
      const label = WIRE_ENDPOINTS[index] ?? "";
      const gap = endpoint.r + 9;
      // On a narrow board there is no room to the right — flip the label inward
      // rather than letting it clip at the panel edge.
      const fits = endpoint.x + gap + context.measureText(label).width <= width - 8;
      context.textAlign = fits ? "left" : "right";
      context.fillText(label, endpoint.x + (fits ? gap : -gap), endpoint.y + 4);
    });
  }, []);

  const handleArrive = useCallback((events: DeliveryEvent[], simulation: WireSimulation) => {
    const now = performance.now();
    events.forEach((event) => {
      glowsRef.current[event.endpointIndex] = { state: event.state, startedAt: now };
    });

    // Direct DOM writes: these tick many times a second and must not re-render.
    if (deliveredRef.current) {
      deliveredRef.current.textContent = NUMBER.format(simulation.metrics.delivered);
    }
    if (rateRef.current) {
      rateRef.current.textContent = `${successRate(simulation.metrics).toFixed(1)}%`;
    }
  }, []);

  const { animating } = useWireDemo({
    endpointCount: WIRE_ENDPOINTS.length,
    flow,
    seed,
    viewportRef: rootRef,
    onFrame: paint,
    onArrive: handleArrive,
  });

  return (
    <div ref={rootRef} className="relative" style={{ height: BOARD_HEIGHT }}>
      {/* Static frame: the pre-hydration picture, and the permanent one under
          reduced motion. It keeps the accessible description in either case. */}
      <div className="absolute inset-0" style={{ opacity: animating ? 0 : 1 }}>
        {frame}
      </div>

      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className="absolute inset-0 block size-full"
        style={{ opacity: animating ? 1 : 0 }}
      />

      <div className="absolute top-[14px] right-[18px] z-[2] flex gap-[22px] text-right">
        <div>
          <span
            ref={deliveredRef}
            className="text-text block font-mono text-[16px] font-semibold tabular-nums"
          >
            {INITIAL_DELIVERED}
          </span>
          <span className="text-faint block font-mono text-[10px] tracking-[0.12em]">
            DELIVERED
          </span>
        </div>
        <div>
          <span
            ref={rateRef}
            className="text-success block font-mono text-[16px] font-semibold tabular-nums"
          >
            {INITIAL_RATE}
          </span>
          <span className="text-faint block font-mono text-[10px] tracking-[0.12em]">SUCCESS</span>
        </div>
      </div>
    </div>
  );
}
