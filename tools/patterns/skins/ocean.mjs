// Ocean: a reef along the seabed, a school of fish and jellyfish, and sea creatures on the cards.
import { at, circle, ellipse, glow, grad, line, n, ngon, path, polar, rng, smooth, svg, times } from "../draw.mjs";

const r = rng(9127);

/** Coral that forks: `lines` gets each piece, thinner at every fork, `tips` the ends. */
function fork(x, y, len, deg, w, depth, spread, lines, tips) {
  const [ex, ey] = polar(len, deg, x, y), [cx, cy] = polar(len * 0.55, deg + r(-14, 14), x, y);
  lines.push([`M${n(x)} ${n(y)}Q${n(cx)} ${n(cy)} ${n(ex)} ${n(ey)}`, w]);
  if (!depth) return tips.push([ex, ey]);
  const count = r() < 0.35 ? 3 : 2;
  for (let i = 0; i < count; i++) fork(ex, ey, len * r(0.68, 0.88), deg + (i - (count - 1) / 2) * spread * r(0.8, 1.2), w * 0.74, depth - 1, spread, lines, tips);
}
function coral(x, y, len, w, depth, spread, color, tip) {
  const lines = [], tips = [];
  for (const d of [-116, -90, -64]) fork(x + (d + 90) * 0.22, y, len * r(0.85, 1.1), d + r(-6, 6), w, depth, spread, lines, tips);
  return lines.map(([d, k]) => line(d, color, k)).join("") + tips.map(([a, b]) => circle(a, b, w * 0.24, tip)).join("");
}
/** A sea fan: many thin forks in one plane. */
function fan(x, y, len, color) {
  const lines = [], tips = [];
  for (let d = -150; d <= -30; d += 17) fork(x, y, len * (0.8 + 0.2 * Math.sin(((d + 180) * Math.PI) / 180)), d, 2.6, 3, 24, lines, tips);
  return `<g opacity=".9">${lines.map(([d, k]) => line(d, color, k)).join("")}</g>`;
}
function kelp(x, y, h, fill, sway = 14) {
  const pts = Array.from({ length: 9 }, (_, i) => [x + Math.sin(i * 0.9 + x) * sway * (i / 8), y - (h * i) / 8]);
  let o = "";
  for (let i = 1; i < 9; i++) for (const side of [-1, 1]) {
    const [px, py] = pts[i], len = (30 - i * 1.4) * r(0.8, 1.2), dy = -len * r(0.35, 0.7);
    o += path(`M${n(px)} ${n(py)}q${n(side * len * 0.45)} ${n(dy * 0.1 - 5)} ${n(side * len)} ${n(dy)}q${n(-side * len * 0.75)} ${n(-dy * 0.3 + 4)} ${n(-side * len)} ${n(-dy)}z`, `fill="${fill}"`);
  }
  return line(smooth(pts), fill, 2.6) + o;
}
const tubes = (x, y, color, dark) => [[-26, 44, 9], [-9, 66, 11], [12, 52, 10], [29, 34, 8]].map(([dx, h, w]) => path(`M${n(x + dx - w * 0.7)} ${y}Q${n(x + dx - w * 1.1)} ${n(y - h * 0.6)} ${n(x + dx - w)} ${n(y - h)}H${n(x + dx + w)}Q${n(x + dx + w * 1.1)} ${n(y - h * 0.6)} ${n(x + dx + w * 0.7)} ${y}z`, `fill="${color}"`)
  + line(`M${n(x + dx - w * 0.5)} ${n(y - 6)}Q${n(x + dx - w * 0.7)} ${n(y - h * 0.6)} ${n(x + dx - w * 0.55)} ${n(y - h + 5)}`, "#fff", 1.6, `opacity=".22"`) + ellipse(x + dx, y - h, w, w * 0.36, color) + ellipse(x + dx, y - h, w * 0.68, w * 0.22, dark)).join("");
function anemone(x, y, z, color, tip) {
  let o = path(`M${n(x - z * 0.4)} ${y}Q${n(x - z * 0.32)} ${n(y - z * 0.4)} ${n(x - z * 0.5)} ${n(y - z * 0.6)}H${n(x + z * 0.5)}Q${n(x + z * 0.32)} ${n(y - z * 0.4)} ${n(x + z * 0.4)} ${y}z`, `fill="#a8507e"`);
  for (let i = 0; i < 15; i++) {
    const k = i / 14 - 0.5, ex = x + k * z * 2.1 + r(-3, 3), ey = y - z * (1.55 - Math.abs(k) * 1.3) + r(-4, 4);
    o += line(`M${n(x + k * z * 0.9)} ${n(y - z * 0.58)}Q${n(x + k * z * 0.9 + r(-5, 5))} ${n(ey + z * 0.45)} ${n(ex)} ${n(ey)}`, color, z * 0.13) + circle(ex, ey, z * 0.08, tip);
  }
  return o;
}
const rock = (x, y, w, h) => {
  const top = Array.from({ length: 7 }, (_, i) => [x - w / 2 + (w * i) / 6, y - h * Math.sin((Math.PI * (i + 0.4)) / 6.8) * r(0.78, 1.08)]);
  return path(`${smooth([[x - w / 2 - 8, y + 12], ...top, [x + w / 2 + 8, y + 12]])}z`, `fill="url(#rk)"`) + line(smooth(top.slice(1, 5).map(([a, b]) => [a + 2, b + 5])), "#7fd8e6", 1.6, `opacity=".28"`);
};
const brain = (x, y, z) => path(`M${n(x - z)} ${y}C${n(x - z * 1.1)} ${n(y - z * 1.15)} ${n(x + z * 1.1)} ${n(y - z * 1.15)} ${n(x + z)} ${y}z`, `fill="#c9774f"`)
  + times(5, (i) => line(smooth(Array.from({ length: 9 }, (_, k) => { const a = -168 + k * 19.5, q = z * (0.16 + i * 0.16); return polar(q + (k % 2 ? 1.8 : -1.8), a, x, y - 1).map((v, j) => (j ? y - (y - v) * 0.86 : v)); })), "#f0a679", 1.5, `opacity=".75"`));
const starfish = (x, y, z, c, turn) => at(x, y, path(smooth(ngon(5, z, z * 0.42), true), `fill="${c}" stroke="${c}" stroke-width="2"`) + times(5, (i) => [0.3, 0.52, 0.72].map((k) => circle(...polar(z * k, -90 + i * 72), z * 0.055, "#ffe3c4")).join("")), `rotate(${turn}) scale(1 .8)`);
const fish = (x, y, z, c, band, flip = 1) => at(x, y, path(`M${n(z * 0.62)} 0L${n(z * 1.12)} ${n(-z * 0.36)}Q${n(z * 0.94)} 0 ${n(z * 1.12)} ${n(z * 0.36)}z`, `fill="${c}"`) + path(`M${n(-z * 0.1)} ${n(-z * 0.4)}Q${n(z * 0.2)} ${n(-z * 0.78)} ${n(z * 0.52)} ${n(-z * 0.2)}z`, `fill="${band}"`)
  + path(`M${n(-z)} 0C${n(-z * 0.6)} ${n(-z * 0.62)} ${n(z * 0.3)} ${n(-z * 0.56)} ${n(z * 0.76)} 0C${n(z * 0.3)} ${n(z * 0.56)} ${n(-z * 0.6)} ${n(z * 0.62)} ${n(-z)} 0z`, `fill="${c}"`)
  + line(`M${n(-z * 0.32)} ${n(-z * 0.4)}Q${n(-z * 0.16)} 0 ${n(-z * 0.32)} ${n(z * 0.4)}M${n(z * 0.24)} ${n(-z * 0.36)}Q${n(z * 0.36)} 0 ${n(z * 0.24)} ${n(z * 0.36)}`, band, z * 0.13) + circle(-z * 0.62, -z * 0.1, z * 0.1, "#04233f") + circle(-z * 0.65, -z * 0.13, z * 0.035, "#fff"), `scale(${flip} 1)`);

const W = 1500, H = 240;
const dune = (base, a, p) => Array.from({ length: 31 }, (_, i) => [i * 50, base + a * Math.sin((i * 50 * Math.PI * 2 * p) / W) + a * 0.5 * Math.cos((i * 50 * Math.PI * 4 * p) / W)]);
const sand = (pts, fill) => path(`${smooth(pts)}V${H}H0z`, `fill="${fill}"`);
const back = [90, 128, 390, 432, 700, 742, 1010, 1300, 1342].map((x) => kelp(x, 222, r(110, 190), "#0d5a72", 18)).join("");
const reef = svg(W, H, `<g opacity=".75">${back}</g>${rock(250, 214, 190, 74)}${rock(880, 212, 230, 92)}${rock(1200, 214, 150, 52)}${sand(dune(206, 6, 2), "url(#s1)")}`
  + fan(212, 168, 30, "#b06ad0") + coral(300, 172, 24, 7.5, 3, 40, "#e8715f", "#ffc0a0") + brain(150, 212, 28) + tubes(385, 212, "#d9a441", "#7a5312")
  + kelp(520, 216, 150, "#1c8a78") + kelp(546, 216, 112, "#25a088") + anemone(610, 216, 25, "#f08bb4", "#ffe0ee")
  + coral(842, 142, 20, 6.4, 3, 42, "#f0a35a", "#ffe0a8") + fan(935, 142, 25, "#e0638e") + tubes(778, 214, "#8d7be6", "#3a2f86") + brain(1010, 216, 24)
  + kelp(1092, 216, 130, "#1c8a78") + anemone(1262, 214, 21, "#7fe0d0", "#e2fffa") + coral(1378, 214, 25, 7.5, 3, 38, "#e0638e", "#ffc3d8") + kelp(1444, 218, 106, "#25a088")
  + sand(dune(222, 4, 3), "url(#s2)") + starfish(468, 224, 13, "#ff9a62", 14) + starfish(1140, 226, 11, "#ff7f8f", -20)
  + times(46, (i) => ellipse(r(6, W - 6), r(226, 238), r(1.5, 4), r(1, 2.2), i % 3 ? "#2b6d86" : "#6fb7c4", `opacity=".6"`))
  + fish(690, 120, 13, "#ffb14e", "#fff3d8") + fish(728, 142, 10, "#ffb14e", "#fff3d8") + fish(1118, 74, 12, "#5fc9f5", "#e6fbff", -1) + fish(446, 92, 11, "#ff8fa8", "#ffe6ec", -1),
grad("s1", ["#1b5f7c", "#0a3352"]) + grad("s2", ["#0f4663", "#04182d"]) + grad("rk", ["#1d5872", "#0a2c47"]));

const jelly = (x, y, z, c) => {
  let o = "";
  for (let i = 0; i < 9; i++) {
    const k = (i / 8 - 0.5) * 1.6 * z, len = z * r(1.9, 3.2);
    o += line(smooth(Array.from({ length: 7 }, (_, j) => [x + k * (1 - j * 0.05) + Math.sin(j * 1.25 + i) * z * 0.13, y + (len * j) / 6])), c, i % 3 ? 1.1 : 2.6, `opacity="${i % 3 ? 0.6 : 0.4}"`);
  }
  o += path(`M${n(x - z)} ${n(y + 2)}C${n(x - z * 1.05)} ${n(y - z * 1.45)} ${n(x + z * 1.05)} ${n(y - z * 1.45)} ${n(x + z)} ${n(y + 2)}${times(6, (i) => `q${n(-z / 6)} ${i % 2 ? 4 : 7} ${n(-z / 3)} 0`)}z`, `fill="url(#jb)" stroke="${c}" stroke-width="1.2" stroke-opacity=".8"`);
  return ellipse(x, y - z * 0.2, z * 2.1, z * 2.1, "url(#jg)") + o + line(`M${n(x - z * 0.55)} ${n(y - z * 0.25)}Q${n(x - z * 0.45)} ${n(y - z * 0.85)} ${n(x - z * 0.05)} ${n(y - z * 0.95)}`, "#fff", 2, `opacity=".55"`)
    + [-0.42, 0, 0.42].map((k) => ellipse(x + k * z, y - z * 0.32, z * 0.13, z * 0.24, "#fff", `opacity=".3"`)).join("");
};
const jdefs = `<linearGradient id="jb" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#d9f6ff" stop-opacity=".7"/><stop offset="1" stop-color="#b49cff" stop-opacity=".25"/></linearGradient>${glow("jg", "#8fd8ff", 0.35)}`;
const small = (x, y, z, a) => at(x, y, path(`M${n(-z)} 0Q${n(-z * 0.2)} ${n(-z * 0.5)} ${n(z * 0.55)} ${n(-z * 0.06)}L${n(z)} ${n(-z * 0.34)}L${n(z * 0.86)} 0L${n(z)} ${n(z * 0.34)}L${n(z * 0.55)} ${n(z * 0.06)}Q${n(-z * 0.2)} ${n(z * 0.5)} ${n(-z)} 0z`, `fill="#bdf2ff" opacity="${n(a)}"`), `rotate(${n(r(-7, 7))})`);
let school = "";
for (let i = 0; i < 46; i++) { const a = r(0, 360), q = Math.sqrt(r()); school += small(170 + Math.cos(a) * 150 * q, 70 + Math.sin(a) * 52 * q, r(6, 11), r(0.3, 0.9)); }

const spiral = Array.from({ length: 60 }, (_, i) => polar(3.2 * Math.exp(i * 0.052), i * 15 + 40, 92, 72));
export default {
  reef, jellies: svg(260, 260, jelly(84, 78, 40, "#c9b8ff") + jelly(196, 150, 23, "#8fe9ff"), jdefs), school: svg(340, 140, school),
  surface: svg(240, 14, path("M0 0V7Q15 2 30 7T60 7T90 7T120 7T150 7T180 7T210 7T240 7V0z", `fill="#7fe9f2" opacity=".28"`) + path("M0 0V4Q20 10 40 4T80 4T120 4T160 4T200 4T240 4V0z", `fill="#d8fbff" opacity=".3"`)),
  "print-1": svg(170, 140, coral(98, 144, 27, 7, 3, 40, "#ff8f70", "#ffd0b4") + kelp(42, 144, 98, "#3ee6d0", 9) + starfish(140, 124, 13, "#ffd08a", 12)),
  "print-2": svg(170, 150, jelly(104, 58, 34, "#b49cff") + jelly(42, 88, 17, "#5ab8ff"), jdefs),
  "print-3": svg(170, 140, path(`${smooth(spiral)}L${n(spiral[36][0])} ${n(spiral[36][1])}z`, `fill="#ffd08a" fill-opacity=".22"`) + line(smooth(spiral), "#ffd08a", 2.4) + times(16, (i) => { const k = 59 - i * 2; const j = k - 24; return line(`M${spiral[k].map(n).join(" ")}Q${n((spiral[k][0] + spiral[j][0]) / 2 + 4)} ${n((spiral[k][1] + spiral[j][1]) / 2 + 4)} ${spiral[j].map(n).join(" ")}`, "#ffb98a", 1.4); })),
  clock: svg(92, 72, times(3, (i) => circle(16 + i * 7, 20 - i * 6, 3.4 - i * 0.7, "none", `stroke="#a7f0ff" stroke-width="1.3"`)) + fish(48, 44, 27, "#ffb14e", "#fff7e6")),
};
