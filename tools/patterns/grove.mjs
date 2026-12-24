// Draws the plants of the Grove skin (src/themes/skins.css, "nature"): the meadow and the trees of
// its scene, the vine under the title bar, and what grows on a card. From a fixed seed, so a run
// with nothing changed writes the same files.
//
//   node tools/patterns/grove.mjs        (writes src/themes/patterns/grove-*.svg)

import fs from "node:fs";
import path from "node:path";

const OUT = path.resolve(import.meta.dirname, "../../src/themes/patterns");
let s = 4242;
const r = (a = 0, b = 1) => a + ((s = (s * 16807) % 2147483647) / 2147483647) * (b - a);
const n = (v) => String(+v.toFixed(1));
const pick = (list) => list[Math.floor(r(0, list.length))];
const G = ["#3aa655", "#5cbb4e", "#7cc95a", "#2f9150", "#96d860"];

/** A leaf from (x, y), `len` long and pointing at `deg`, with its midrib. */
const leaf = (x, y, len, deg, fill, fat = 0.34) => {
  const w = len * fat;
  return `<g transform="translate(${n(x)} ${n(y)}) rotate(${n(deg)})"><path d="M0 0C${n(len * 0.2)} ${n(-w)} ${n(len * 0.65)} ${n(-w)} ${n(len)} 0C${n(len * 0.65)} ${n(w)} ${n(len * 0.2)} ${n(w)} 0 0z" fill="${fill}"/><path d="M0 0H${n(len * 0.8)}" stroke="#fff" stroke-opacity=".4" stroke-width=".7"/></g>`;
};
const blade = (x, y, h, lean, w, fill) => `<path d="M${n(x - w)} ${y}Q${n(x - w + lean * 0.2)} ${n(y - h * 0.6)} ${n(x + lean)} ${n(y - h)}Q${n(x + w + lean * 0.3)} ${n(y - h * 0.5)} ${n(x + w)} ${y}z" fill="${fill}"/>`;
const stem = (x, y, h, lean) => `<path d="M${n(x)} ${y}Q${n(x)} ${n(y - h * 0.5)} ${n(x + lean)} ${n(y - h)}" fill="none" stroke="#3a9a4c" stroke-width="${n(Math.max(1, h / 28))}"/>`;
const petals = (x, y, z, count, fill, core) => `<g transform="translate(${n(x)} ${n(y)})" fill="${fill}">${Array.from({ length: count }, (_, i) => `<ellipse cy="${n(-z * 0.62)}" rx="${n((z * 2) / count)}" ry="${n(z * 0.5)}" transform="rotate(${n((i * 360) / count)})"/>`).join("")}<circle r="${n(z * 0.34)}" fill="${core}"/></g>`;
const daisy = (x, y, z) => petals(x, y, z, 9, "#fff", "#f7bf2e");
const cosmos = (x, y, z, c = "#f58fa8") => petals(x, y, z, 6, c, "#ffd95a");
const tulip = (x, y, z) => `<g transform="translate(${n(x)} ${n(y)})"><path d="M${n(-z * 0.72)} ${n(-z * 0.95)}L${n(-z * 0.3)} ${n(-z * 0.5)}L0 ${n(-z * 1.15)}L${n(z * 0.3)} ${n(-z * 0.5)}L${n(z * 0.72)} ${n(-z * 0.95)}Q${n(z * 1.05)} ${n(z * 0.6)} 0 ${n(z * 0.6)}Q${n(-z * 1.05)} ${n(z * 0.6)} ${n(-z * 0.72)} ${n(-z * 0.95)}z" fill="#f0705a"/><path d="M0 ${n(-z * 1.15)}Q${n(z * 0.62)} ${n(-z * 0.1)} 0 ${n(z * 0.6)}Q${n(-z * 0.62)} ${n(-z * 0.1)} 0 ${n(-z * 1.15)}z" fill="#ff927c"/></g>`;
const bells = (x, y, h) => stem(x, y, h, 5) + [0.98, 0.8, 0.62].map((k, i) => `<path d="M${n(x + 5 * k)} ${n(y - h * k)}q${i % 2 ? -7 : 7} 0 ${i % 2 ? -7 : 7} 8q${i % 2 ? 3 : -3} -2 ${i % 2 ? 6 : -6} 0z" fill="#8f9bf0"/>`).join("");
const mushroom = (x, y, z) => `<g transform="translate(${n(x)} ${y})"><path d="M${n(-z * 0.22)} 0Q${n(-z * 0.12)} ${n(-z * 0.5)} ${n(-z * 0.2)} ${n(-z * 0.8)}H${n(z * 0.2)}Q${n(z * 0.12)} ${n(-z * 0.5)} ${n(z * 0.24)} 0z" fill="#fff3dc"/><path d="M${n(-z * 0.72)} ${n(-z * 0.7)}Q${n(-z * 0.6)} ${n(-z * 1.5)} 0 ${n(-z * 1.5)}T${n(z * 0.72)} ${n(-z * 0.7)}Q0 ${n(-z * 0.5)} ${n(-z * 0.72)} ${n(-z * 0.7)}z" fill="#ee6a55"/><g fill="#fff"><circle cx="${n(-z * 0.3)}" cy="${n(-z)}" r="${n(z * 0.11)}"/><circle cx="${n(z * 0.12)}" cy="${n(-z * 1.22)}" r="${n(z * 0.13)}"/><circle cx="${n(z * 0.4)}" cy="${n(-z * 0.88)}" r="${n(z * 0.09)}"/></g></g>`;
const fern = (x, y, h, lean) => {
  let o = stem(x, y, h, lean);
  for (let t = 0.15; t < 1; t += 0.09) {
    const px = x + lean * t * t, py = y - h * t, len = h * 0.36 * (1.1 - t);
    o += leaf(px, py, len, -25 + lean * 0.5, "#46ad55", 0.2) + leaf(px, py, len, 205 + lean * 0.5, "#5cbb4e", 0.2);
  }
  return o;
};

/** Leaves along the points of `line` (each [x, y, direction in degrees]), one side then the other. */
const along = (line, size, sides, fat) => line.map(([x, y, d], i) => leaf(x, y, size * r(0.8, 1.15), d + sides[i % sides.length] + r(-9, 9), G[i % 4], fat)).join("");

const files = {};
const svg = (name, w, h, body) => (files[name] = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>\n`);

// The meadow: a tile that repeats; what stands near its ends stays inside it.
{
  const W = 640, H = 110; let o = "";
  for (let i = 0; i < 90; i++) o += blade(6 + (i * (W - 12)) / 90 + r(-3, 3), H, r(26, 52), r(-9, 9), r(1.6, 3), pick(["#5cbb4e", "#6cc257", "#4bb052"]));
  o += fern(56, H, 74, -14) + fern(70, H, 62, 16) + fern(452, H, 78, 14) + fern(438, H, 60, -14);
  for (const [x, h, z] of [[120, 72, 9], [138, 56, 7.5], [300, 66, 8.5], [322, 82, 10], [560, 60, 8], [585, 76, 9.5]]) o += stem(x, H, h, 4) + daisy(x + 4, H - h, z);
  for (const [x, h, z] of [[190, 70, 9], [212, 54, 7], [392, 62, 8], [612, 52, 7]]) o += stem(x, H, h, -4) + leaf(x, H, h * 0.6, -72, "#46ad55", 0.16) + tulip(x - 4, H - h, z);
  for (const [x, h] of [[255, 64], [268, 50], [510, 66]]) o += bells(x, H, h);
  for (const [x, h, z] of [[352, 58, 8], [500, 48, 7]]) o += stem(x, H, h, 3) + cosmos(x + 3, H - h, z);
  o += mushroom(164, H, 22) + mushroom(182, H, 14) + mushroom(536, H, 20);
  for (let i = 0; i < 110; i++) o += blade(5 + (i * (W - 10)) / 110 + r(-2, 2), H, r(12, 30), r(-7, 7), r(1.5, 2.8), pick(["#3aa655", "#46ad55", "#2f9b4e"]));
  svg("meadow", W, H, o);
}
// The trees, each in a file of its own: deco.js stands them on the hills. A crown is clumps of
// leaves in four tones, dark below and lit from the upper left, with loose leaves at its edge.
const clump = (x, y, z, fill) => {
  const k = Math.max(7, Math.round(z * 0.75)), pts = Array.from({ length: k }, (_, i) => { const a = (i / k) * Math.PI * 2 + r(-0.12, 0.12), d = z * r(0.82, 1.06); return [x + d * Math.cos(a), y + d * 0.86 * Math.sin(a)]; });
  return `<path d="M${n(pts[0][0])} ${n(pts[0][1])}${pts.map((p, i) => { const q = pts[(i + 1) % k], mx = (p[0] + q[0]) / 2, my = (p[1] + q[1]) / 2; return `Q${n(x + (mx - x) * 1.24)} ${n(y + (my - y) * 1.24)} ${n(q[0])} ${n(q[1])}`; }).join("")}z" fill="${fill}"/>`;
};
const speck = (x, y, z, fill) => `<ellipse cx="${n(x)}" cy="${n(y)}" rx="${n(z)}" ry="${n(z * 0.5)}" transform="rotate(${Math.round(r(-70, 70))} ${n(x)} ${n(y)})" fill="${fill}"/>`;
/** A crown over the lobes `at` ([x, y, size]), in `tone` from dark to light. */
const crown = (at, tone, loose = 1) => {
  let o = "";
  for (const [x, y, z] of at) o += clump(x + z * 0.06, y + z * 0.12, z, tone[0]);
  for (const [x, y, z] of at) for (let i = 0; i < 3; i++) o += clump(x + z * r(-0.42, 0.22), y + z * r(-0.42, 0.18), z * r(0.42, 0.6), tone[1]);
  for (const [x, y, z] of at) for (let i = 0; i < 4; i++) o += clump(x + z * r(-0.58, 0.16), y + z * r(-0.62, -0.02), z * r(0.2, 0.33), tone[2]);
  for (const [x, y, z] of at) for (let i = 0; i < 3; i++) o += clump(x + z * r(-0.55, 0), y + z * r(-0.68, -0.25), z * r(0.1, 0.17), tone[3]);
  for (const [x, y, z] of at) for (let i = 0; i < 12 * loose; i++) { const a = r(0, 6.28), d = z * r(0.3, 1.12); o += speck(x + d * Math.cos(a), y + d * 0.88 * Math.sin(a), r(1.2, 2.3), a > 3.4 && a < 5.6 ? pick([tone[2], tone[3]]) : pick([tone[0], tone[1]])); }
  return o;
};
/** A limb from [x, y] to [x, y], `a` wide at its foot and `b` at its end, bent by `bend`. */
const limb = ([x1, y1], [x2, y2], a, b, bend, fill) => { const mx = (x1 + x2) / 2 + bend, my = (y1 + y2) / 2; return `<path d="M${n(x1 - a)} ${n(y1)}Q${n(mx - (a + b) / 2)} ${n(my)} ${n(x2 - b)} ${n(y2)}L${n(x2 + b)} ${n(y2)}Q${n(mx + (a + b) / 2)} ${n(my)} ${n(x1 + a)} ${n(y1)}z" fill="${fill}"/>`; };
const BARK = "#8a6a4c", BARK_D = "#6f5239";
const LEAFY = ["#3f9553", "#58b056", "#80ca62", "#b0e07c"];
{ // An oak: a broad crown on a trunk that forks.
  const back = crown([[62, 86, 26], [118, 84, 27], [90, 74, 30]], ["#37874b", "#45994f", "#58b056", "#6fbe5b"], 0.4);
  const wood = `<path d="M78 168Q86 158 84 138Q83 122 74 108L78 105Q86 114 89 124Q91 112 90 96H95Q95 114 97 122Q102 112 112 104L115 108Q102 122 100 138Q99 158 108 168Q93 164 78 168z" fill="${BARK}"/><path d="M97 122Q102 112 112 104L115 108Q102 122 100 138Q99 158 108 168Q99 165 94 166Q97 146 97 122z" fill="${BARK_D}"/>`;
  svg("oak", 180, 170, back + wood + crown([[44, 78, 25], [136, 76, 26], [66, 56, 29], [113, 53, 30], [90, 36, 27], [90, 74, 20]], LEAFY));
}
{ // A birch: slim, white-barked, its crown narrow and airy.
  const marks = Array.from({ length: 9 }, (_, i) => `<path d="M${n(48 + r(0, 3))} ${n(162 - i * 9 + r(-2, 2))}h${n(r(2, 4))}" stroke="#6b6a5e" stroke-width="1.1"/>`).join("");
  svg("birch", 104, 170, crown([[42, 94, 15], [64, 88, 16]], ["#4c9f55", "#66b75a", "#84ca62", "#a0d870"], 0.6) + limb([51, 168], [53, 40], 4, 1.2, -4, "#eef0e4") + limb([52.8, 168], [54, 60], 1.6, 0.4, -3.4, "#c9cebd") + limb([50, 112], [34, 88], 1.5, 0.7, 0, "#dfe3d4") + limb([51, 100], [70, 76], 1.5, 0.7, 0, "#cfd4c3") + marks
    + crown([[36, 74, 14], [68, 68, 15], [48, 54, 17], [60, 38, 14], [50, 22, 11]], ["#55a857", "#78c25f", "#a0d870", "#c9ec90"], 1.4));
}
{ // A cherry in blossom, leaning a little.
  const wood = limb([70, 168], [78, 104], 6, 3.6, -7, "#7d5a4c") + limb([76, 118], [48, 86], 2.8, 1.2, 0, "#7d5a4c") + limb([77, 114], [108, 84], 2.8, 1.2, 0, "#66483d") + limb([78, 106], [80, 66], 2.8, 1, 3, "#7d5a4c");
  svg("cherry", 156, 170, crown([[60, 88, 19], [98, 86, 20]], ["#dd8fa6", "#e8a3b6", "#f2b8c6", "#f8cdd6"], 0.4) + wood + crown([[36, 78, 19], [118, 74, 20], [58, 58, 23], [98, 54, 24], [78, 38, 20]], ["#e795ac", "#f3b0c1", "#fac9d4", "#ffe6ea"], 1.4));
}
/** A fir: boughs in tiers, each with a drooping, ragged hem over its own shadow. */
const fir = (w, h, tiers, tone) => {
  const c = w / 2; let o = limb([c, h], [c, h - 30], 3.6, 2.6, 0, BARK_D);
  for (let i = tiers - 1; i >= 0; i--) {
    const t = i / (tiers - 1), top = 4 + (h - 60) * t * 0.92, half = 6 + (w / 2 - 9) * t ** 0.85, foot = top + 20 + 22 * t, teeth = 5 + Math.round(t * 5);
    const hem = (sx, dy) => { let p = `M${c} ${n(top)}`; const ls = [], m = teeth * 2;
      for (let k = 0; k <= m; k++) { const u = (k / m) * 2 - 1, drop = foot + dy - 9 * (1 - Math.abs(u)) * -0.5 - 7 * Math.abs(u) ** 2 + (k % 2 ? -4.5 : 1.5) + r(-1, 1); ls.push([c + half * sx * u, drop]); }
      p += `Q${n(c - half * 0.25)} ${n(top + (foot - top) * 0.62)} ${n(ls[0][0])} ${n(ls[0][1])}`; for (const q of ls.slice(1)) p += `L${n(q[0])} ${n(q[1])}`;
      return p + `Q${n(c + half * 0.25)} ${n(top + (foot - top) * 0.62)} ${c} ${n(top)}z`; };
    o += `<path d="${hem(1, 3)}" fill="${tone[0]}"/><path d="${hem(0.94, -1)}" fill="${tone[1]}"/>`;
    for (let k = 0; k < 3 + teeth; k++) { const u = r(-0.8, 0.25), y = top + (foot - top) * r(0.45, 0.86); o += `<path d="M${n(c + half * u * 0.75)} ${n(y - 4)}q${n(u * 5 - 1)} 3 ${n(u * 9 - 2)} 7" stroke="${tone[2]}" stroke-width="1.5" stroke-linecap="round" fill="none"/>`; }
  }
  return o;
};
svg("fir", 96, 170, fir(96, 170, 8, ["#2f8052", "#439a5c", "#74bf72"]));
svg("spruce", 70, 140, fir(70, 140, 7, ["#3a8c5c", "#54a968", "#8bcf82"]));
svg("bush", 92, 48, crown([[22, 32, 14], [68, 31, 15], [45, 25, 18]], LEAFY) + [[24, 24], [40, 14], [56, 20], [70, 26], [34, 30]].map(([x, y]) => daisy(x, y, 3)).join(""));
// The vine that hangs under the title bar: a tile, its stem a whole wave long.
{
  const W = 320, H = 24; const y = (x) => 4 + 2.4 * Math.sin((x / W) * Math.PI * 6);
  let o = `<path d="M${Array.from({ length: 81 }, (_, i) => `${i * 4} ${n(y(i * 4))}`).join("L")}" fill="none" stroke="#3a9a4c" stroke-width="1.6"/>`;
  for (let x = 8, i = 0; x < W - 8; x += r(9, 14), i++) o += leaf(x, y(x), r(9, 15), r(35, 145), G[i % 5], 0.36);
  for (const x of [58, 172, 268]) o += daisy(x, y(x) + 5, 4.2);
  o += `<path d="M112 6q-4 8 1 12t-3 5M226 6q5 6 0 11" fill="none" stroke="#5cbb4e" stroke-width="1.1" stroke-linecap="round"/>`;
  svg("vine", W, H, o);
}
// Ivy round a card's top left corner. It keeps to the edge: the card's title starts 14px in.
{
  const line = [];
  for (let i = 0; i < 3; i++) line.push([2, 42 - i * 12, -90]);
  for (let i = 0; i < 9; i++) line.push([14 + i * 13, 3 + Math.sin(i) * 0.8, 0]);
  svg("corner", 140, 92, `<path d="M6 54q-5-4-4-12V16Q3 3 16 3q12 2 26 0t26 0 26 0 24 0q9 1 8 6t-5 1" fill="none" stroke="#3a9a4c" stroke-width="1.4" stroke-linecap="round"/>` + along(line, 11, [38, -42], 0.38) + daisy(6, 7, 5) + daisy(66, 4, 3.8));
}
// What grows at a card's foot, three kinds.
{
  const W = 130, H = 26;
  const grass = () => Array.from({ length: 34 }, (_, i) => { const k = Math.sin(((i + 1) / 35) * Math.PI); return blade(4 + i * 3.6, H, 5 + 9 * k * r(0.6, 1.2), r(-4, 4), r(1, 1.7), pick(G)); }).join("");
  svg("tuft-1", W, H, stem(48, H, 17, 2) + daisy(50, 9, 5) + stem(66, H, 13, 2) + daisy(68, 13, 4) + stem(88, H, 15, -2) + daisy(86, 11, 4.4) + grass());
  svg("tuft-2", W, H, mushroom(56, H, 13) + mushroom(72, H, 9) + stem(92, H, 14, 2) + cosmos(94, 12, 4.4) + grass());
  svg("tuft-3", W, H, stem(46, H, 16, 2) + tulip(48, 10, 5) + stem(82, H, 17, -2) + cosmos(80, 9, 4.8) + stem(62, H, 12, 1) + tulip(63, 14, 4) + grass());
}
// Leaves printed faintly in a card, under what the widget shows.
{
  const ink = (body) => `<g fill="#3aa655" fill-opacity=".09" stroke="#3aa655" stroke-opacity=".15" stroke-width="1.1">${body}</g>`;
  const plain = (x, y, len, deg, fat) => { const w = len * fat; return `<path transform="translate(${n(x)} ${n(y)}) rotate(${n(deg)})" d="M0 0C${n(len * 0.2)} ${n(-w)} ${n(len * 0.65)} ${n(-w)} ${n(len)} 0C${n(len * 0.65)} ${n(w)} ${n(len * 0.2)} ${n(w)} 0 0zM0 0H${n(len * 0.85)}"/>`; };
  let f = `<path d="M176 200Q150 110 60 26" fill="none"/>`;
  for (let i = 0; i < 13; i++) { const t = 0.06 + i * 0.072, x = 176 * (1 - t) ** 2 + 300 * t * (1 - t) + 60 * t * t, y = 200 * (1 - t) ** 2 + 220 * t * (1 - t) + 26 * t * t, z = 64 * (1.12 - t); f += plain(x, y, z, -20 - t * 22, 0.15) + plain(x, y, z, 190 + t * 24, 0.15); }
  svg("print-1", 200, 200, ink(f));
  let b = `<path d="M190 200Q150 90 40 40" fill="none"/>`;
  for (let i = 0; i < 7; i++) { const t = 0.12 + i * 0.13, x = 190 * (1 - t) ** 2 + 300 * t * (1 - t) + 40 * t * t, y = 200 * (1 - t) ** 2 + 180 * t * (1 - t) + 40 * t * t; b += plain(x, y, 54 - i * 3, -75 + i * 6, 0.3) + plain(x, y, 54 - i * 3, 178 + i * 7, 0.3); }
  svg("print-2", 200, 200, ink(b + plain(40, 40, 40, 205, 0.3)));
  // A big daisy, leaning, with two leaves on its stem.
  svg("print-3", 200, 200, ink(`<path d="M104 92Q150 140 160 200" fill="none"/>` + Array.from({ length: 13 }, (_, i) => plain(96 + 15 * Math.cos((i * Math.PI * 2) / 13), 82 + 15 * Math.sin((i * Math.PI * 2) / 13), 52, (i * 360) / 13, 0.17)).join("") + `<circle cx="96" cy="82" r="15"/>` + plain(148, 150, 54, -28, 0.24) + plain(155, 172, 62, 196, 0.24)));
}
for (const [name, body] of Object.entries(files)) fs.writeFileSync(path.join(OUT, `grove-${name}.svg`), body);
console.log(Object.entries(files).map(([k, v]) => `${k} ${(v.length / 1024).toFixed(1)}k`).join(", "));
