// Aurora: a spruce forest and a cabin under the peaks, frost on the cards, icicles on the title bar.
import { circle, ellipse, glow, grad, line, n, path, polar, rect, rng, smooth, svg, times } from "../draw.mjs";

const r = rng(6771);

/** A spruce: boughs that hang, each a little different, with snow on top of them. */
function spruce(x, y, h, fill, snow) {
  const w = h * r(0.2, 0.26), rows = Math.max(7, Math.round(h / 13)), side = (s) => {
    const pts = [];
    for (let i = 0; i < rows; i++) {
      const k = (i + 1) / rows, by = y - h + h * 0.94 * k, bw = w * Math.pow(k, 0.85) * r(0.78, 1.12);
      pts.push([x + s * bw * 0.34, by - (h / rows) * 0.55], [x + s * bw * 0.72, by - (h / rows) * 0.2], [x + s * bw, by + (h / rows) * 0.3], [x + s * bw * 0.62, by + (h / rows) * 0.12]);
    }
    return pts;
  };
  const L = side(-1), R = side(1);
  let o = rect(x - h * 0.014, y - h * 0.08, h * 0.028, h * 0.1, fill) + path(`M${n(x)} ${n(y - h)}L${L.map((p) => p.map(n).join(" ")).join("L")}L${n(x)} ${n(y - h * 0.03)}L${R.reverse().map((p) => p.map(n).join(" ")).join("L")}z`, `fill="${fill}"`);
  if (snow) for (const pts of [L, R.reverse()]) for (let i = 1; i < pts.length; i += 4) if (r() < 0.8) o += line(`M${pts[i - 1].map(n).join(" ")}Q${n(pts[i][0])} ${n(pts[i][1] - 1)} ${pts[i + 1].map(n).join(" ")}`, snow, h * 0.013, `opacity="${n(r(0.35, 0.85))}"`);
  return o;
}
const W = 1500, H = 230;
const ground = (base, a, p) => `${smooth(Array.from({ length: 31 }, (_, i) => [i * 50, base + a * Math.sin((i * 50 * Math.PI * 2 * p) / W)]))}V${H}H0z`;
const cabin = (x, y) => ellipse(x + 22, y - 14, 92, 46, "url(#warm)") + path(`M${x} ${y}V${y - 34}L${x + 34} ${y - 58}L${x + 68} ${y - 34}V${y}z`, `fill="#1b1410"`) + line(times(4, (i) => `M${x + 2} ${y - 7 - i * 7}H${x + 66}`), "#33261d", 1.2)
  + path(`M${x - 9} ${y - 30}L${x + 34} ${y - 64}L${x + 77} ${y - 30}L${x + 70} ${y - 28}L${x + 34} ${y - 54}L${x - 2} ${y - 28}z`, `fill="#dcecf8"`) + rect(x + 50, y - 72, 9, 22, "#241a14") + rect(x + 48, y - 75, 13, 4, "#dcecf8")
  + rect(x + 11, y - 27, 15, 14, "#ffcf7a") + rect(x + 42, y - 27, 15, 14, "#ffcf7a") + rect(x + 29, y - 24, 10, 24, "#3a281c") + line(`M${x + 18.5} ${y - 27}V${y - 13}M${x + 11} ${y - 20}H${x + 26}M${x + 49.5} ${y - 27}V${y - 13}M${x + 42} ${y - 20}H${x + 57}`, "#5a3a1e", 1.4)
  + line(smooth([[x + 54, y - 78], [x + 60, y - 94], [x + 52, y - 108], [x + 64, y - 126], [x + 58, y - 146]]), "#cfe2f2", 6, `opacity=".16"`);
const row = (count, base, lo, hi, fill, snow, skip = []) => times(count, (i) => { const x = (i + 0.5) * (W / count) + r(-18, 18); return skip.some(([a, b]) => x > a && x < b) || x < 34 || x > W - 34 ? "" : spruce(x, base + r(-3, 5), r(lo, hi), fill, snow); });
const forest = svg(W, H, path(ground(184, 5, 2), `fill="#0d2742"`) + row(46, 190, 52, 96, "#0b2440", "") + path(ground(200, 6, 1), `fill="#a9c9e2" opacity=".5"`) + path(ground(203, 6, 1), `fill="#10304d"`) + cabin(930, 205)
  + row(26, 210, 84, 160, "#061a2c", "#cfe6f7", [[868, 1046]]) + path(ground(214, 4, 3), `fill="#dcecf8" opacity=".85"`) + path(ground(217, 4, 3), `fill="url(#sn)"`) + times(60, () => ellipse(r(0, W), r(220, 229), r(1, 5), 0.8, "#fff", `opacity="${n(r(0.1, 0.4))}"`)), grad("sn", ["#8fb3d1", "#1b3c5c"]) + glow("warm", "#ffb54a", 0.5));

/** A snowflake: one arm, turned six times. */
function flake(z, arms, c = "#c6f7ff", w = 1.6) {
  const arm = line(`M0 0V${n(-z)}${arms.map(([k, len, deg]) => [-1, 1].map((s) => { const [ex, ey] = polar(z * len, -90 + s * deg, 0, -z * k); return `M0 ${n(-z * k)}L${n(ex)} ${n(ey)}`; }).join("")).join("")}`, c, w);
  return times(6, (i) => `<g transform="rotate(${i * 60})">${arm}</g>`);
}
const F1 = [[0.28, 0.2, 60], [0.5, 0.32, 60], [0.7, 0.22, 60], [0.86, 0.12, 60]], F2 = [[0.34, 0.34, 60], [0.62, 0.16, 60], [0.8, 0.2, 52]], F3 = [[0.22, 0.14, 60], [0.42, 0.26, 60], [0.56, 0.3, 60], [0.7, 0.24, 60], [0.84, 0.14, 60]];
const plate = (z, c) => line(`${[0.24, 0.36].map((k) => `M${Array.from({ length: 6 }, (_, i) => polar(z * k, i * 60 - 90).map(n).join(" ")).join("L")}z`).join("")}`, c, 1.2);
const put = (x, y, z, arms, c, w, turn = 0, p = "") => `<g transform="translate(${x} ${y}) rotate(${turn})">${flake(z, arms, c, w)}${p}</g>`;

/** Frost that creeps in from the top and right edges of a corner: feathers of ice, shorter as they go. */
function frost() {
  let stems = "", needles = "";
  const feather = (x, y, len, deg, bend) => {
    const pts = Array.from({ length: 8 }, (_, i) => { const k = i / 7, [px, py] = polar(len * k, deg + bend * k, x, y); return [px, py]; });
    stems += smooth(pts);
    for (let i = 0; i < 7; i++) for (const s of [-1, 1]) {
      const [px, py] = pts[i], q = len * 0.34 * (1 - i / 8) * r(0.7, 1.1), a = deg + bend * (i / 7) + s * 52, [ex, ey] = polar(q, a, px, py);
      needles += `M${n(px)} ${n(py)}L${n(ex)} ${n(ey)}`;
      for (const t of [-1, 1]) { const [mx, my] = polar(q * 0.5, a, px, py), [fx, fy] = polar(q * 0.32, a + t * 50, mx, my); needles += `M${n(mx)} ${n(my)}L${n(fx)} ${n(fy)}`; }
    }
  };
  for (let x = 198, k = 1; x > 40; x -= r(13, 21), k *= 0.87) feather(x, -1, 46 * k * r(0.75, 1.1), r(112, 140), r(14, 40));
  for (let y = 12, k = 0.95; y < 100; y += r(12, 18), k *= 0.82) feather(201, y, 44 * k * r(0.75, 1.1), r(150, 172), r(-34, -12));
  return svg(200, 120, line(needles, "#c6f7ff", 0.8, `opacity=".8"`) + line(stems, "#eaffff", 1.3));
}
let ice = "";
for (let x = 0; x < 480;) { const w = r(7, 17), h = r(4, 19); ice += path(`M${n(x)} 0Q${n(x + w * 0.42)} 2 ${n(x + w * 0.5)} ${n(h)}Q${n(x + w * 0.58)} 2 ${n(Math.min(480, x + w))} 0z`, `fill="url(#ic)"`); x += w * r(0.85, 1.1); }

export default {
  forest, frost: frost(), icicles: svg(480, 20, ice, grad("ic", [[0, "#eafcff", 0.85], [1, "#7fdcff", 0.25]])),
  "print-1": svg(170, 150, put(108, 88, 56, F1, "#c6f7ff", 1.7, 0, plate(56, "#c6f7ff")) + put(34, 118, 17, F2, "#a07bff", 1.2, 12)),
  "print-2": svg(170, 150, put(106, 90, 54, F3, "#5dffc0", 1.5, 8) + put(40, 50, 15, F2, "#56d7ff", 1.2, 20)),
  "print-3": svg(170, 150, put(110, 90, 54, F2, "#b79bff", 1.8, 15, plate(54, "#b79bff")) + put(38, 122, 20, F1, "#5dffc0", 1.1, 0)),
  clock: svg(72, 72, circle(36, 36, 34, "url(#g)") + put(36, 36, 27, F1, "#eaffff", 1.7, 0, plate(27, "#5dffc0")), glow("g", "#5dffc0", 0.35)),
};
