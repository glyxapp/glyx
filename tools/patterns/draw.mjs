// What the skins' drawings share (tools/patterns/skins/*.mjs): numbers from a fixed seed, so a run
// with nothing changed writes the same files, and a few shapes as SVG text.

export const n = (v) => String(+(+v).toFixed(1));
/** Numbers between a and b, the same on every run for one `seed`. */
export function rng(seed) {
  let s = seed;
  return (a = 0, b = 1) => a + ((s = (s * 16807) % 2147483647) / 2147483647) * (b - a);
}
export const svg = (w, h, body, defs = "") => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${defs && `<defs>${defs}</defs>`}${body}</svg>\n`;
export const times = (count, f) => Array.from({ length: count }, (_, i) => f(i)).join("");
export const at = (x, y, body, more = "") => `<g transform="translate(${n(x)} ${n(y)})${more && ` ${more}`}">${body}</g>`;
export const path = (d, attrs) => `<path d="${d}" ${attrs}/>`;
export const line = (d, color, w = 1, more = "") => `<path d="${d}" fill="none" stroke="${color}" stroke-width="${n(w)}" stroke-linecap="round" stroke-linejoin="round" ${more}/>`;
export const rect = (x, y, w, h, fill, more = "") => `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" fill="${fill}" ${more}/>`;
export const circle = (x, y, r, fill, more = "") => `<circle cx="${n(x)}" cy="${n(y)}" r="${n(r)}" fill="${fill}" ${more}/>`;
export const ellipse = (x, y, rx, ry, fill, more = "") => `<ellipse cx="${n(x)}" cy="${n(y)}" rx="${n(rx)}" ry="${n(ry)}" fill="${fill}" ${more}/>`;
export const text = (x, y, s, size, fill, more = "") => `<text x="${n(x)}" y="${n(y)}" font-family="Consolas,monospace" font-size="${size}" fill="${fill}" ${more}>${s}</text>`;
/** A gradient from top to bottom (or left to right with `across`): stops are colours, or [offset, colour, opacity]. */
export const grad = (id, stops, across = false) => `<linearGradient id="${id}" x1="0" y1="0" x2="${across ? 1 : 0}" y2="${across ? 0 : 1}">${stops.map((s, i) => {
  const [o, c, a = 1] = Array.isArray(s) ? s : [i / (stops.length - 1), s];
  return `<stop offset="${o}" stop-color="${c}"${a === 1 ? "" : ` stop-opacity="${a}"`}/>`;
}).join("")}</linearGradient>`;
export const glow = (id, color, a = 0.8) => `<radialGradient id="${id}"><stop offset="0" stop-color="${color}" stop-opacity="${a}"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></radialGradient>`;
export const polar = (r, deg, x = 0, y = 0) => [x + r * Math.cos((deg * Math.PI) / 180), y + r * Math.sin((deg * Math.PI) / 180)];
export const poly = (pts, close = true) => `M${pts.map(([x, y]) => `${n(x)} ${n(y)}`).join("L")}${close ? "z" : ""}`;
/** A smooth line through `pts` (Catmull-Rom). */
export function smooth(pts, close = false) {
  const g = (i) => (close ? pts[(i + pts.length) % pts.length] : pts[Math.max(0, Math.min(pts.length - 1, i))]);
  let d = `M${n(pts[0][0])} ${n(pts[0][1])}`;
  for (let i = 0; i < pts.length - (close ? 0 : 1); i++) {
    const [a, b, c, e] = [g(i - 1), g(i), g(i + 1), g(i + 2)];
    d += `C${n(b[0] + (c[0] - a[0]) / 6)} ${n(b[1] + (c[1] - a[1]) / 6)} ${n(c[0] - (e[0] - b[0]) / 6)} ${n(c[1] - (e[1] - b[1]) / 6)} ${n(c[0])} ${n(c[1])}`;
  }
  return d + (close ? "z" : "");
}
/** Points of a regular shape of `count` corners; `inner` makes it a star. */
export const ngon = (count, r, inner = 0, turn = -90) => Array.from({ length: inner ? count * 2 : count }, (_, i) => polar(inner && i % 2 ? inner : r, turn + (i * 360) / (inner ? count * 2 : count)));
export const gearPath = (teeth, r, depth) => poly(Array.from({ length: teeth * 4 }, (_, i) => polar([r, r + depth, r + depth, r][i % 4], ((Math.floor(i / 4) + [0.02, 0.2, 0.52, 0.7][i % 4]) * 360) / teeth)));
