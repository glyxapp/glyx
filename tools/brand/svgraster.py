"""A small rasterizer for the flat SVGs hexball.py writes, to make GIFs without a browser.

Handles only what hexball.py draws: <path> with M/L/Q/Z, <polygon> and <circle>,
solid fills. Draws at 4x and scales down for antialiasing.
"""
import re

from PIL import Image, ImageDraw


def _shapes(svg):
    for m in re.finditer(r'<(path|polygon|circle)([^>]*)/>', svg):
        tag, attrs = m.groups()
        yield tag, dict(re.findall(r'([\w-]+)="([^"]*)"', attrs))


def _flatten(d):
    pts, cur, i = [], None, 0
    toks = re.findall(r'[MLQZ]|-?[\d.]+', d)
    while i < len(toks):
        t = toks[i]
        i += 1
        if t in "ML":
            cur = (float(toks[i]), float(toks[i + 1]))
            i += 2
            pts.append(cur)
        elif t == "Q":
            c = (float(toks[i]), float(toks[i + 1]))
            e = (float(toks[i + 2]), float(toks[i + 3]))
            i += 4
            for k in range(1, 9):
                s = k / 8
                pts.append(((1 - s) ** 2 * cur[0] + 2 * (1 - s) * s * c[0] + s * s * e[0],
                            (1 - s) ** 2 * cur[1] + 2 * (1 - s) * s * c[1] + s * s * e[1]))
            cur = e
    return pts


def render(svg, px, bg=None):
    """The 512x512 SVG as an image `px` wide: RGB on a `bg` background, or RGBA without one."""
    S = px * 4
    img = Image.new("RGB", (S, S), bg) if bg else Image.new("RGBA", (S, S), (0, 0, 0, 0))
    dr = ImageDraw.Draw(img)
    f = S / 512
    for tag, a in _shapes(svg):
        fill, stroke = a.get("fill"), a.get("stroke")
        if tag == "circle":
            cx, cy, r = (float(a[k]) * f for k in ("cx", "cy", "r"))
            dr.ellipse([cx - r, cy - r, cx + r, cy + r], fill=fill)
            continue
        if tag == "path":
            pts = _flatten(a["d"])
        else:
            pts = [tuple(map(float, p.split(","))) for p in a["points"].split()]
        pts = [(x * f, y * f) for x, y in pts]
        if len(pts) < 3:
            continue
        if fill and fill != "none":
            dr.polygon(pts, fill=fill, outline=stroke or None)
        elif stroke:
            dr.line(pts + [pts[0]], fill=stroke, width=max(1, int(float(a.get("stroke-width", 1)) * f)))
    if bg:
        return img.resize((px, px), Image.LANCZOS)
    # Premultiplied, so the transparent edges do not darken as they are averaged.
    return img.convert("RGBa").resize((px, px), Image.LANCZOS).convert("RGBA")


def gif(frames, path, px, bg):
    """frames: [(svg, milliseconds)]. One shared palette keeps the colours steady between frames."""
    ims = [render(s, px, bg) for s, _ in frames]
    strip = Image.new("RGB", (px, px * min(len(ims), 12)))
    for j, im in enumerate(ims[:: max(1, len(ims) // 12)][:12]):
        strip.paste(im, (0, j * px))
    pal = strip.quantize(colors=200, method=Image.Quantize.MEDIANCUT)
    out = [im.quantize(palette=pal, dither=Image.Dither.NONE) for im in ims]
    out[0].save(path, save_all=True, append_images=out[1:], duration=[ms for _, ms in frames],
                loop=0, optimize=True, disposal=1)
