// PROJECT: circuit traces from the corners, a wireframe city, and tags, reticles and lattices on the cards.
import { at, circle, grad, line, n, ngon, path, polar, poly, rect, rng, svg, text, times } from "../draw.mjs";

const r = rng(2077), R = "#ff2e4d", C = "#00e5ff", K = "#f1f3f8";

/** Traces of a board: they leave one side together, turn by 45° and end in a pad. */
function board(c1, c2) {
  let o = "";
  for (let i = 0; i < 17; i++) {
    const y0 = 40 + i * 13, a = 60 + (i % 5) * 34 + i * 9, drop = (i < 9 ? -1 : 1) * r(18, 70), run = r(40, 230), x1 = a + Math.abs(drop), x2 = x1 + run, c = i % 4 === 1 ? c2 : c1;
    const more = r() < 0.5 ? `L${n(x2 + 26)} ${n(y0 + drop + 26 * Math.sign(drop))}V${n(y0 + drop + (26 + r(10, 40)) * Math.sign(drop))}` : "";
    const end = more ? [x2 + 26, Number(more.split("V")[1])] : [x2, y0 + drop];
    o += line(`M0 ${y0}H${a}L${n(x1)} ${n(y0 + drop)}H${n(x2)}${more}`, c, i % 3 ? 1.2 : 2.2, `opacity="${n(r(0.45, 0.95))}"`) + circle(...end, 4.4, "#06070b", `stroke="${c}" stroke-width="1.8"`) + (i % 3 ? "" : circle(...end, 1.6, c)) + (i % 4 ? "" : rect(a - 26, y0 - 3, 12, 6, "#06070b", `stroke="${c}"`));
  }
  const chip = [36, 120];
  o += rect(chip[0], chip[1], 66, 66, "#0d0f16", `stroke="${c1}" stroke-width="2"`) + rect(chip[0] + 9, chip[1] + 9, 48, 48, "none", `stroke="${c1}" stroke-opacity=".5"`) + line(times(7, (i) => `M${chip[0] + 9 + i * 8} ${chip[1]}v-7M${chip[0] + 9 + i * 8} ${chip[1] + 66}v7`), c1, 1.8) + path(poly([[chip[0] + 20, chip[1] + 22], [chip[0] + 33, chip[1] + 44], [chip[0] + 46, chip[1] + 22], [chip[0] + 39, chip[1] + 22], [chip[0] + 33, chip[1] + 33], [chip[0] + 27, chip[1] + 22]]), `fill="${c1}"`);
  return o;
}
function city() {
  const W = 1500, H = 250;
  let o = "";
  for (const [a, lo, hi, fill, step] of [[0.4, 70, 180, "#0a0c13", 62], [1, 40, 236, "#0b0d14", 84]]) for (let x = 0; x < W - 20;) {
    const w = Math.min(r(step * 0.55, step), W - x), h = r(lo, hi) * (0.65 + 0.35 * Math.abs(Math.sin(x / 210))), y = H - h, c = r() < 0.62 ? R : C, cut = r(8, 20), d = Math.min(12, w * 0.25);
    const top = r() < 0.5 ? [[x, H], [x, y + cut], [x + cut, y], [x + w, y], [x + w, H]] : [[x, H], [x, y], [x + w - cut, y], [x + w, y + cut], [x + w, H]];
    o += `<g opacity="${a}">${path(poly(top), `fill="${fill}" stroke="${c}" stroke-width="1.3"`)}${line(`M${n(x + w - d)} ${n(y + cut)}V${H}`, c, 0.8, `opacity=".45"`)}`;
    const kind = Math.floor(r(0, 4));
    if (kind === 0) o += line(times(Math.floor((h - 24) / 10), (i) => `M${n(x + 6)} ${n(y + cut + 8 + i * 10)}h${n((w - d - 12) * r(0.3, 1))}`), c, 2.2, `opacity=".55"`);
    else if (kind === 1) for (let wy = y + cut + 6; wy < H - 6; wy += 9) for (let wx = x + 6; wx < x + w - d - 5; wx += 8) o += r() < 0.42 ? rect(wx, wy, 4, 5, r() < 0.8 ? c : K, `opacity="${n(r(0.35, 1))}"`) : "";
    else if (kind === 2) o += rect(x + w * 0.22, y + cut + 10, w * 0.32, Math.max(10, Math.min(70, h - 40)), c, `opacity=".85"`) + times(4, (i) => h > 90 ? rect(x + w * 0.29, y + cut + 17 + i * 15, w * 0.18, 8, "#0b0d14") : "");
    else o += line(`M${n(x)} ${n(y + h * 0.4)}L${n(x + w - d)} ${n(y + h * 0.62)}M${n(x + w - d)} ${n(y + h * 0.4)}L${n(x)} ${n(y + h * 0.62)}`, c, 0.9, `opacity=".6"`);
    if (r() < 0.35) o += line(`M${n(x + w * 0.5)} ${n(y)}v${n(-r(14, 34))}`, c, 1.4) + circle(x + w * 0.5, y - 16, 1.8, K);
    o += "</g>"; x += w + (a === 1 ? r(4, 30) : 1);
  }
  return svg(W, H, o + rect(0, 0, W, H, "url(#f)"), `<linearGradient id="f" x1="0" y1="0" x2="0" y2="1"><stop offset=".55" stop-color="#06070b" stop-opacity="0"/><stop offset="1" stop-color="#06070b" stop-opacity=".8"/></linearGradient>`);
}
const bars = (x, y, h, c) => { let o = "", at0 = x; for (let i = 0; i < 26; i++) { const w = [1, 1, 2, 3, 1.5][Math.floor(r(0, 5))]; o += rect(at0, y, w, h, c); at0 += w + [1.4, 2, 2.6][Math.floor(r(0, 3))]; } return o; };
const tag = svg(170, 140, bars(56, 72, 34, K) + text(56, 119, "PRJ-0726 // 7F:3A", 11, R) + line("M56 64H164V60M50 72V128H58", C, 1.4) + path(poly([[56, 34], [70, 58], [84, 34], [76, 34], [70, 45], [64, 34]]), `fill="${R}"`) + text(92, 50, "UNIT_7", 15, K, `font-weight="700" letter-spacing="2"`));
const reticle = (x, y, z, w) => circle(x, y, z * 0.62, "none", `stroke="${C}" stroke-width="${w}" stroke-dasharray="${n(z * 0.5)} ${n(z * 0.15)}"`) + [20, 200].map((a) => path(`M${polar(z, a, x, y).map(n).join(" ")}A${z} ${z} 0 0 1 ${polar(z, a + 118, x, y).map(n).join(" ")}`, `fill="none" stroke="${R}" stroke-width="${n(w * 1.9)}"`)).join("") + line([0, 90, 180, 270].map((a) => `M${polar(z * 0.74, a, x, y).map(n).join(" ")}L${polar(z * 1.14, a, x, y).map(n).join(" ")}`).join(""), K, w) + path(poly(ngon(4, z * 0.16).map(([a, b]) => [x + a, y + b])), `fill="${R}"`) + line(times(24, (i) => `M${polar(z * 0.42, i * 15, x, y).map(n).join(" ")}L${polar(z * (i % 3 ? 0.47 : 0.53), i * 15, x, y).map(n).join(" ")}`), C, w * 0.8);
const lattice = () => { let o = ""; for (const [q, s, k] of [[0, 0, 2], [1, 0, 0], [0, 1, 0], [-1, 1, 1], [1, -1, 1], [-1, 0, 0], [0, -1, 3], [2, -1, 3], [1, 1, 0], [-2, 1, 3], [-1, 2, 0]]) { const x = 102 + 27 * (q + s / 2) * 1.02, y = 82 + 23.6 * s; o += path(poly(ngon(6, 14).map(([a, b]) => [x + a, y + b])), k === 2 ? `fill="${R}"` : `fill="${k === 1 ? C : "none"}" ${k === 1 ? `fill-opacity=".35"` : ""} stroke="${k === 3 ? R : C}" stroke-width="1.5"`); } return svg(170, 140, o + line("M126 82H146L156 72H168", R, 1.4)); };
export default {
  "board-l": svg(700, 300, board(R, C)), "board-r": svg(700, 300, `<g transform="translate(700 300) rotate(180)">${board(C, R)}</g>`), city: city(),
  "print-1": tag, "print-2": svg(170, 140, reticle(104, 76, 48, 1.6) + text(8, 126, "LOCK 0.98", 10, C)), "print-3": lattice(),
  clock: svg(72, 72, reticle(36, 36, 29, 2)),
};
