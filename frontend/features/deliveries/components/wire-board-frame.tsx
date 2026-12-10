import {
  BOARD_HEIGHT,
  HUB_LABEL,
  RADIUS,
  SOURCE_LABEL,
  STATE_VAR,
  WIRE_ENDPOINTS,
  layoutWire,
  pointAt,
} from "@/lib/wire/topology";

import type { DeliveryState } from "@/lib/domain/types";

/**
 * The board's first frame, rendered on the server.
 *
 * It does two jobs: the hero is meaningful before any JavaScript runs (and never
 * shifts when the canvas takes over), and it *is* the permanent board for anyone
 * who asked for reduced motion — in that case no canvas mounts and no timer ever
 * starts.
 *
 * Geometry note: node positions are fractions of the board's width and height,
 * exactly as `layoutWire` computes them for the canvas. Laying out against a
 * fixed viewBox would crop or letterbox on a narrow screen, so the wires live in
 * a percentage-space SVG that is deliberately stretched (`preserveAspectRatio
 * ="none"` maps x by width and y by height — precisely the fractional layout),
 * while the nodes, packets and labels are absolutely-positioned elements whose
 * pixel sizes stay circular at any width.
 */

const FROZEN: ReadonlyArray<{ endpointIndex: number; state: DeliveryState; t: number }> = [
  { endpointIndex: 0, state: "success", t: 1.4 },
  { endpointIndex: 1, state: "pending", t: 0.55 },
  { endpointIndex: 2, state: "retrying", t: 1.75 },
];

/** Endpoints caught mid-flash in the frozen moment. */
const FLASHING = new Map<number, DeliveryState>([
  [0, "success"],
  [2, "retrying"],
]);

const TAIL_LENGTH = 0.14;

/** `layoutWire(100, 100)` yields the fractions straight off as percentages. */
const PERCENT = layoutWire(100, 100);

function at(endpointIndex: number, t: number) {
  return pointAt(PERCENT, endpointIndex, t);
}

/** Centres a fixed-pixel dot on a percentage position. */
function dot(x: number, y: number, diameter: number): React.CSSProperties {
  return {
    left: `${x}%`,
    top: `${y}%`,
    width: diameter,
    height: diameter,
    marginLeft: -diameter / 2,
    marginTop: -diameter / 2,
  };
}

export function WireBoardFrame() {
  return (
    <div
      className="relative w-full"
      style={{ height: BOARD_HEIGHT }}
      role="img"
      aria-label="Delivery board: events flow from your app through Hookforge to the /orders, /payments and /emails endpoints."
    >
      <svg
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        className="absolute inset-0 size-full"
        aria-hidden="true"
      >
        <defs>
          {FROZEN.map((packet) => {
            const head = at(packet.endpointIndex, packet.t);
            const tail = at(packet.endpointIndex, packet.t - TAIL_LENGTH);
            return (
              <linearGradient
                key={packet.endpointIndex}
                id={`hf-tail-${packet.endpointIndex}`}
                gradientUnits="userSpaceOnUse"
                x1={tail.x}
                y1={tail.y}
                x2={head.x}
                y2={head.y}
              >
                <stop offset="0" stopColor={STATE_VAR[packet.state]} stopOpacity="0" />
                <stop offset="1" stopColor={STATE_VAR[packet.state]} stopOpacity="1" />
              </linearGradient>
            );
          })}
        </defs>

        <g stroke="var(--hairline)" strokeWidth="1" vectorEffect="non-scaling-stroke">
          <line x1={PERCENT.source.x} y1={PERCENT.source.y} x2={PERCENT.hub.x} y2={PERCENT.hub.y} />
          {PERCENT.endpoints.map((endpoint, index) => (
            <line
              key={index}
              x1={PERCENT.hub.x}
              y1={PERCENT.hub.y}
              x2={endpoint.x}
              y2={endpoint.y}
            />
          ))}
        </g>

        {FROZEN.map((packet) => {
          const head = at(packet.endpointIndex, packet.t);
          const tail = at(packet.endpointIndex, packet.t - TAIL_LENGTH);
          return (
            <line
              key={packet.endpointIndex}
              x1={tail.x}
              y1={tail.y}
              x2={head.x}
              y2={head.y}
              stroke={`url(#hf-tail-${packet.endpointIndex})`}
              strokeWidth="2.5"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
          );
        })}
      </svg>

      {/* packet heads */}
      {FROZEN.map((packet) => {
        const head = at(packet.endpointIndex, packet.t);
        return (
          <span
            key={packet.endpointIndex}
            aria-hidden="true"
            className="absolute rounded-full"
            style={{ ...dot(head.x, head.y, 6.4), background: STATE_VAR[packet.state] }}
          />
        );
      })}

      {/* source */}
      <span
        aria-hidden="true"
        className="border-hairline bg-panel absolute rounded-full border-[1.5px]"
        style={dot(PERCENT.source.x, PERCENT.source.y, RADIUS.source * 2)}
      />

      {/* hub: dashed ring, body, core */}
      <span
        aria-hidden="true"
        className="border-accent absolute rounded-full border-[1.5px] border-dashed opacity-55"
        style={dot(PERCENT.hub.x, PERCENT.hub.y, (RADIUS.hub + 8) * 2)}
      />
      <span
        aria-hidden="true"
        className="border-accent bg-raised absolute rounded-full border-[1.5px]"
        style={dot(PERCENT.hub.x, PERCENT.hub.y, RADIUS.hub * 2)}
      />
      <span
        aria-hidden="true"
        className="bg-accent absolute rounded-full"
        style={dot(PERCENT.hub.x, PERCENT.hub.y, 9)}
      />

      {/* endpoints */}
      {PERCENT.endpoints.map((endpoint, index) => {
        const state = FLASHING.get(index);
        const ring = state ? STATE_VAR[state] : "var(--hairline)";
        return (
          <span key={index} aria-hidden="true">
            {state ? (
              <span
                className="absolute rounded-full border-2 opacity-50"
                style={{
                  ...dot(endpoint.x, endpoint.y, (endpoint.r + 8) * 2),
                  borderColor: ring,
                }}
              />
            ) : null}
            <span
              className="bg-panel absolute rounded-full border-[1.5px]"
              style={{ ...dot(endpoint.x, endpoint.y, endpoint.r * 2), borderColor: ring }}
            />
            {state ? (
              <span
                className="absolute rounded-full"
                style={{ ...dot(endpoint.x, endpoint.y, 7), background: ring }}
              />
            ) : null}
          </span>
        );
      })}

      {/* labels */}
      {/* The canvas draws these by text *baseline* at +27px / +35px from the
          node centre. `leading-none` pins the line box to the 10px font size so
          the ascender lands on that same baseline — otherwise the labels shift a
          couple of pixels the moment the canvas fades in. */}
      <span
        aria-hidden="true"
        className="text-faint absolute -translate-x-1/2 font-mono text-[10px] leading-none font-semibold"
        style={{ left: `${PERCENT.source.x}%`, top: `calc(${PERCENT.source.y}% + 19px)` }}
      >
        {SOURCE_LABEL}
      </span>
      <span
        aria-hidden="true"
        className="text-muted absolute -translate-x-1/2 font-mono text-[10px] leading-none font-semibold"
        style={{ left: `${PERCENT.hub.x}%`, top: `calc(${PERCENT.hub.y}% + 27px)` }}
      >
        {HUB_LABEL}
      </span>
      {PERCENT.endpoints.map((endpoint, index) => (
        <span
          key={index}
          aria-hidden="true"
          /* Endpoints sit at 87% (= 13% from the right). On a phone there is no
             room to their right, so the label flips inward — the same thing the
             canvas renderer does once it measures the board. The percentages are
             literal because Tailwind only sees class strings it can read. */
          className="text-faint absolute right-[calc(13%+18px)] -translate-y-1/2 text-right font-mono text-[10px] font-semibold sm:right-auto sm:left-[calc(87%+18px)] sm:text-left"
          style={{ top: `${endpoint.y}%` }}
        >
          {WIRE_ENDPOINTS[index]}
        </span>
      ))}
    </div>
  );
}
