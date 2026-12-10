import { ImageResponse } from "next/og";

import { BrandMark } from "@/components/ui/brand-mark";

// Paper theme (the default) — the same values as `[data-theme="light"]`.
const PAPER = "#f6f1e9"; // --ink
const TEXT = "#1a1613"; // --text
const ACCENT = "#8e1b1b"; // --accent

/**
 * The hook mark on a paper tile, shared by `icon.tsx` (favicon) and
 * `apple-icon.tsx` (home screen). Colours are restated as literals — Satori sees
 * no stylesheet — and the geometry comes from the same `BrandMark` the header
 * uses, so the tab icon and the on-page logo cannot drift apart.
 */
export function iconTile(px: number) {
  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: PAPER,
        borderRadius: Math.round(px * 0.22),
      }}
    >
      <BrandMark size={Math.round(px * 0.8)} hookColor={ACCENT} dotColor={TEXT} />
    </div>,
    { width: px, height: px },
  );
}
