// Builds the Glyx brand files (docs/brand/README.md) from the mark tools/brand/mark.py draws
// (docs/brand/glyx-mark*.svg, vector): the wordmark and lockups in docs/brand,
// src-tauri/icons/app-icon.svg, site/favicon.svg, and the #logo symbol of the pages that draw
// the mark inline (the title bar, the screen window's loader, the site, the UI mockups).
// Run: python tools/brand/mark.py, node tools/brand/build.mjs, then npm run icon.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const out = (rel, svg) => {
  const p = join(root, rel);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, svg.trim() + "\n");
};
const f = (n) => +n.toFixed(1);

// ---- The mark ---------------------------------------------------------------------------
export const PALETTES = {
  vibrant: "Vibrant", blue: "Modern Blue", violet: "Tech Violet",
  green: "Fresh Green", sunset: "Sunset", mono: "Monochrome",
};
const read = (name) => readFileSync(join(root, "docs", "brand", name), "utf8").trim();
const inner = (svg) => svg.replace(/^<svg[^>]*>|<\/svg>$/g, "");

// `fill` "#FFFFFF" → the white mark, any other → the dark one; else `palette`. `size` ≤ 32
// takes the small mark, whose wider gaps stay open at icon sizes. mark.py writes the small mark
// in the vibrant palette only, so any other mark asked for at that size is an error rather than
// the large mark with its gaps closed.
export function mark({ palette = "vibrant", fill, size = 512 } = {}) {
  if (size <= 32 && (fill || palette !== "vibrant")) {
    throw new Error(`mark: no small mark in ${fill ? `fill ${fill}` : `palette ${palette}`}; add one to tools/brand/mark.py`);
  }
  const name = fill ? `glyx-mark-${fill.toUpperCase() === "#FFFFFF" ? "white" : "black"}.svg`
    : size <= 32 && palette === "vibrant" ? "glyx-mark-small.svg"
    : `glyx-mark-${palette}.svg`;
  return read(name);
}

// Where the mark's tiles reach in its 512 box.
const MARK_BOX = (() => {
  const n = [...read("glyx-mark.svg").matchAll(/ d="([^"]+)"/g)].flatMap((m) => m[1].match(/-?\d+\.?\d*/g).map(Number));
  const xs = n.filter((_, i) => i % 2 === 0), ys = n.filter((_, i) => i % 2 === 1);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
})();

// ---- Wordmark: "Glyx" in Outfit Bold, outlined (sdk/fonts/OFL-outfit.txt), tracking -0.02 em.
const WORD = "M401 11Q323.5 11.0 256.25 -16.75Q189.0 -44.5 138.75 -94.25Q88.5 -144.0 60.25 -210.25Q32.0 -276.5 32.0 -353.5Q32 -431 61.0 -497.0Q90 -563 141.5 -612.5Q193 -662 261.75 -689.5Q330.5 -717.0 409.5 -717.0Q500.5 -717.0 575.25 -684.0Q650 -651 698.5 -592.5L592 -486Q558.0 -529.5 512.0 -551.75Q466 -574 408 -574Q345.5 -574.0 296.75 -546.5Q248 -519 220.25 -469.5Q192.5 -420.0 192.5 -354.0Q192.5 -288.0 219.5 -238.0Q246.5 -188.0 293.5 -160.0Q340.5 -132.0 401.5 -132.0Q463.5 -132.0 507.25 -155.25Q551.0 -178.5 574.25 -223.25Q597.5 -268.0 597.5 -331.5L702 -262L387 -267V-399.5H757.5V-376.5Q757.5 -250.0 712.0 -163.5Q666.5 -77.0 586.25 -33.0Q506 11 401 11ZM819.0 0V-726H972.0V0ZM1209.5 2.5 1010.0 -486H1174.5L1301.5 -98.5H1241.0L1371.0 -486H1535.5L1327.5 2.5ZM1084.5 205.0 1230.5 -110.0 1327.5 2.5 1241.5 205.0ZM1874.5 0.0 1758.0 -188.5 1725.0 -210 1534.0 -486H1712.5L1822.0 -309L1854.0 -289L2051.5 0.0ZM1524.5 0.0 1723.5 -282.5 1810.5 -184.5 1691.5 0.0ZM1853.0 -211 1765.5 -308.5 1875.5 -486.0H2042.0Z";
const WORD_W = 2052, WORD_TOP = -726, WORD_BOTTOM = 205;

export function wordmark(fill = "#0B1026") {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 ${WORD_TOP} ${WORD_W} ${WORD_BOTTOM - WORD_TOP}"><path fill="${fill}" d="${WORD}"/></svg>`;
}

// Horizontal lockup: the mark, then the wordmark with its cap height at 0.6 of the mark's
// height, the gap a fifth of the mark.
export function lockup({ palette = "vibrant", text = "#0B1026", fill } = {}) {
  const m = inner(mark({ palette, fill }));
  const { x0, y0, x1, y1 } = MARK_BOX, markH = y1 - y0;   // the mark's extent in its 512 box
  const scale = (markH * 0.6) / 726;
  const x = x1 + 96, baseline = y0 + markH / 2 + 726 * scale / 2;
  const width = Math.ceil(x + WORD_W * scale + 12);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x0 - 6} ${y0 - 6} ${width - x0 + 6} ${markH + 12}"><g>${m}</g>` +
    `<path fill="${text}" transform="translate(${f(x)} ${f(baseline)}) scale(${scale.toFixed(4)})" d="${WORD}"/></svg>`;
}

// ---- Files ------------------------------------------------------------------------------
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  out("docs/brand/glyx-wordmark.svg", wordmark());
  out("docs/brand/glyx-wordmark-white.svg", wordmark("#FFFFFF"));
  out("docs/brand/glyx-lockup.svg", lockup());
  out("docs/brand/glyx-lockup-on-dark.svg", lockup({ text: "#FFFFFF" }));
  out("docs/brand/glyx-lockup-mono.svg", lockup({ fill: "#0B1026", text: "#0B1026" }));
  out("docs/brand/glyx-lockup-mono-white.svg", lockup({ fill: "#FFFFFF", text: "#FFFFFF" }));
  // The app icon: the mark nearly fills its square, as Windows icons do.
  // README and the brand sheet show app-icon.svg; the app's PNG/ICO/ICNS come from the master.
  out("src-tauri/icons/app-icon.svg", mark());
  out("site/favicon.svg", mark({ size: 32 }));
  // The #logo symbol, which the pages draw at 16 to 56 px: the small mark.
  const symbol = `<symbol id="logo" viewBox="0 0 512 512">${inner(mark({ size: 32 }))}</symbol>`;
  for (const rel of ["src/index.html", "src/screen.html", "site/index.html", "docs/ui/mockup.html", "docs/ui/themes.html"]) {
    const p = join(root, rel);
    const html = readFileSync(p, "utf8");
    if (!/<symbol id="logo"[^>]*>[\s\S]*?<\/symbol>/.test(html)) throw new Error(`${rel}: no <symbol id="logo">`);
    writeFileSync(p, html.replace(/<symbol id="logo"[^>]*>[\s\S]*?<\/symbol>/, () => symbol));
  }
  console.log("brand files written");
}
