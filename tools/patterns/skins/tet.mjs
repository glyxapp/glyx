// Tết: apricot and peach branches, and the face of a Đông Sơn drum behind them; blossoms on the cards.
import { at, circle, ellipse, line, n, ngon, path, polar, rng, smooth, svg, times } from "../draw.mjs";

const r = rng(1802), G = "#f2c230", D = "#d99a1e", R = "#c8102e";
/** A blossom of five notched petals, each lighter at its heart, with stamens. */
const bloom = (x, y, z, kind, turn = r(0, 72)) => {
  const [a, b, core] = kind === "mai" ? ["#ffd23a", "#f0a818", "#a8480e"] : ["#ffb3c8", "#ee7a9c", "#c8102e"];
  return at(x, y, times(5, (i) => `<g transform="rotate(${i * 72})">${path(`M0 0C${n(-z * 0.62)} ${n(-z * 0.3)} ${n(-z * 0.56)} ${n(-z * 1.02)} ${n(-z * 0.1)} ${n(-z)}Q0 ${n(-z * 0.88)} ${n(z * 0.1)} ${n(-z)}C${n(z * 0.56)} ${n(-z * 1.02)} ${n(z * 0.62)} ${n(-z * 0.3)} 0 0z`, `fill="${a}" stroke="${b}" stroke-width="${n(z * 0.06)}"`)}${line(`M0 ${n(-z * 0.2)}V${n(-z * 0.62)}`, b, z * 0.09, `opacity=".7"`)}</g>`)
    + times(9, (i) => { const p = polar(z * 0.42, i * 40); return line(`M0 0L${p.map(n).join(" ")}`, core, z * 0.045) + circle(...p, z * 0.075, "#fff0b0"); }) + circle(0, 0, z * 0.14, core), `rotate(${n(turn)})`);
};
const bud = (x, y, z, kind, deg) => at(x, y, ellipse(0, -z * 0.8, z * 0.52, z * 0.8, kind === "mai" ? "#f7c02c" : "#f28bab") + path(`M${n(-z * 0.5)} ${n(-z * 0.4)}Q0 ${n(-z * 0.9)} ${n(z * 0.5)} ${n(-z * 0.4)}Q${n(z * 0.4)} 0 0 0T${n(-z * 0.5)} ${n(-z * 0.4)}z`, `fill="#5f8a3a"`), `rotate(${n(deg + 90)})`);
function branch(w, h, x, y, deg, kind, size, depth = 3) {
  const wood = [], tips = [];
  const grow = (px, py, len, a, k, d) => {
    const pts = [[px, py]]; let q = a;
    for (let i = 0; i < 4; i++) { q += r(-20, 20); const last = pts[pts.length - 1]; pts.push(polar(len / 4, q, ...last)); }
    wood.push([smooth(pts), k]);
    pts.slice(1).forEach((p, i) => tips.push([...p, q, d, i]));
    if (d) for (let i = 1; i < 5; i++) { const s = i % 2 ? 1 : -1; if (i > 1 || d === depth) grow(...pts[i], len * r(0.42, 0.68), q + s * r(26, 58), k * 0.55, d - 1); }
  };
  grow(x, y, size, deg, size / 22, depth);
  let o = wood.map(([d, k]) => line(d, "#3d1f12", k + 1.4) + line(d, "#6b3a1e", k)).join("") + wood.slice(0, 5).map(([d, k]) => line(d, "#a5683a", k * 0.24, `transform="translate(-1 -1.500)"`)).join("");
  for (const [px, py, a, d] of tips) {
    if (px < 8 || px > w - 8 || py < 8 || py > h - 8) continue;
    const roll = r();
    if (d <= 1 && roll < 0.42) o += bloom(px, py, r(8, 14), kind);
    else if (roll < 0.62) o += bud(px, py, r(4, 7), kind, a + r(-50, 50));
    else if (roll < 0.74) o += at(px, py, path("M0 0C5 -6 14 -6 20 0C14 5 5 5 0 0z", `fill="#7fa84a"`) + line("M0 0H16", "#dcebb0", 0.8), `rotate(${n(a + r(-60, 60))})`);
  }
  return o;
}
/** The face of a bronze drum: a star of fourteen points, bands of figures, birds in flight. */
function drum() {
  const x = 330, c = (q, w = 1.2) => circle(x, x, q, "none", `stroke="${G}" stroke-width="${w}"`), ringOf = (count, q, f) => times(count, (i) => { const p = polar(q, (i * 360) / count - 90, x, x); return at(...p, f(i), `rotate(${n((i * 360) / count)})`); });
  const bird = `<path d="M-30 5C-20 3 -14 -3 -4 -4C-12 -12 -16 -20 -14 -26C-4 -22 4 -14 8 -5C14 -6 17 -10 21 -11C24 -12 27 -9 25 -7L42 -4L25 -3C20 1 12 4 4 4C-6 5 -18 9 -30 5z" fill="${G}"/><path d="M-30 5L-44 0M-30 6L-45 7M-29 7L-42 13" stroke="${G}" stroke-width="2"/>`;
  return svg(660, 660, path(ngon(14, 84, 34).map(([a, b], i) => `${i ? "L" : "M"}${n(a + x)} ${n(b + x)}`).join("") + "z", `fill="${G}"`) + ringOf(14, 72, () => `<g transform="rotate(12.860)">${line("M-6 10L0 -4L6 10M-3 10L0 3L3 10", G, 1.4)}</g>`)
    + [92, 98, 124, 130, 158, 164, 226, 232, 262, 268, 296, 302, 322, 328].map((q, i) => c(q, i > 11 ? 2 : 1.2)).join("") + ringOf(36, 111, () => circle(0, 0, 8, "none", `stroke="${G}" stroke-width="1.4"`) + circle(0, 0, 2.6, G)) + ringOf(48, 144, () => line("M-7 9L0 -9L7 9", G, 1.4))
    + ringOf(12, 194, () => bird) + ringOf(80, 247, () => line("M-5 11V-11M5 -11V11", G, 1)) + ringOf(60, 282, (i) => circle(0, 0, 7.5, "none", `stroke="${G}" stroke-width="1.3"`) + (i % 2 ? circle(0, 0, 2, G) : "")) + ringOf(96, 312, () => line("M-6 7L0 -7L6 7", G, 1.2)));
}
export default {
  mai: svg(430, 420, branch(430, 420, -8, 400, -58, "mai", 300)), dao: svg(430, 420, `<g transform="translate(430 0) scale(-1 1)">${branch(430, 420, -8, 396, -60, "dao", 300)}</g>`), drum: drum(),
  "print-1": svg(170, 140, branch(170, 140, 172, 132, -152, "mai", 120, 2)), "print-2": svg(170, 140, branch(170, 140, 172, 134, -150, "dao", 120, 2)), "print-3": svg(170, 140, bloom(118, 92, 34, "mai", 10) + bloom(70, 118, 17, "mai", 40) + bud(150, 44, 9, "mai", -60)),
};
