"""The Glyx mark (docs/brand/README.md): an icosahedron, the solid of 20 faces, seen down a
3-fold axis, so that its outline is a pointy-top hexagon. Each triangular face has its corners
cut off (by a tenth of an edge) into a hexagon tile, the tiles part by a thin gap, and each is
coloured by the brand gradient along the diagonal and shaded lightly by a light from the top left
(LIGHT, light enough that the lower tiles stay bright on a dark background). The front triangle is
not shaded, a little lighter and a little larger (FOCUS), so the eye lands on it at every size.

Writes, in docs/brand:
- glyx-mark.svg (Vibrant), glyx-mark-<palette>.svg, glyx-mark-white.svg, glyx-mark-black.svg:
  the mark, vector, in a 512 box;
- glyx-mark-small.svg: the same with wider gaps, for 32 px and below (the title bar's #logo,
  the favicon), where the thin gaps close up;
- glyx-mark.png: 1024 px, transparent, the master npm run icon makes the app icons from;
- png/: each palette, white and black at 512 px, and 256 and 128 px;
- glyx-construction.svg, glyx-build-1-icosa.svg, glyx-build-2-cut.svg: for the brand sheet.

Run: python tools/brand/mark.py, node tools/brand/build.mjs, then npm run icon.
"""
import re
from pathlib import Path

import numpy as np

import hexball as hb
from svgraster import render

ROOT = Path(__file__).resolve().parents[2]
BRAND = ROOT / "docs" / "brand"
PNG = BRAND / "png"

POS = [t for t, _ in hb.STOPS]
# Each palette's ramp lies where the brand gradient's stops do.
RAMPS = {
    "vibrant": ["#00D4FF", "#2563FF", "#8B3DFF", "#FF2D9A", "#FF7A00", "#FFC400"],
    "blue":    ["#38E1FF", "#2F7BFF", "#2340C8", "#2F6BFF", "#3FA0FF", "#8FE3FF"],
    "violet":  ["#C4B5FD", "#8B5CF6", "#4C1DB8", "#9B4DFF", "#B98BFF", "#E3D4FF"],
    "green":   ["#2BE0F0", "#14B8A6", "#0F766E", "#16A34A", "#4ADE80", "#C6F45A"],
    "sunset":  ["#FFB86B", "#FF6A3D", "#D61F69", "#FF2D9A", "#FF7A00", "#FFC400"],
    "mono":    ["#A3ABBD", "#5B6478", "#1E2333", "#3A4256", "#5B6478", "#9AA3B5"],
}
CUT = 0.1                                # how far along each edge the corners are cut
GAP = {"mark": 0.95, "small": 0.88}      # each tile's size against its face's
CORNER = 0.18                            # corner rounding, as a share of the shorter edge
LIGHT = 0.12                             # how far the light darkens the tiles turned from it (navy)
FOCUS = (0.12, 1.08)                     # the front triangle: mixed with white, and grown
WHITE, BLACK = "#FFFFFF", "#0B1026"

FACES = hb.icosa_hexes(CUT)
VIEW = hb.icosa_view()


def draw(gap="mark", palette="vibrant", fill=None, faces=FACES, k=None, corner=CORNER):
    stops = list(zip(POS, RAMPS[palette]))
    focus = FOCUS if faces is FACES and k is None else None
    return hb.svg(hb.ball(faces, VIEW, k=k or GAP[gap], corner=corner, mono=fill, stops=stops, light=LIGHT,
                          focus=focus))


def fit():
    """Size the solid so that the mark stands 480 tall, centred in the 512 box."""
    hb.R, hb.CX, hb.CY = 222, 256, 256
    nums = np.array([float(n) for n in re.findall(r"-?\d+\.?\d*", " ".join(re.findall(r' d="([^"]+)"', draw())))])
    xs, ys = nums[0::2], nums[1::2]
    s = 480 / (ys.max() - ys.min())
    hb.R = 222 * s
    hb.CX = 256 - ((xs.max() + xs.min()) / 2 - 256) * s
    hb.CY = 256 - ((ys.max() + ys.min()) / 2 - 256) * s


def icosa_triangles():
    v, faces = hb.icosahedron()
    out = []
    for f in faces:
        pts = v[list(f)]
        out.append(("tri", hb.ordered(pts, pts.mean(0) / np.linalg.norm(pts.mean(0)))))
    return out


def construction():
    """The mark, faded, under the icosahedron's front edges and its hexagon outline."""
    v, faces = hb.icosahedron()
    p = v @ VIEW.T
    pt = lambda i: hb.to2d(p[i])
    edges = set()
    for f in faces:
        n = hb.normal(p[list(f)])
        if n[2] > 0:
            for a, b in ((f[0], f[1]), (f[1], f[2]), (f[0], f[2])):
                edges.add((min(a, b), max(a, b)))
    rim = sorted([i for i in range(12) if abs(p[i][2]) < 0.3], key=lambda i: np.arctan2(p[i][1], p[i][0]))
    front = [i for i in range(12) if p[i][2] > 0]
    body = draw()[draw().index(">") + 1:-len("</svg>")]
    lines = "".join(f'<path d="M{pt(a)[0]:.1f} {pt(a)[1]:.1f}L{pt(b)[0]:.1f} {pt(b)[1]:.1f}"/>' for a, b in sorted(edges))
    hexagon = "M" + "L".join(f"{pt(i)[0]:.1f} {pt(i)[1]:.1f}" for i in rim) + "Z"
    dots = "".join(f'<circle cx="{pt(i)[0]:.1f}" cy="{pt(i)[1]:.1f}" r="5"/>' for i in sorted(set(rim) | set(front)))
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">{body}'
            '<rect width="512" height="512" fill="#fff" opacity=".6"/>'
            f'<path d="{hexagon}" fill="none" stroke="#4B3CA6" stroke-width="2" stroke-dasharray="6 5"/>'
            f'<g stroke="#0B1026" stroke-width="1.5" stroke-dasharray="4 4">{lines}</g>'
            f'<g fill="#fff" stroke="#4B3CA6" stroke-width="2">{dots}</g></svg>')


def write(name, text):
    (BRAND / name).write_text(text + "\n", encoding="utf8")


def main():
    fit()
    PNG.mkdir(parents=True, exist_ok=True)
    for key in RAMPS:
        write(f"glyx-mark-{key}.svg", draw(palette=key))
        render(draw(palette=key), 512).save(PNG / f"glyx-mark-{key}-512.png", optimize=True)
    write("glyx-mark.svg", draw())
    write("glyx-mark-small.svg", draw("small"))
    for key, colour in (("white", WHITE), ("black", BLACK)):
        write(f"glyx-mark-{key}.svg", draw(fill=colour))
        render(draw(fill=colour), 512).save(PNG / f"glyx-mark-{key}-512.png", optimize=True)
    for size in (256, 128):
        render(draw(), size).save(PNG / f"glyx-mark-{size}.png", optimize=True)
    render(draw(), 1024).save(BRAND / "glyx-mark.png", optimize=True)
    write("glyx-build-1-icosa.svg", draw(faces=icosa_triangles(), k=0.97, corner=0.06))
    write("glyx-build-2-cut.svg", draw(faces=FACES, k=1.0, corner=0.0))
    write("glyx-construction.svg", construction())
    print("mark files written")


if __name__ == "__main__":
    main()
