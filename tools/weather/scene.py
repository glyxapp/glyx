"""Builds the first set of pictures of the Weather scene widget from the paintings in
docs/weather-scene/src/ (docs/weather-scene/gpt-brief.md says how those are made): the land as one
picture. The widget now has the land in five distances, painted anew (the brief, "Bản chia lớp"),
and keeps of this set the sun, the moon and the swans. So this writes to src/built/, never over the
widget's own pictures (plugins/glyx.scene/scene/): copy from there what is wanted.

    python tools/weather/scene.py

The land is a panorama, three times as wide as tall: the cabin's plate (src/main/day.png) on the
right, and on the left the bare shore that continues it (src/fill/day.png), mirrored so that the
two meet on the edge they share. That panorama by day is put on a sheet, src/pano/day.png (its
upper half; the lower half is empty), which is what the other lights are painted from: noon
(the day again, as one picture without the line where the plates meet), dawn, golden, night,
snow-day, snow-night, each a sheet in src/pano/ too, so the two halves are relit as one picture. Each is cut from its sheet, cleaned of the faint alpha left in its sky and of
what a relighting painted there (it keeps the skyline of the day), given back some colour and
edge, most of it around the cabin, and saved as WebP.

The skies (src/sky/) are saved smaller, as they are soft. The sheets of things (src/orbs.png:
the sun, the low sun, the moon; src/clouds.png; src/swans.png) are cut into their things, one
file each. Prints what scene.js needs to know of them: the colour of each panorama's ground
where the picture ends (it continues in that colour under the hours), and the width over the
height of each cloud and swan.
"""
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageChops, ImageEnhance, ImageFilter, ImageOps

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "docs" / "weather-scene" / "src"
OUT = SRC / "built"
LIGHTS = ["day", "dawn", "golden", "night", "snow-day", "snow-night"]
HALF = (768, 512)
PANO = (HALF[0] * 2, HALF[1])
# The pictures are drawn in bright, clean colour already; scaled down they lose some edge, which
# each is given back, with a touch of colour for the nights and skies (ImageEnhance factors; 1
# leaves it as drawn).
VIVID = {"land": (1.0, 1.02, 1.2), "night": (1.04, 1.02, 1.2), "snow-night": (1.04, 1.02, 1.2), "sky": (1.04, 1.02, 1.0), "sky-night": (1.04, 1.04, 1.1)}


def vivid(im, colour, contrast, sharp):
    """`im` with more colour, contrast and edge; its alpha as it was."""
    alpha = im.getchannel("A") if im.mode == "RGBA" else None
    rgb = im.convert("RGB")
    for enhance, by in ((ImageEnhance.Color, colour), (ImageEnhance.Contrast, contrast), (ImageEnhance.Sharpness, sharp)):
        rgb = enhance(rgb).enhance(by)
    if alpha:
        rgb.putalpha(alpha)
    return rgb


def keyed(im, floor=24):
    """RGBA with a clean alpha: flat green (#00FF00) keyed out, near-transparent made transparent."""
    im = im.convert("RGBA")
    px = im.load()
    w, h = im.size
    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            if a < floor or (g > 200 and r < 90 and b < 90):
                px[x, y] = (0, 0, 0, 0)
    return im


# The cabin is what the picture is about: away from it (its place in the panorama, and how far
# its light reaches, of the width) the land is a little quieter, less colour and contrast.
FOCUS = (0.83, 0.74, 0.4)
QUIET = (0.9, 0.97, 1.0)


def focused(pano):
    """`pano` at its full strength around the cabin, easing to a quieter version of itself."""
    w, h = pano.size
    near = Image.new("L", (w, h), 0)
    r = int(FOCUS[2] * w)
    spot = Image.radial_gradient("L").resize((2 * r, 2 * r)).point(lambda d: round(255 * min(1, max(0, (255 - d) / 150))))
    near.paste(spot, (int(FOCUS[0] * w) - r, int(FOCUS[1] * h) - r))
    out = Image.composite(pano.convert("RGB"), vivid(pano, *QUIET).convert("RGB"), near)
    out.putalpha(pano.getchannel("A"))
    return out


def day():
    """The panorama by day, from the two plates; also written on its sheet for the relightings."""
    main, fill = SRC / "main" / "day.png", SRC / "fill" / "day.png"
    if not main.exists() or not fill.exists():
        return None
    pano = Image.new("RGBA", PANO)
    pano.paste(ImageOps.mirror(keyed(Image.open(fill)).resize(HALF, Image.LANCZOS)), (0, 0))
    pano.paste(keyed(Image.open(main)).resize(HALF, Image.LANCZOS), (HALF[0], 0))
    sheet = Image.new("RGBA", (PANO[0], PANO[1] * 2))
    sheet.paste(pano, (0, 0))
    (SRC / "pano").mkdir(exist_ok=True)
    sheet.save(SRC / "pano" / "day.png")
    return pano


def land():
    """The panoramas, each with the colour of its ground's last row."""
    (OUT / "land").mkdir(parents=True, exist_ok=True)
    base = day()
    # The skyline every light is cut to: the day's, as repainted in one piece when it is.
    if base and (SRC / "pano" / "noon.png").exists():
        base = keyed(Image.open(SRC / "pano" / "noon.png")).resize((PANO[0], PANO[1] * 2), Image.LANCZOS).crop((0, 0, *PANO))
    ground = {}
    for name in LIGHTS if base else []:
        # The day itself is repainted as one picture too (noon.png), so that no line shows
        # where its two plates meet; without that, it is the two plates as they are.
        path = SRC / "pano" / ("noon.png" if name == "day" else f"{name}.png")
        if not path.exists():
            if name != "day":
                continue
            pano = base
        else:
            pano = keyed(Image.open(path)).resize((PANO[0], PANO[1] * 2), Image.LANCZOS).crop((0, 0, *PANO))
            pano.putalpha(ImageChops.darker(pano.getchannel("A"), base.getchannel("A")))
        pano = focused(vivid(pano, *VIVID.get(name, VIVID["land"])))
        pano.save(OUT / "land" / f"{name}.webp", "WEBP", quality=82, method=6)
        row = [pano.getpixel((x, PANO[1] - 3))[:3] for x in range(0, PANO[0], 8)]
        ground[name] = "".join(f"{round(sum(c[i] for c in row) / len(row)):02x}" for i in range(3))
    return ground


def water():
    """Where the lake shows the sky, from the day's panorama: a mask (white, its alpha the water)
    for what the water reflects (scene.css .sc-refl), whole and for the halves to its left, as the
    strips lay them, plain and mirrored."""
    path = SRC / "pano" / "noon.png"
    if not path.exists():
        return
    pano = np.asarray(keyed(Image.open(path)).resize((PANO[0], PANO[1] * 2), Image.LANCZOS).crop((0, 0, *PANO))).astype(int)
    r, g, b, a = (pano[..., i] for i in range(4))
    rows = (np.arange(PANO[1]) / PANO[1])[:, None]
    # Sky-blue water between the far shore and the near one: not the trees, the lily pads, the
    # boats, nor the trees' own reflections.
    lake = (a > 200) & (b > r + 60) & (b > g + 10) & (b > 120) & (rows > 0.6) & (rows < 0.86)
    alpha = Image.fromarray((lake * 255).astype("uint8")).filter(ImageFilter.MaxFilter(3)).filter(ImageFilter.MinFilter(3)).filter(ImageFilter.GaussianBlur(1.2))
    mask = Image.new("RGBA", PANO, (255, 255, 255, 0))
    mask.putalpha(alpha)
    mask = mask.resize((PANO[0] // 2, PANO[1] // 2), Image.LANCZOS)
    left = mask.crop((0, 0, mask.width // 2, mask.height))
    for name, im in (("water", mask), ("water-l", left), ("water-lm", ImageOps.mirror(left))):
        im.save(OUT / f"{name}.webp", "WEBP", lossless=True)


def skies():
    """The painted skies (src/sky/*.png): opaque, smaller than the land (they are soft)."""
    (OUT / "sky").mkdir(parents=True, exist_ok=True)
    for path in sorted((SRC / "sky").glob("*.png")):
        vivid(Image.open(path).convert("RGB").resize((960, 640), Image.LANCZOS), *VIVID["sky-night" if path.stem == "night" else "sky"]).save(OUT / "sky" / f"{path.stem}.webp", "WEBP", quality=76, method=6)


def sprites(source, names, height, floor=24, halo=()):
    """The things painted on one sheet (`source`), each cut to its own box and saved under the
    next of `names` (a function of its number), no taller than `height`. Their width over height.
    Those numbered in `halo` glow: their light is made to fade to nothing by the edge of their
    box, whatever the painting left there."""
    path = SRC / source
    if not path.exists():
        return []
    im = keyed(Image.open(path), floor)
    alpha = im.getchannel("A").point(lambda a: 255 if a > 40 else 0)
    w, h = im.size

    # Columns and rows with nothing in them part the things.
    def runs(filled):
        out, start = [], None
        for i, on in enumerate(filled + [False]):
            if on and start is None:
                start = i
            elif not on and start is not None:
                if i - start > 12:
                    out.append((start, i))
                start = None
        return out

    ratios = []
    for top, bottom in runs([alpha.crop((0, y, w, y + 1)).getbbox() is not None for y in range(h)]):
        band = alpha.crop((0, top, w, bottom))
        for left, right in runs([band.crop((x, 0, x + 1, bottom - top)).getbbox() is not None for x in range(w)]):
            # The box of what is opaque enough to see, a little wider for a halo's faint edge.
            box = alpha.crop((left, top, right, bottom)).getbbox()
            cut = im.crop((left + box[0], top + box[1], left + box[2], top + box[3]))
            scale = min(1, height / cut.height)
            cut = cut.resize((round(cut.width * scale), round(cut.height * scale)), Image.LANCZOS)
            ratios.append(round(cut.width / cut.height, 2))
            if len(ratios) in halo:
                fade = Image.radial_gradient("L").resize(cut.size).point(lambda d: round(255 * min(1, max(0, (236 - d) / 80))))
                cut.putalpha(ImageChops.multiply(cut.getchannel("A"), fade))
            cut.save(OUT / f"{names(len(ratios))}.webp", "WEBP", quality=82, method=6)
    return ratios


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    ground = land()
    skies()
    water()
    # The sun by day, the sun when low, the moon: left to right on their sheet, halos and all.
    sprites("orbs.png", lambda n: ["sun", "sun-low", "moon"][n - 1], 320, floor=4, halo=(1, 2))
    print(json.dumps({
        "ground": ground,
        "clouds": sprites("clouds.png", lambda n: f"cloud-{n}", 200),
        "swans": sprites("swans.png", lambda n: f"swan-{n}", 180),
    }, indent=1))
    files = list(OUT.rglob("*.webp"))
    print(f"{len(files)} files, {sum(f.stat().st_size for f in files) // 1024} KB", file=sys.stderr)


if __name__ == "__main__":
    main()
