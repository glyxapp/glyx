"""Draws docs/weather-scene/layout-guide.png: the composition the paintings of the Weather scene
widget follow (docs/weather-scene/gpt-brief.md attaches it to the first prompt).

    python tools/weather/guide.py

The guide is the cabin's half of the picture (the right half of the panorama scene.css shows):
its zones by height, and the way of the sun as the widget draws it over that half: up over the
mountains on the left, down behind the city on the right. The far shore is composed for it: a
saddle where the sun rises, lower roofs where it sets.
"""
import math
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

W, H = 1536, 1024
OUT = Path(__file__).resolve().parents[2] / "docs" / "weather-scene" / "layout-guide.png"
# Fractions of the height: the skyline (where the sun rises and sets), the far shore, the near
# shore, the plain grass.
SKY, FAR, LAKE, SHORE = 0.42, 0.62, 0.76, 0.88
# Where the sun rises and sets across this half, and how high it is at noon (of the height).
RISE, SET, NOON = 0.3, 0.74, 0.08
INK = "#10203a"


def font(size):
    try:
        return ImageFont.truetype("segoeui.ttf", size)
    except OSError:
        return ImageFont.load_default()


def main():
    im = Image.new("RGB", (W, H), "#ffffff")
    d = ImageDraw.Draw(im)
    small, big = font(24), font(32)
    zones = [
        (0, SKY, "#00ff00", "SKY: EMPTY, transparent (or flat #00FF00). Nothing painted here."),
        (SKY, FAR, "#b9c8dc", ""),
        (FAR, LAKE, "#8fbfe6", "LAKE: calm open water. One dock with a rowboat, nothing else on it."),
        (LAKE, SHORE, "#6fa67a", "NEAR SHORE"),
        (SHORE, 1, "#3d6b4c", "FOREGROUND: plain grass only (covered by the interface)."),
    ]
    for top, bottom, colour, label in zones:
        d.rectangle([0, int(top * H), W, int(bottom * H)], fill=colour)
        d.text((28, int(top * H) + 12), label, fill=INK, font=small)
        d.line([0, int(bottom * H), W, int(bottom * H)], fill=INK, width=2)
        d.text((W - 96, int(bottom * H) - 36), f"{round(bottom * 100)}%", fill=INK, font=small)

    # The far shore: mountains on the left half, with a saddle under the sunrise; a city on the
    # right half, its towers either side of the sunset.
    ridge = [(0, 0.5), (0.1, 0.45), (0.2, 0.47), (RISE, 0.53), (0.4, 0.46), (0.5, 0.5), (0.5, FAR), (0, FAR)]
    d.polygon([(int(x * W), int(y * H)) for x, y in ridge], fill="#8ea6c0", outline=INK)
    d.text((40, int(0.555 * H)), "MOUNTAINS (left half), a low saddle where the sun rises", fill=INK, font=small)
    for x, top in [(0.52, 0.55), (0.56, 0.52), (0.6, 0.47), (0.64, 0.5), (0.68, 0.54), (0.72, 0.565), (0.76, 0.565), (0.8, 0.5), (0.84, 0.46), (0.88, 0.51), (0.92, 0.54), (0.96, 0.55)]:
        d.rectangle([int(x * W), int(top * H), int((x + 0.036) * W), int(FAR * H)], fill="#c9cfdb", outline=INK)
    d.text((int(0.52 * W), int(0.585 * H)), "CITY (right half), lower roofs where the sun sets", fill=INK, font=small)

    # The way of the sun.
    arc = []
    for k in range(101):
        f = k / 100
        arc.append((int((RISE + f * (SET - RISE)) * W), int((SKY + 0.06 - math.sin(math.pi * f) * (SKY + 0.06 - NOON)) * H)))
    for a, b in zip(arc[::4], arc[1::4]):
        d.line([a, b], fill="#c0392b", width=6)
    for x, name in [(RISE, "SUNRISE"), (SET, "SUNSET")]:
        cx, cy = int(x * W), int((SKY + 0.06) * H)
        d.ellipse([cx - 44, cy - 44, cx + 44, cy + 44], outline="#c0392b", width=6)
        d.text((cx - 62, cy - 96), name, fill="#c0392b", font=big)
    d.text((int(0.36 * W), int(0.11 * H)), "THE SUN'S PATH (drawn by the widget, do not paint it)", fill="#c0392b", font=big)

    # The near shore.
    d.rectangle([int(0.53 * W), int(0.6 * H), int(0.8 * W), int(0.86 * H)], outline="#7a2e1c", width=5)
    d.text((int(0.54 * W), int(0.8 * H)), "CABIN and its yard", fill="#7a2e1c", font=big)
    for x in (0.02, 0.09, 0.16, 0.9):
        d.polygon([(int(x * W), int(0.86 * H)), (int((x + 0.045) * W), int(0.56 * H)), (int((x + 0.09) * W), int(0.86 * H))], outline="#12402a", width=5)
    d.text((int(0.03 * W), int(0.815 * H)), "PINES", fill="#12402a", font=small)
    d.rectangle([int(0.29 * W), int(0.765 * H), int(0.46 * W), int(0.83 * H)], outline="#5a4020", width=4)
    d.text((int(0.3 * W), int(0.775 * H)), "the one dock + boat", fill="#5a4020", font=small)
    im.save(OUT)
    print(OUT)


if __name__ == "__main__":
    main()
