// Mochi: a land of clouds where the sweets live — cats, bunnies, a bear, dango, strawberries — by
// day and by night, and one of them peeking into each card.
import { at, circle, ellipse, line, n, ngon, path, rng, smooth, svg } from "../draw.mjs";

const r = rng(2525), INK = "#6b4a6e", BLUSH = "#ff9dbd";
const face = (y = 0, z = 1, asleep = false) => (asleep ? line(`M${-13 * z} ${y}q${4 * z} ${4 * z} ${8 * z} 0M${5 * z} ${y}q${4 * z} ${4 * z} ${8 * z} 0`, INK, 1.9 * z) : [-9, 9].map((x) => ellipse(x * z, y, 2.5 * z, 3.1 * z, INK) + circle((x + 0.9) * z, y - 1.2 * z, 0.95 * z, "#fff")).join(""))
  + line(`M${-3.4 * z} ${y + 4.6 * z}q${1.7 * z} ${2.6 * z} ${3.4 * z} 0q${1.7 * z} ${2.6 * z} ${3.4 * z} 0`, INK, 1.4 * z) + ellipse(-16 * z, y + 5 * z, 4.2 * z, 2.6 * z, BLUSH, `opacity=".75"`) + ellipse(16 * z, y + 5 * z, 4.2 * z, 2.6 * z, BLUSH, `opacity=".75"`);
const body = (w, h, fill, edge) => path(`M${-w} -6C${-w * 1.06} ${n(-h * 0.7)} ${n(-w * 0.55)} ${-h} 0 ${-h}S${n(w * 1.06)} ${n(-h * 0.7)} ${w} -6Q${w} 0 ${n(w * 0.8)} 0H${n(-w * 0.8)}Q${-w} 0 ${-w} -6z`, `fill="${fill}" stroke="${edge}" stroke-width="2.4"`);
const shine = (w, h) => line(`M${n(-w * 0.66)} ${n(-h * 0.62)}Q${n(-w * 0.5)} ${n(-h * 0.84)} ${n(-w * 0.24)} ${n(-h * 0.9)}`, "#fff", 3, `opacity=".9"`);
const cat = (fill = "#fff", edge = "#f3a9c8", sleep = false) => path("M-30 -30L-29 -60Q-28 -64 -24 -61L-8 -48zM30 -30L29 -60Q28 -64 24 -61L8 -48z", `fill="${fill}" stroke="${edge}" stroke-width="2.4" stroke-linejoin="round"`) + path("M-25 -44L-25 -54L-16 -48zM25 -44L25 -54L16 -48z", `fill="#ffc2da"`) + body(35, 52, fill, edge) + face(-24, 1, sleep) + line("M-26 -22L-37 -25M-26 -18L-37 -17M26 -22L37 -25M26 -18L37 -17", edge, 1.4) + line("M34 -8C50 -6 50 -26 42 -28", edge, 6) + line("M34 -8C50 -6 50 -26 42 -28", fill, 2.4);
const bunny = (fill = "#fff0f7", edge = "#f3a9c8") => [-1, 1].map((s) => path(`M${s * 8} -44C${s * 2} -70 ${s * 8} -92 ${s * 17} -90C${s * 26} -88 ${s * 26} -62 ${s * 20} -42z`, `fill="${fill}" stroke="${edge}" stroke-width="2.4"`) + path(`M${s * 12} -50C${s * 9} -68 ${s * 12} -82 ${s * 16.5} -81C${s * 21} -79 ${s * 20} -62 ${s * 17} -49z`, `fill="#ffc2da"`)).join("") + body(33, 50, fill, edge) + face(-24) + at(21, -46, path("M0 0C-10 -9 -14 6 0 0C14 6 10 -9 0 0z", `fill="#ff8fb8" stroke="#e8699a" stroke-width="1.2"`) + circle(0, 0, 2.6, "#ffd0e2"));
const bear = () => circle(-24, -44, 11, "#f3cfa4", `stroke="#dca874" stroke-width="2.4"`) + circle(24, -44, 11, "#f3cfa4", `stroke="#dca874" stroke-width="2.4"`) + circle(-24, -44, 5, "#ffc2da") + circle(24, -44, 5, "#ffc2da") + body(35, 52, "#f8dcb8", "#dca874") + ellipse(0, -18, 11, 8, "#fff4e2") + face(-24);
const dango = () => line("M0 0V-104", "#d9b48a", 4) + [["#c9ecb4", "#93c97a", -26], ["#fff8ec", "#e8d3b4", -54], ["#ffc4d8", "#f093b4", -82]].map(([f, e, y], i) => circle(0, y, 17, f, `stroke="${e}" stroke-width="2.4"`) + line(`M-10 ${y - 7}Q-7 ${y - 12} -2 ${y - 13}`, "#fff", 2.4) + (i === 1 ? at(0, 0, face(y - 1, 0.62)) : "")).join("");
const onigiri = () => path("M0 -56C8 -56 13 -52 17 -45L34 -14C38 -6 34 0 25 0H-25C-34 0 -38 -6 -34 -14L-17 -45C-13 -52 -8 -56 0 -56z", `fill="#fff" stroke="#dccfe4" stroke-width="2.4"`) + path("M-13 0V-15Q-13 -17 -11 -17H11Q13 -17 13 -15V0z", `fill="#4d4563"`) + face(-30, 0.85);
const star = (x, y, z, c) => at(x, y, path(smooth(ngon(5, z, z * 0.55), true), `fill="${c}" stroke="#fff" stroke-width="1.6"`));
const heart = (x, y, z, c, t = 0) => at(x, y, path(`M0 ${z}C${-z * 1.7} ${n(-z * 0.2)} ${n(-z * 0.9)} ${n(-z * 1.4)} 0 ${n(-z * 0.45)}C${n(z * 0.9)} ${n(-z * 1.4)} ${z * 1.7} ${n(-z * 0.2)} 0 ${z}z`, `fill="${c}"`), `rotate(${t})`);

const W = 1400, H = 210;
/** Puffs of cloud side by side, the same at both ends of the tile. */
function puffs(base, lo, hi, step, fill, edge) {
  const list = [];
  for (let x = 0; x < W; x += step * r(0.8, 1.15)) list.push([x, r(lo, hi)]);
  const all = [...list, ...list.map(([x, z]) => [x + W, z]), ...list.map(([x, z]) => [x - W, z])].filter(([x, z]) => x > -z && x < W + z);
  return all.map(([x, z]) => circle(x, base, z + 2.4, edge)).join("") + all.map(([x, z]) => circle(x, base, z, fill)).join("") + `<rect y="${base}" width="${W}" height="${H - base}" fill="${fill}"/>` + all.filter((_, i) => i % 2).map(([x, z]) => line(`M${n(x - z * 0.6)} ${n(base - z * 0.55)}A${n(z * 0.82)} ${n(z * 0.82)} 0 0 1 ${n(x - z * 0.1)} ${n(base - z * 0.8)}`, "#fff", 3, `opacity=".55"`)).join("");
}
function land(c) {
  r(); // the two lands differ in colour only: each starts the numbers at the same place
  return svg(W, H, puffs(168, 26, 48, 66, c.back, c.backEdge) + puffs(190, 18, 34, 52, c.mid, c.midEdge)
    + [[170, 184, cat("#ffe3b8", "#eebb7c", true)], [560, 184, bunny()], [900, 188, dango()], [1210, 188, onigiri()]].map(([x, y, b]) => at(x, y, b, "scale(.8)")).join("")
    + puffs(212, 16, 27, 40, c.front, c.frontEdge) + star(700, 112, 8, "#ffe08a") + star(1060, 100, 7, "#cbb6ff") + heart(360, 108, 7, "#ff9cc5", 12));
}
const state = { back: "#f3e4ff", backEdge: "#dcc6f5", mid: "#ffeaf4", midEdge: "#f8c9de", front: "#ffffff", frontEdge: "#f6d3e4" };
const night = { back: "#4a3b80", backEdge: "#6351a0", mid: "#5a4893", midEdge: "#7a66b8", front: "#6d5aa8", frontEdge: "#8f7bca" };
// Cut off by the card's foot, as if they stood behind it.
export default { day: land(state), night: land(night), "print-1": svg(150, 110, at(92, 118, cat(), "scale(1.35)") + heart(26, 84, 8, "#ff9cc5", -14)), "print-2": svg(150, 124, at(96, 132, bunny(), "scale(1.28)") + star(30, 96, 9, "#ffe08a")), "print-3": svg(150, 112, at(92, 120, bear(), "scale(1.3)") + heart(24, 88, 7, "#cbb6ff", 12)) };
