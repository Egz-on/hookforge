import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { ImageResponse } from "next/og";

/**
 * The Open Graph card template (decision #10): generated with `next/og` from
 * the same title string the `<title>` uses, in the Warm Editorial palette, so the
 * social card can never disagree with the page. Colours are restated as
 * literals because this renders in Satori at build time, where no stylesheet
 * exists — the names tie each one back to `globals.css`.
 *
 * Satori cannot read woff2, so the Geist faces are vendored as TTF under
 * `assets/fonts/og/` — display-face duty falls to Geist SemiBold here (the SEO
 * plan names Geist for OG rendering, and it keeps the card legible at thumbnail size).
 */

export const OG_SIZE = { width: 1200, height: 630 };

const INK = "#f6f1e9"; // --ink (Paper)
const TEXT = "#1a1613"; // --text
const MUTED = "#5c5249"; // --muted
const FAINT = "#6f655b"; // --faint
const ACCENT = "#8e1b1b"; // --accent
const HAIRLINE = "#e2d8c8"; // --hairline
const SUCCESS = "#2b773b"; // --status-success

async function font(file: string): Promise<ArrayBuffer> {
  const buffer = await readFile(join(process.cwd(), "assets", "fonts", "og", file));
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
}

export interface OgImageInput {
  /** Small mono line above the title ("DOCS", "PYTHON SDK"). */
  eyebrow: string;
  title: string;
  description?: string;
}

export async function ogImage({ eyebrow, title, description }: OgImageInput) {
  const [regular, semibold] = await Promise.all([
    font("Geist-Regular.ttf"),
    font("Geist-SemiBold.ttf"),
  ]);

  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        padding: 72,
        backgroundColor: INK,
        backgroundImage: `linear-gradient(${HAIRLINE} 1px, transparent 1px), linear-gradient(90deg, ${HAIRLINE} 1px, transparent 1px)`,
        backgroundSize: "48px 48px",
        fontFamily: "Geist",
        color: TEXT,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
        <div
          style={{
            width: 14,
            height: 14,
            borderRadius: 999,
            backgroundColor: SUCCESS,
          }}
        />
        <div style={{ fontSize: 28, fontWeight: 600, letterSpacing: "0.02em" }}>Hookforge</div>
        <div style={{ fontSize: 22, color: FAINT, letterSpacing: "0.14em", marginLeft: 14 }}>
          {eyebrow.toUpperCase()}
        </div>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 22, maxWidth: 980 }}>
        <div
          style={{
            fontSize: 68,
            fontWeight: 600,
            lineHeight: 1.08,
            letterSpacing: "-0.02em",
          }}
        >
          {title}
        </div>
        {description ? (
          <div style={{ fontSize: 30, lineHeight: 1.4, color: MUTED }}>{description}</div>
        ) : null}
      </div>

      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 18,
          fontSize: 24,
          color: FAINT,
        }}
      >
        <div style={{ color: MUTED }}>your app</div>
        <div style={{ color: ACCENT }}>─────▶</div>
        <div style={{ color: TEXT, fontWeight: 600 }}>hookforge</div>
        <div style={{ color: ACCENT }}>─────▶</div>
        <div style={{ color: MUTED }}>your endpoints</div>
      </div>
    </div>,
    {
      ...OG_SIZE,
      fonts: [
        { name: "Geist", data: regular, weight: 400, style: "normal" },
        { name: "Geist", data: semibold, weight: 600, style: "normal" },
      ],
    },
  );
}
