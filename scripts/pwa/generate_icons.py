#!/usr/bin/env python3
"""Generate every home-screen icon for Kǎ from one drawing.

Brand recipe
------------
Warm paper (#F4EFE4) + quiet ink dots, a honey sun, a mint flashcard peeking
out behind, and the vermilion seal (#F05D3A) with a cream 卡 in Noto Serif SC
Black. Crisp ink outlines and a hard offset shadow keep it tactile and legible
at 48 px.

Usage
-----
    python -m pip install pillow
    python scripts/pwa/generate_icons.py

The font (NotoSerifSC-Black.otf) is downloaded once to /tmp/ka-pwa-assets if it
is not already next to this script.
"""

from __future__ import annotations

import math
import urllib.request
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[2]
OUT_DIR = ROOT / "public" / "icons"
ASSET_DIR = Path("/tmp/ka-pwa-assets")
FONT_URL = (
    "https://raw.githubusercontent.com/notofonts/noto-cjk/main/"
    "Serif/SubsetOTF/SC/NotoSerifSC-Black.otf"
)
FONT_FILENAME = "NotoSerifSC-Black.otf"

# Brand palette
PAPER = "#F4EFE4"
INK = "#1C2A23"
ACCENT = "#F05D3A"
CREAM = "#FFF9EF"
HONEY = "#F6CE63"
HONEY_LIGHT = "#FFDC86"
MINT = "#BDE3CE"
MINT_DEEP = "#2F8E69"

# All geometry below is expressed in a 512 × 512 design space.
DESIGN = 512


def hex_rgb(value: str) -> tuple[int, int, int]:
    value = value.lstrip("#")
    return tuple(int(value[i : i + 2], 16) for i in (0, 2, 4))  # type: ignore[return-value]


def ensure_font() -> Path:
    local = Path(__file__).resolve().parent / "assets" / FONT_FILENAME
    if local.exists():
        return local
    cached = ASSET_DIR / FONT_FILENAME
    if not cached.exists():
        ASSET_DIR.mkdir(parents=True, exist_ok=True)
        print(f"Downloading {FONT_FILENAME} …")
        urllib.request.urlretrieve(FONT_URL, cached)
    return cached


def dot_background(size: int, scale: int, spacing: float = 24.0, radius: float = 1.3) -> Image.Image:
    """Full-bleed paper with a low-contrast dot grid (matches the app canvas)."""
    bg = Image.new("RGBA", (size, size), hex_rgb(PAPER) + (255,))
    draw = ImageDraw.Draw(bg)
    pr, pg, pb = hex_rgb(PAPER)
    ir, ig, ib = hex_rgb(INK)
    mix = 0.085
    dot = (round(pr + (ir - pr) * mix), round(pg + (ig - pg) * mix), round(pb + (ib - pb) * mix), 255)
    step = spacing * scale
    r = max(1, round(radius * scale))
    offset = step / 2
    y = offset
    while y < size + step:
        x = offset
        while x < size + step:
            draw.ellipse((x - r, y - r, x + r, y + r), fill=dot)
            x += step
        y += step
    return bg


def draw_star(
    draw: ImageDraw.ImageDraw,
    cx: float,
    cy: float,
    outer: float,
    inner: float,
    points: int = 4,
    rotation: float = 0.0,
    fill: tuple[int, int, int, int] | str = CREAM,
) -> None:
    coords: list[tuple[float, float]] = []
    for i in range(points * 2):
        angle = math.radians(rotation + i * 180 / points) - math.pi / 2
        radius = outer if i % 2 == 0 else inner
        coords.append((cx + math.cos(angle) * radius, cy + math.sin(angle) * radius))
    draw.polygon(coords, fill=fill)


def rounded_card_layer(
    *,
    canvas_units: float,
    width: float,
    height: float,
    radius: float,
    fill: str,
    border: float,
    scale: int,
    shadow: bool = True,
    shadow_dy: float = 15.0,
    shadow_dx: float = 0.0,
    details: callable | None = None,
) -> tuple[Image.Image, Image.Image | None, int]:
    """Return (shape layer, shadow layer, layer pixel size). All in SS units."""
    L = int(round(canvas_units * scale))
    shape = Image.new("RGBA", (L, L), (0, 0, 0, 0))
    d = ImageDraw.Draw(shape)
    x0, y0 = (canvas_units - width) / 2 * scale, (canvas_units - height) / 2 * scale
    x1, y1 = (canvas_units + width) / 2 * scale, (canvas_units + height) / 2 * scale
    d.rounded_rectangle(
        (x0, y0, x1, y1),
        radius=radius * scale,
        fill=fill,
        outline=INK,
        width=max(1, round(border * scale)),
    )
    if details is not None:
        details(d, (x0, y0, x1, y1), scale, canvas_units)

    shadow_layer = None
    if shadow:
        shadow_layer = Image.new("RGBA", (L, L), (0, 0, 0, 0))
        sd = ImageDraw.Draw(shadow_layer)
        sd.rounded_rectangle(
            (x0, y0, x1, y1),
            radius=radius * scale,
            fill=INK,
        )
    return shape, shadow_layer, L


def paste_rotated(
    base: Image.Image,
    layer: Image.Image,
    center: tuple[float, float],
    angle: float,
    scale: int,
    offset: tuple[float, float] = (0.0, 0.0),
) -> None:
    """Rotate around the layer centre (CCW degrees) and composite on base."""
    rotated = layer.rotate(angle, resample=Image.BICUBIC, expand=False)
    x = round((center[0] + offset[0]) * scale - rotated.width / 2)
    y = round((center[1] + offset[1]) * scale - rotated.height / 2)
    base.alpha_composite(rotated, (x, y))


def seal_details(font_path: Path, glyph_size: float, optical_dy: float = 0.0):
    """Draws 卡 centred optically inside its layer. Coordinates are layer-local."""

    def _draw(draw: ImageDraw.ImageDraw, box, scale: int, canvas_units: float) -> None:
        font = ImageFont.truetype(str(font_path), round(glyph_size * scale))
        bbox = font.getbbox("卡")
        tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
        cx = canvas_units * scale / 2
        cy = canvas_units * scale / 2 + optical_dy * scale
        tx = cx - tw / 2 - bbox[0]
        ty = cy - th / 2 - bbox[1]
        draw.text((tx, ty), "卡", font=font, fill=CREAM)

    return _draw


def mint_details(draw: ImageDraw.ImageDraw, box, scale: int, canvas_units: float) -> None:
    """A tiny cream sparkle on the back card, only seen up close."""
    cx, cy = canvas_units * 0.5, canvas_units * 0.5
    # local offset: upper-right of the hidden card, still visible past the seal
    draw_star(
        draw,
        cx + 58 * scale,
        cy - 84 * scale,
        26 * scale,
        8 * scale,
        points=4,
        rotation=8,
        fill=CREAM,
    )
    # three quiet dots along the lower edge (peeks on the right on larger sizes)
    for i in range(3):
        dx = (24 + i * 26) * scale
        dy = 104 * scale
        r = 5.5 * scale
        draw.ellipse((cx + dx - r, cy + dy - r, cx + dx + r, cy + dy + r), fill=MINT_DEEP)


def render_icon(
    size: int,
    *,
    font_path: Path,
    maskable: bool = False,
    simple: bool = False,
    supersample: int = 4,
) -> Image.Image:
    """Render one square icon at `size` px."""
    # Small sizes get extra supersampling so the glyph stays crisp.
    scale = supersample if size >= 128 else 8
    canvas = DESIGN * scale
    base = dot_background(canvas, scale)

    # Foreground composition is authored for the 512 canvas centered on the seal.
    if maskable:
        fg_scale = 0.84
        origin = (256.0, 256.0)
        # transform helper: design point → canvas point after scaling about (256,256)
        def tx(x: float, y: float) -> tuple[float, float]:
            return (origin[0] + (x - 256) * fg_scale, origin[1] + (y - 256) * fg_scale)
    else:
        fg_scale = 1.0
        def tx(x: float, y: float) -> tuple[float, float]:
            return (x, y)

    # ── Background warmth: full-bleed sun / arcs for maskable, contained for any ──
    draw = ImageDraw.Draw(base)
    if maskable:
        # Full-bleed accents that stay friendly after aggressive circle/squircle crops.
        r = 198 * scale
        cx, cy = 366 * scale, 138 * scale
        draw.ellipse((cx - r, cy - r, cx + r, cy + r), fill=HONEY)
        r2 = 46 * scale
        cx2, cy2 = 92 * scale, 430 * scale
        draw.ellipse((cx2 - r2, cy2 - r2, cx2 + r2, cy2 + r2), fill=hex_rgb(MINT) + (255,))
        # maskable sun stays vivid but soft; dot grid is already underneath
    else:
        # Honey sun peeking behind the deck (top-right)
        sun = Image.new("RGBA", (canvas, canvas), (0, 0, 0, 0))
        sd = ImageDraw.Draw(sun)
        sx, sy = tx(350, 156)
        sr = 148 * fg_scale * scale
        sd.ellipse((sx * scale - sr, sy * scale - sr, sx * scale + sr, sy * scale + sr), fill=HONEY)
        inner_r = sr * 0.74
        sd.ellipse(
            (sx * scale - inner_r, sy * scale - inner_r, sx * scale + inner_r, sy * scale + inner_r),
            fill=HONEY_LIGHT,
        )
        base.alpha_composite(sun)

    # A sliver of honey glow at the bottom-left for the non-maskable composition
    if not maskable and not simple:
        glow = Image.new("RGBA", (canvas, canvas), (0, 0, 0, 0))
        gd = ImageDraw.Draw(glow)
        gx, gy = tx(64, 444)
        gr = 54 * scale
        gd.ellipse((gx * scale - gr, gy * scale - gr, gx * scale + gr, gy * scale + gr), fill=hex_rgb(MINT) + (255,))
        base.alpha_composite(glow)

    # ── Back flashcard (mint) ──────────────────────────────────────────────────
    if not simple:
        back_center = tx(320, 238)
        # Build at effective scale so local details also scale.
        layer_units = 360 * fg_scale
        back_shape, back_shadow, _ = rounded_card_layer(
            canvas_units=layer_units,
            width=236 * fg_scale,
            height=296 * fg_scale,
            radius=56 * fg_scale,
            fill=MINT,
            border=13 * fg_scale,
            scale=scale,
            shadow=True,
            details=mint_details if not maskable else None,
        )
        # shadow offset in final pixels needs the same fg_scale
        paste_rotated(base, back_shadow, back_center, angle=-10.5, scale=scale, offset=(0, 14 * fg_scale))
        paste_rotated(base, back_shape, back_center, angle=-10.5, scale=scale)

    # ── Front seal (vermilion) + 卡 ────────────────────────────────────────────
    front_center = tx(234, 288)
    if simple:
        seal_w, seal_h, seal_r, border, glyph = 322, 322, 92, 16, 262
        angle = 5.0
        seal_center = (256, 260)
        shadow_dy = 14
    else:
        seal_w = 300 * fg_scale
        seal_h = 300 * fg_scale
        seal_r = 88 * fg_scale
        border = 14 * fg_scale
        glyph = 252 * fg_scale
        angle = 5.0
        shadow_dy = 16 * fg_scale

    layer_units = 380 * fg_scale if not simple else 380
    seal_shape, seal_shadow, _ = rounded_card_layer(
        canvas_units=layer_units,
        width=seal_w,
        height=seal_h,
        radius=seal_r,
        fill=ACCENT,
        border=border,
        scale=scale,
        shadow=True,
        details=seal_details(font_path, glyph, optical_dy=0.5),
    )
    paste_rotated(base, seal_shadow, front_center if not simple else seal_center, angle=angle, scale=scale, offset=(0, shadow_dy))
    paste_rotated(base, seal_shape, front_center if not simple else seal_center, angle=angle, scale=scale)

    # Small cream star accent near the top-left of the seal (close-up delight).
    if not simple and not maskable:
        star_layer = Image.new("RGBA", (canvas, canvas), (0, 0, 0, 0))
        std = ImageDraw.Draw(star_layer)
        star_cx, star_cy = tx(100, 128)
        sx, sy = star_cx * scale, star_cy * scale
        draw_star(std, sx, sy, 25 * scale, 9 * scale, points=4, rotation=12, fill=CREAM)
        # ink outline via slightly larger ink star underneath
        outline = Image.new("RGBA", (canvas, canvas), (0, 0, 0, 0))
        od = ImageDraw.Draw(outline)
        draw_star(od, sx, sy, 32 * scale, 13 * scale, points=4, rotation=12, fill=INK)
        base.alpha_composite(outline)
        base.alpha_composite(star_layer)

    # Downsample with a high-quality filter.
    result = base.resize((size, size), Image.Resampling.LANCZOS)
    return result.convert("RGB") if size == 180 else result


def build_preview(path: Path, font_path: Path) -> None:
    """A contact sheet for eyeballing sizes; lives in /tmp, never shipped."""
    big = render_icon(512, font_path=font_path)
    mask = render_icon(512, font_path=font_path, maskable=True)
    sheet = Image.new("RGB", (1180, 640), hex_rgb("#EDE7DA"))
    d = ImageDraw.Draw(sheet)
    sheet.paste(big.convert("RGB"), (24, 24))
    sheet.paste(mask.convert("RGB"), (560, 24))
    d.text((24, 548), "icon-512 (any)", fill=INK)
    d.text((560, 548), "icon-512 maskable", fill=INK)
    x = 24
    for s, label in [(192, "192"), (128, "128"), (96, "96"), (48, "48"), (32, "32")]:
        icon = big.resize((s, s), Image.Resampling.LANCZOS)
        sheet.paste(icon.convert("RGB"), (x, 574 - 0))
        x += s + 18
    sheet.save(path)


def main() -> None:
    font_path = ensure_font()
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    targets = {
        "icon-512.png": render_icon(512, font_path=font_path),
        "icon-192.png": render_icon(192, font_path=font_path),
        "icon-maskable-512.png": render_icon(512, font_path=font_path, maskable=True),
        "icon-maskable-192.png": render_icon(192, font_path=font_path, maskable=True),
        "apple-touch-icon.png": render_icon(180, font_path=font_path).convert("RGB"),
        "favicon-32.png": render_icon(
            32, font_path=font_path, simple=True
        ).convert("RGBA"),
    }

    for name, image in targets.items():
        path = OUT_DIR / name
        if name == "apple-touch-icon.png":
            image.save(path, "PNG", optimize=True)
        else:
            image.save(path, "PNG", optimize=True)
        print(f"wrote {path.relative_to(ROOT)}  {image.size[0]}×{image.size[1]}  {path.stat().st_size / 1024:.1f} KB  {image.mode}")

    preview = Path("/tmp/ka-icon-preview.png")
    build_preview(preview, font_path)
    print(f"preview: {preview}")


if __name__ == "__main__":
    main()
