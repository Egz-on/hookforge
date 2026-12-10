import type { WireFlow } from "@/lib/demo/wire-source";
import type { DeliveryState } from "@/lib/domain/types";

import { WireBoardCanvas } from "./wire-board-canvas";
import { WireBoardFrame } from "./wire-board-frame";

/**
 * "The wire" — the signature element. The chrome around the board is a server
 * component; only the board itself hydrates, and the static frame it renders is
 * passed down as children so that SVG never reaches the client bundle.
 */

/**
 * The four the simulation emits. `DeliveryState` also has `dead_letter`, which
 * the demo has no way to reach — a board that ran long enough to exhaust a
 * retry budget would be a very slow marketing animation — so it is typed as the
 * subset rather than given a legend entry nothing can ever light up.
 */
type BoardState = Exclude<DeliveryState, "dead_letter">;

const LEGEND: ReadonlyArray<{ state: BoardState; label: string }> = [
  { state: "success", label: "success" },
  { state: "pending", label: "pending" },
  { state: "retrying", label: "retrying" },
  { state: "failed", label: "failed" },
];

const CHIP_CLASS: Record<BoardState, string> = {
  success: "bg-success",
  pending: "bg-pending",
  retrying: "bg-retrying",
  failed: "bg-failed",
};

export interface WireBoardProps {
  flow?: WireFlow;
  seed?: number;
}

export function WireBoard({ flow, seed }: WireBoardProps) {
  return (
    <div className="border-hairline bg-panel shadow-panel relative overflow-hidden rounded-[18px] border">
      <div className="text-muted absolute top-[16px] left-[18px] z-[2] inline-flex items-center gap-2 font-mono text-[11px] tracking-[0.16em]">
        <span className="hf-blink-fast bg-failed size-2 rounded-full shadow-[0_0_10px_var(--status-failed)]" />
        {/* On a phone this label and the metrics opposite it would collide, and
            the metrics are the ones carrying information — the live dot alone
            still says "this board is running". */}
        <span className="hidden sm:inline">LIVE&nbsp;DELIVERY&nbsp;BOARD</span>
      </div>

      <WireBoardCanvas frame={<WireBoardFrame />} flow={flow} seed={seed} />

      <div className="border-hairline text-muted flex flex-wrap gap-4 border-t px-[18px] py-3 font-mono text-[11px]">
        {LEGEND.map(({ state, label }) => (
          <span key={state} className="inline-flex items-center gap-[7px]">
            <span className={`size-2 rounded-[2px] ${CHIP_CLASS[state]}`} />
            {label}
          </span>
        ))}
      </div>
    </div>
  );
}
