"""Cuts what moves in the Weather scene out of its painted sheets, into plugins/glyx.scene/scene:

    python tools/weather/movers.py <folder with clouds.png, boats.png, birds.png>

  cloud-1..6.webp   the clouds, two by three on their sheet: three near ones, three far
  boat-1..3.webp    the yacht, the junk, the tour boat, each cut at its waterline
  boat-3-lit.webp   the tour boat by night: dark, its windows lit
  bird.webp         an egret's wing beat, eight frames in a row and the first again after them,
                    so that a beat ends where the next begins

The prompts of the sheets are in docs/weather-scene/gpt-brief.md. Prints the width over height of
each, for scene.js (CLOUDS) and scene.css (.sc-bird).
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

OUT = Path(__file__).resolve().parents[2] / "plugins/glyx.scene/scene"


def cut(im, box, floor=12):
    """The part of `im` in `box`, down to what can be seen in it."""
    part = im.crop(box)
    return part.crop(part.getchannel("A").point(lambda a: 255 if a > floor else 0).getbbox())


def crisp(im):
    """Sharpened, its edge left alone: the browser draws it smaller still, which softens it."""
    out = im.convert("RGB").filter(ImageFilter.UnsharpMask(1.2, 90, 0))
    out.putalpha(im.getchannel("A"))
    return out


def save(im, name, width, quality=84, sharp=False):
    im = im.resize((width, round(im.height * width / im.width)), Image.LANCZOS)
    if sharp:
        im = crisp(im)
    path = OUT / f"{name}.webp"
    im.save(path, "WEBP", quality=quality, method=6)
    print(f"{name}: {im.width / im.height:.2f}  {im.size}  {path.stat().st_size // 1024} KB")


def lit(boat):
    """The tour boat by night: its colours sunk into blue, lamplight behind the glass."""
    w, h = boat.size
    rgb = np.asarray(boat.convert("RGB")).astype(float)
    dark = rgb.mean(axis=2, keepdims=True) * 0.35 + rgb * 0.65
    dark = dark * np.array([0.26, 0.31, 0.46]) + np.array([4, 7, 18])
    # The glass: what is pale or blue, not wood, in the band of the windows.
    r, b = rgb[..., 0], rgb[..., 2]
    y, x = np.mgrid[0:h, 0:w]
    glass = (b > r * 0.85) & (y > h * 0.33) & (y < h * 0.67) & (x > w * 0.2) & (x < w * 0.8)
    mask = Image.fromarray((glass * 255).astype("uint8")).filter(ImageFilter.MedianFilter(5)).filter(ImageFilter.GaussianBlur(1.2))
    m = np.asarray(mask).astype(float)[..., None] / 255
    glow = np.asarray(mask.filter(ImageFilter.GaussianBlur(14))).astype(float)[..., None] / 255
    lamp = np.array([255, 205, 112]) * (0.82 + 0.18 * (rgb.mean(axis=2, keepdims=True) / 255))
    out = dark * (1 - m) + lamp * m + glow * (1 - m) * np.array([120, 74, 24])
    im = Image.fromarray(out.clip(0, 255).astype("uint8")).convert("RGBA")
    im.putalpha(boat.getchannel("A"))
    return im


def main(src):
    sheet = Image.open(src / "clouds.png").convert("RGBA")
    rows = [(0, 427), (427, 720), (720, 1024)]
    for n in range(6):
        top, bottom = rows[n // 2]
        save(cut(sheet, (768 * (n % 2), top, 768 * (n % 2 + 1), bottom)), f"cloud-{n + 1}", 560, 80)

    sheet = Image.open(src / "boats.png").convert("RGBA")
    # The tour boat's flag is a plain red one: the picture stands for any place.
    flag = sheet.crop((976, 590, 1042, 645))
    px = np.asarray(flag).copy()
    star = (px[..., 0] > 200) & (px[..., 1] > 110) & (px[..., 2] < 140)
    star = np.asarray(Image.fromarray((star * 255).astype("uint8")).filter(ImageFilter.MaxFilter(5))) > 0
    star &= np.arange(px.shape[1])[None, :] > 14
    px[star, :3] = (214, 40, 32)
    sheet.paste(Image.fromarray(px), (976, 590))
    for n, (left, right) in enumerate([(0, 547), (547, 945), (945, 1536)], 1):
        boat = cut(sheet, (left, 0, right, 1024), 60)
        save(boat, f"boat-{n}", [180, 180, 250][n - 1], sharp=True)
        if n == 3:
            save(lit(boat), "boat-3-lit", 250)

    # Every frame is cut by one box, the one all of them fit, so the body stays where it is.
    sheet = Image.open(src / "birds.png").convert("RGBA")
    cells = [sheet.crop((384 * (i % 4), (i // 4) * 480, 384 * (i % 4 + 1), (i // 4) * 480 + 480)) for i in range(8)]
    boxes = [c.getchannel("A").point(lambda a: 255 if a > 12 else 0).getbbox() for c in cells]
    print("frames", boxes)
    box = (min(b[0] for b in boxes) - 4, min(b[1] for b in boxes) - 4, max(b[2] for b in boxes) + 4, max(b[3] for b in boxes) + 4)
    w, h = 72, round(72 * (box[3] - box[1]) / (box[2] - box[0]))
    strip = Image.new("RGBA", (w * 9, h))
    for i in range(9):
        strip.paste(crisp(cells[i % 8].crop(box).resize((w, h), Image.LANCZOS)), (w * i, 0))
    print(f"one frame {w}x{h}")
    save(strip, "bird", w * 9, 86)


if __name__ == "__main__":
    main(Path(sys.argv[1]))
