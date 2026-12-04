// Colours of the wallpaper (docs/themes.md §6), offered as accent colours in Settings: the few
// that cover most of the picture, the colourful ones first, each pulled to a saturation and
// lightness that read on any card. From docs/ui/themes.html.

function hsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  if (!d) return [0, 0, l];
  const h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [(h * 60 + 360) % 360, d / (1 - Math.abs(2 * l - 1)), l];
}

const hex = (rgb) => "#" + rgb.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");

/**
 * Up to `n` colours that cover the most of `img` (loaded), the colourful ones first. Greys are
 * left out: as an accent they would all turn the same red (a grey has no hue).
 */
export function palette(img, n = 5) {
  const c = document.createElement("canvas");
  c.width = c.height = 48;
  const g = c.getContext("2d", { willReadFrequently: true });
  g.drawImage(img, 0, 0, 48, 48);
  const d = g.getImageData(0, 0, 48, 48).data;
  const bins = new Map();
  for (let i = 0; i < d.length; i += 4) {
    const [h, s, l] = hsl(d[i], d[i + 1], d[i + 2]);
    if (l < 0.1 || l > 0.94) continue;
    if (s < 0.15) continue;
    // By hue, in steps of 20°.
    const key = Math.floor(h / 20);
    const b = bins.get(key) || { n: 0, r: 0, g: 0, b: 0, s: 0 };
    b.n++; b.r += d[i]; b.g += d[i + 1]; b.b += d[i + 2]; b.s += s;
    bins.set(key, b);
  }
  return [...bins.values()]
    .map((b) => ({ rgb: [b.r / b.n, b.g / b.n, b.b / b.n], score: b.n * (0.15 + b.s / b.n) ** 2 }))
    .sort((a, b) => b.score - a.score)
    .slice(0, n)
    .map((b) => hex(b.rgb));
}

/** `c` (#rrggbb) as an accent: its hue, at least 55% saturated, 50–68% light; as #rrggbb. */
export function accentOf(c) {
  const v = parseInt(c.slice(1), 16);
  const [h, s0, l0] = hsl(v >> 16, (v >> 8) & 255, v & 255);
  const s = Math.max(s0, 0.55), l = Math.min(Math.max(l0, 0.5), 0.68);
  const k = (n) => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
  return hex([f(0) * 255, f(8) * 255, f(4) * 255]);
}

/**
 * The picture at `url`, loaded. It is on the plugin protocol (wallpaper.rs), another origin than
 * the shell's: asked for with CORS (the protocol answers `*`), so palette() may read its pixels;
 * without it the canvas is tainted, getImageData throws and the wallpaper's accents never show.
 */
export function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = url;
  });
}
