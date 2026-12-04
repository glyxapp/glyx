// Builds the doodle wallpapers behind a skin's dashboard (src/themes/patterns/<skin>.svg): small
// line drawings scattered over a square tile that repeats without a seam, drawn in black and used
// as a mask, so skins.css gives them the colour and strength of each scheme (docs/themes.md §1 C).
// Our own drawings, from a fixed seed: the same tile every build.
// Usage: node tools/patterns/build.mjs [skin…]   (default: every skin below)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../src/themes/patterns");

function rnd(seed) {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

// A star of `n` points, outer radius `R`, inner `r`, as a path.
const star = (n, R, r) => "M" + Array.from({ length: n * 2 }, (_, i) => {
  const a = (Math.PI * i) / n - Math.PI / 2, d = i % 2 ? r : R;
  return `${(Math.cos(a) * d).toFixed(1)} ${(Math.sin(a) * d).toFixed(1)}`;
}).join("L") + "Z";

// Motifs in a box of about 40 × 40 around 0,0: `s` is stroked, `f` is filled.
const MOTIFS = {
  mochi: {
    heart: { s: "M0 12C-12 4-16-4-12-9S-3-11 0-6C3-11 8-13 12-9S12 4 0 12Z" },
    star: { s: star(5, 14, 6.5) },
    cat: { s: "M-13 11C-16 3-15-5-12-13L-5-7C-2-8 2-8 5-7L12-13C15-5 16 3 13 11C8 16-8 16-13 11ZM-2 6Q0 8 2 6M-20 2H-15M-20 7L-15 5M20 2H15M20 7L15 5",
      f: "M-6 1a2 2 0 1 0 .1 0ZM6 1a2 2 0 1 0 .1 0Z" },
    dango: { s: "M-6-12a6 6 0 1 0 12 0a6 6 0 1 0-12 0M-6 0a6 6 0 1 0 12 0a6 6 0 1 0-12 0M-6 12a6 6 0 1 0 12 0a6 6 0 1 0-12 0M0-18V-23M0 18V24" },
    cloud: { s: "M-12 9H12A7 7 0 0 0 13-5A9 9 0 0 0-4-9A6 6 0 0 0-13-4A6.5 6.5 0 0 0-12 9Z" },
    boba: { s: "M-9-6H9L7 16H-7ZM-11-6H11M-9-6A9 7 0 0 1 9-6M2-12L7-22", f: "M-3 11a2 2 0 1 0 .1 0ZM2 12a2 2 0 1 0 .1 0ZM-1 7a2 2 0 1 0 .1 0Z" },
    strawberry: { s: "M0 15C-9 10-13 2-12-4S-6-10 0-8C6-10 11-9 12-4S9 10 0 15ZM-6-9L-3-14 0-9 3-14 6-9",
      f: "M-5-1a1.2 1.2 0 1 0 .1 0ZM1-2a1.2 1.2 0 1 0 .1 0ZM5 2a1.2 1.2 0 1 0 .1 0ZM-2 4a1.2 1.2 0 1 0 .1 0ZM2 8a1.2 1.2 0 1 0 .1 0Z" },
    flower: { s: [0, 72, 144, 216, 288].map((a) => {
      const x = Math.cos((a - 90) * Math.PI / 180) * 8, y = Math.sin((a - 90) * Math.PI / 180) * 8;
      return `M${(x - 5.5).toFixed(1)} ${y.toFixed(1)}a5.5 5.5 0 1 0 11 0a5.5 5.5 0 1 0-11 0`;
    }).join("") + "M-3 0a3 3 0 1 0 6 0a3 3 0 1 0-6 0" },
    paw: { f: "M-8 8C-8 1-4-1 0-1S8 1 8 8C8 12 4 12 0 11S-8 12-8 8ZM-12-4a3.2 4 0 1 0 6.4 0a3.2 4 0 1 0-6.4 0ZM-6-11a3.2 4 0 1 0 6.4 0a3.2 4 0 1 0-6.4 0ZM-.4-11a3.2 4 0 1 0 6.4 0a3.2 4 0 1 0-6.4 0ZM5.6-4a3.2 4 0 1 0 6.4 0a3.2 4 0 1 0-6.4 0Z" },
    moon: { s: "M3-14A14 14 0 1 0 14 5A11 11 0 1 1 3-14Z" },
    onigiri: { s: "M0-14C4-14 15 5 13 10S-11 14-13 10-4-14 0-14ZM-5 4H5V13H-5Z" },
    bunny: { s: "M-9 6a9 8 0 1 0 18 0a9 8 0 1 0-18 0M-4-2C-8-10-7-20-3-20S0-10-1-2M4-2C8-10 7-20 3-20S0-10 1-2M-1 9Q0 10 1 9",
      f: "M-4.5 4a1.6 1.6 0 1 0 .1 0ZM4.5 4a1.6 1.6 0 1 0 .1 0Z" },
    icecream: { s: "M-8 2L0 22 8 2M-10 2C-12-8-5-14 0-14S12-8 10 2ZM-5 7L4 5M-3 12L3 11" },
    candy: { s: "M-8 0a8 6 0 1 0 16 0a8 6 0 1 0-16 0M-8 0L-16-7V7ZM8 0L16-7V7ZM-3-5L1 5M2-5L5 3" },
    sparkle: { s: "M0-13C1-3 3-1 13 0C3 1 1 3 0 13C-1 3-3 1-13 0C-3-1-1-3 0-13Z" },
    rainbow: { s: "M-17 9A17 17 0 0 1 17 9M-12 9A12 12 0 0 1 12 9M-7 9A7 7 0 0 1 7 9" },
    fish: { s: "M-14 0C-8-8 6-8 10 0C6 8-8 8-14 0ZM10 0L17-6V6ZM-2-5Q1 0-2 5", f: "M-9-1a1.5 1.5 0 1 0 .1 0Z" },
    cherry: { s: "M-11 9a5 5 0 1 0 10 0a5 5 0 1 0-10 0M1 11a5 5 0 1 0 10 0a5 5 0 1 0-10 0M-6 4Q-3-6 3-14M6 6Q4-4 3-14M3-14Q10-16 13-10Q7-9 3-14" },
    note: { s: "M-6 12a4 3 0 1 0 8 0a4 3 0 1 0-8 0M4 8a4 3 0 1 0 8 0a4 3 0 1 0-8 0M2 12V-12L12-15V8" },
    bow: { s: "M0 0L-14-8V8ZM0 0L14-8V8ZM-3-3a3 3 0 1 0 6 0a3 3 0 1 0-6 0" },
  },
};
// Small bits for the gaps between them.
const FILLERS = {
  mochi: [{ s: "M-2.5 0a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0" }, { f: "M-1.6 0a1.6 1.6 0 1 0 3.2 0a1.6 1.6 0 1 0-3.2 0" },
    { s: "M0-4V4M-4 0H4" }, { s: "M0 4C-5 1-6-2-4-4S-1-4 0-2C1-4 3-5 4-4S5 1 0 4Z" }, { s: star(4, 5, 1.8) }],
};

function build(skin, { size = 720, gap = 84, fill = 40, seed = 7 } = {}) {
  const r = rnd(seed + skin.length * 101);
  const motifs = Object.keys(MOTIFS[skin]), fillers = FILLERS[skin];
  // Points on a torus, no two closer than `gap`, then smaller ones in the gaps.
  const pts = [];
  const far = (x, y, d) => pts.every((p) => {
    const dx = Math.min(Math.abs(p.x - x), size - Math.abs(p.x - x)), dy = Math.min(Math.abs(p.y - y), size - Math.abs(p.y - y));
    return dx * dx + dy * dy >= (d + p.d) ** 2 / 4;
  });
  let order = [];
  for (let t = 0; t < 40000; t++) {
    const x = r() * size, y = r() * size;
    if (!far(x, y, gap)) continue;
    if (!order.length) order = motifs.slice().sort(() => r() - 0.5);
    pts.push({ x, y, d: gap, m: order.pop() });
  }
  for (let t = 0; t < 40000; t++) {
    const x = r() * size, y = r() * size;
    if (far(x, y, fill)) pts.push({ x, y, d: fill, m: (r() * fillers.length) | 0, filler: true });
  }
  const defs = motifs.map((k) => {
    const { s, f } = MOTIFS[skin][k];
    return `<g id="${k}">${s ? `<path d="${s}"/>` : ""}${f ? `<path d="${f}" fill="#000" stroke="none"/>` : ""}</g>`;
  }).join("") + fillers.map(({ s, f }, i) => `<g id="f${i}">${s ? `<path d="${s}"/>` : ""}${f ? `<path d="${f}" fill="#000" stroke="none"/>` : ""}</g>`).join("");
  let uses = "";
  for (const p of pts) {
    const id = p.filler ? `f${p.m}` : p.m;
    const rot = ((r() - 0.5) * 60).toFixed(0), k = (p.filler ? 0.9 + r() * 0.5 : 1.15 + r() * 0.4).toFixed(2);
    // Near an edge it is drawn again on the other side, so the tile meets itself without a seam.
    const xs = [0], ys = [0], m = 40;
    if (p.x < m) xs.push(size); if (p.x > size - m) xs.push(-size);
    if (p.y < m) ys.push(size); if (p.y > size - m) ys.push(-size);
    for (const ox of xs) for (const oy of ys)
      uses += `<use href="#${id}" transform="translate(${(p.x + ox).toFixed(1)} ${(p.y + oy).toFixed(1)}) rotate(${rot}) scale(${k})"/>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}">`
    + `<defs>${defs}</defs><g fill="none" stroke="#000" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${uses}</g></svg>\n`;
}

fs.mkdirSync(OUT, { recursive: true });
for (const skin of process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(MOTIFS)) {
  const svg = build(skin);
  fs.writeFileSync(path.join(OUT, `${skin}.svg`), svg);
  console.log(`${skin}.svg: ${(svg.length / 1024).toFixed(1)} KB, ${(svg.match(/<use/g) || []).length} drawings`);
}
