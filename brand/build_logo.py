"""Generate Hookforge brand SVGs into <repo>/brand.

Usage: uv run --no-project --with fonttools --with brotli --with uharfbuzz \
    python brand/build_logo.py . path/to/Fraunces-latin.woff2

Fraunces comes from Google Fonts via next/font, so it is not vendored; pass any
copy of the variable font (the build cache keeps one under frontend/.next/static/media).
"""

import sys
from pathlib import Path

import uharfbuzz as hb
from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont

REPO = Path(sys.argv[1])
OUT = REPO / "brand"
FONT = Path(sys.argv[2])
AXES = {"wght": 600, "opsz": 36}  # font-semibold, display optical size

PALETTES = {
    # Warm Editorial tokens from frontend/app/globals.css: hook = --accent, dot/name = --text
    "dark": {"hook": "#c23b36", "dot": "#f2ebe0"},  # on the dark --ink #14110f
    "light": {"hook": "#8e1b1b", "dot": "#1a1613"},  # on paper #f6f1e9
}
PAPER = "#f6f1e9"


def hook(col: str, dot: str) -> str:
    """The mark on a 64x64 grid: a hook (eye, shank, bend, barbed point) cradling the signal dot."""
    return (
        '<g transform="translate(-2 3)">'
        f'<circle cx="22" cy="9.5" r="5" fill="none" stroke="{col}" stroke-width="4.5"/>'
        f'<path d="M22 14.5V37a14 14 0 0 0 28 0v-6" fill="none" stroke="{col}" stroke-width="7" stroke-linecap="round"/>'
        f'<path d="M46.5 32v-5l-5 4.5 12-15.5v16z" fill="{col}" stroke="{col}" stroke-linejoin="round"/>'
        f'<circle cx="36" cy="38" r="5.5" fill="{dot}"/>'
        "</g>"
    )


def svg(view_box: str, body: str, w: float, h: float, title: str = "Hookforge") -> str:
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{view_box}" width="{w:g}" height="{h:g}" '
        f'role="img" aria-label="{title}"><title>{title}</title>{body}</svg>\n'
    )


def wordmark(text: str, size: float, tracking_em: float = -0.01):
    """Shape with HarfBuzz (kerning) and outline with fontTools. Returns (path_d, bounds, advance)."""
    import io
    from fontTools.varLib.instancer import instantiateVariableFont

    tt = instantiateVariableFont(TTFont(FONT), AXES)
    tt.flavor = None  # woff2 -> plain sfnt, which HarfBuzz can read
    bio = io.BytesIO()
    tt.save(bio)
    data = bio.getvalue()
    tt = TTFont(io.BytesIO(data))
    upem = tt["head"].unitsPerEm
    face = hb.Face(hb.Blob(data))
    font = hb.Font(face)
    buf = hb.Buffer()
    buf.add_str(text)
    buf.guess_segment_properties()
    hb.shape(font, buf, {"kern": True, "liga": True})
    gs = tt.getGlyphSet()
    order = tt.getGlyphOrder()
    s = size / upem
    pen = SVGPathPen(gs, ntos=lambda v: f"{v:.2f}".rstrip("0").rstrip("."))
    bpen = BoundsPen(gs)
    x = 0.0
    for info, pos in zip(buf.glyph_infos, buf.glyph_positions):
        name = order[info.codepoint]
        # font units -> px, flip y (baseline at y=0)
        t = (s, 0, 0, -s, x + pos.x_offset * s, -pos.y_offset * s)
        gs[name].draw(TransformPen(pen, t))
        gs[name].draw(TransformPen(bpen, t))
        x += pos.x_advance * s + tracking_em * size
    return pen.getCommands(), bpen.bounds, x


def main() -> None:
    OUT.mkdir(exist_ok=True)

    # 1. Marks (64 grid)
    for name, p in PALETTES.items():
        (OUT / f"hookforge-mark-{name}.svg").write_text(
            svg("0 0 64 64", hook(p["hook"], p["dot"]), 64, 64)
        )
    (OUT / "hookforge-mark-mono.svg").write_text(
        svg("0 0 64 64", hook("currentColor", "currentColor"), 64, 64)
    )

    # 2. App icon / favicon tile (paper, as app/icon-tile.tsx renders it)
    light = PALETTES["light"]
    tile = (
        f'<rect width="64" height="64" rx="14" fill="{PAPER}"/>'
        f'<g transform="translate(6.4 6.4) scale(.8)">{hook(light["hook"], light["dot"])}</g>'
    )
    (OUT / "hookforge-icon.svg").write_text(svg("0 0 64 64", tile, 512, 512))

    # 3. Horizontal lockup: mark + outlined "hookforge"
    d, (x0, y0, x1, y1), _ = wordmark("Hookforge", 46)
    # Mark's drawn extent inside its 64 box: x 12.75..52, y 5.75..57.5 (centre y ~31.6).
    mark_left, mark_right, mark_cy = 12.5, 52.25, 31.6
    gap = 14
    # Optically centre the x-height+ascender block (top of 'h' to baseline) on the mark.
    tx = mark_right + gap - x0
    ty = mark_cy - (y0 + 0) / 2  # y0 = ascender top (negative), baseline = 0
    width = tx + x1 + 2
    for name, p in PALETTES.items():
        body = (
            hook(p["hook"], p["dot"])
            + f'<path transform="translate({tx:.2f} {ty:.2f})" d="{d}" fill="{p["dot"]}"/>'
        )
        vb = f"{mark_left} 0 {width - mark_left:.2f} 64"
        (OUT / f"hookforge-logo-{name}.svg").write_text(
            svg(vb, body, round(width - mark_left), 64)
        )
    print("descender bottom", y1 + ty, "width", width - mark_left)


if __name__ == "__main__":
    main()
