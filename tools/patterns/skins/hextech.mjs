// Hextech: the towers of the city of progress in brass and glass, an astrolabe behind them, and
// crystals, gears and scrolls on the cards.
import { at, circle, gearPath, glow, grad, line, n, path, polar, poly, rect, rng, svg, times } from "../draw.mjs";

const r = rng(1889), B = "#d8b25a", L = "#3fd0ff", V = "#d466e8";
const crystal = (x, y, z, turn = 0, id = "cr") => at(x, y, path(poly([[0, -z], [z * 0.42, -z * 0.45], [z * 0.34, z * 0.62], [0, z], [-z * 0.34, z * 0.62], [-z * 0.42, -z * 0.45]]), `fill="url(#${id})" stroke="#c4f1ff" stroke-width="1"`) + path(poly([[0, -z], [-z * 0.42, -z * 0.45], [-z * 0.1, -z * 0.3]]), `fill="#fff" opacity=".6"`) + line(`M${n(-z * 0.1)} ${n(-z * 0.3)}L${n(-z * 0.06)} ${n(z * 0.7)}L0 ${n(z)}M${n(-z * 0.1)} ${n(-z * 0.3)}L${n(z * 0.42)} ${n(-z * 0.45)}M${n(-z * 0.1)} ${n(-z * 0.3)}L0 ${n(-z)}`, "#eafcff", 0.9, `opacity=".8"`), `rotate(${turn})`);
const cdefs = grad("cr", ["#c4f1ff", "#3fd0ff", "#0d5a86"]) + grad("cv", ["#f6d0ff", "#d466e8", "#5a1f78"]) + glow("cg", L, 0.55);

const arch = (x, y, w, h, lit) => path(`M${n(x)} ${n(y)}V${n(y - h + w / 2)}A${n(w / 2)} ${n(w / 2)} 0 0 1 ${n(x + w)} ${n(y - h + w / 2)}V${n(y)}z`, `fill="${lit ? "url(#wn)" : "#0a1822"}" stroke="${B}" stroke-width=".7" stroke-opacity=".7"`);
/** A tower in steps, each narrower, under a dome, a spire or a clock. */
function tower(x, y, w, h, top) {
  let o = "", cy = y, cw = w;
  const steps = h > 130 ? 3 : 2;
  for (let i = 0; i < steps; i++) {
    const sh = (h / steps) * (i ? 0.82 : 1.3), nw = cw * 0.76, count = Math.max(1, Math.floor(cw / 15));
    o += rect(x - cw / 2, cy - sh, cw, sh, "url(#tw)", `stroke="${B}" stroke-width=".9" stroke-opacity=".6"`) + rect(x - cw / 2 - 3, cy - sh - 4, cw + 6, 5, "#8a6f37") + line(`M${n(x - cw / 2 - 3)} ${n(cy - sh - 4)}h${n(cw + 6)}`, "#f0d28a", 0.9);
    for (let row = 0; row * 27 + 27 < sh; row++) for (let k = 0; k < count; k++) o += arch(x - cw / 2 + ((k + 0.5) * cw) / count - 4, cy - 6 - row * 27, 8, 17, r() < 0.55);
    cy -= sh + 4; cw = nw;
  }
  if (top === "dome") o += path(`M${n(x - cw * 0.56)} ${n(cy)}C${n(x - cw * 0.62)} ${n(cy - cw * 0.85)} ${n(x + cw * 0.62)} ${n(cy - cw * 0.85)} ${n(x + cw * 0.56)} ${n(cy)}z`, `fill="url(#dm)" stroke="${B}"`) + line([-0.28, 0, 0.28].map((k) => `M${n(x + cw * k * 1.5)} ${n(cy)}Q${n(x + cw * k * 1.4)} ${n(cy - cw * 0.5)} ${n(x)} ${n(cy - cw * 0.64)}`).join(""), "#f0d28a", 0.8, `opacity=".6"`) + line(`M${n(x)} ${n(cy - cw * 0.64)}v-16`, B, 1.8) + circle(x, cy - cw * 0.64 - 18, 14, "url(#cg)") + crystal(x, cy - cw * 0.64 - 18, 8);
  else if (top === "spire") o += path(`M${n(x - cw * 0.52)} ${n(cy)}Q${n(x - cw * 0.12)} ${n(cy - 22)} ${n(x)} ${n(cy - 70)}Q${n(x + cw * 0.12)} ${n(cy - 22)} ${n(x + cw * 0.52)} ${n(cy)}z`, `fill="url(#dm)" stroke="${B}"`) + circle(x, cy - 72, 2.6, "#f0d28a");
  else o += rect(x - cw * 0.6, cy - cw * 1.2, cw * 1.2, cw * 1.2, "url(#tw)", `stroke="${B}"`) + circle(x, cy - cw * 0.6, cw * 0.46, "url(#wn)", `stroke="${B}" stroke-width="2"`) + line(`M${n(x)} ${n(cy - cw * 0.6)}v${n(-cw * 0.34)}M${n(x)} ${n(cy - cw * 0.6)}l${n(cw * 0.2)} ${n(cw * 0.1)}`, "#0a1822", 2) + path(poly([[x - cw * 0.7, cy - cw * 1.2], [x, cy - cw * 1.95], [x + cw * 0.7, cy - cw * 1.2]]), `fill="url(#dm)" stroke="${B}"`);
  return o;
}
const airship = (x, y, z) => at(x, y, path("M-70 0C-64 -26 -18 -30 14 -28C50 -26 74 -12 78 0C74 12 50 26 14 28C-18 30 -64 26 -70 0z", `fill="url(#as)" stroke="${B}" stroke-width="1.4"`) + line("M-66 -5C-30 -13 40 -12 77 -2M-66 5C-30 13 40 12 77 2M-34 -25C-42 -9 -42 9 -34 25M4 -28.500C-2 -10 -2 10 4 28.500M42 -24C40 -8 40 8 42 24", B, 0.9, `opacity=".75"`) + path("M-60 -10L-86 -26V-4zM-60 10L-86 26V4z", `fill="#8a6f37" stroke="${B}"`) + path("M-22 33H30L22 46H-14z", `fill="#3a2a16" stroke="${B}"`) + line("M-18 28L-14 34M26 27L24 33", B, 1.2) + times(4, (i) => circle(-9 + i * 9, 39, 2.2, "#9feaff")) + circle(-24, 40, 9, "url(#cg)"), `scale(${z})`);
const W = 1600, H = 300;
const bridge = (x, y, w) => rect(x, y - 44, w, 7, "#8a6f37") + line(`M${x} ${y - 44}h${w}`, "#f0d28a", 1) + times(Math.floor(w / 40), (i) => path(`M${x + i * 40} ${y - 37}v37h6v-18a14 14 0 0 1 28 0v18h6v-37z`, `fill="url(#tw)" stroke="${B}" stroke-width=".8" stroke-opacity=".6"`)) + times(Math.floor(w / 80), (i) => line(`M${x + 40 + i * 80} ${y - 44}v-14`, B, 1.5) + circle(x + 40 + i * 80, y - 61, 9, "url(#cg)") + circle(x + 40 + i * 80, y - 61, 2.6, "#c4f1ff"));
const skyline = svg(W, H, `<g opacity=".42">${[[60, 60, 150, "spire"], [250, 50, 130, "dome"], [470, 64, 166, "clock"], [700, 52, 142, "spire"], [930, 60, 156, "dome"], [1180, 54, 138, "spire"], [1390, 62, 160, "dome"], [1530, 46, 120, "spire"]].map(([x, w, h, t]) => tower(x, 292, w, h, t)).join("")}</g>`
  + bridge(300, 296, 240) + bridge(980, 296, 280) + [[130, 78, 142, "dome"], [226, 56, 96, "spire"], [600, 84, 176, "clock"], [690, 58, 110, "dome"], [840, 74, 150, "spire"], [924, 52, 84, "dome"], [1312, 82, 160, "dome"], [1410, 58, 116, "spire"], [1500, 70, 92, "clock"]].map(([x, w, h, t]) => tower(x, 298, w, h, t)).join("") + airship(410, 84, 0.9) + rect(0, 294, W, 6, "#8a6f37"),
cdefs + grad("tw", ["#1a3648", "#0a1822"]) + grad("dm", ["#c79c48", "#5b4218"]) + grad("wn", ["#c4f1ff", "#2596c4"]) + grad("as", ["#2a4c60", "#0c1c28"]));

function astrolabe() {
  const x = 350, y = 350, c = (q, w, a, dash = "") => circle(x, y, q, "none", `stroke="${B}" stroke-width="${w}" opacity="${a}" ${dash && `stroke-dasharray="${dash}"`}`);
  let o = c(340, 2, 0.9) + c(330, 0.8, 0.7) + c(296, 1.4, 0.8) + c(214, 1.6, 0.8) + c(206, 0.7, 0.6) + c(120, 1.4, 0.8) + c(250, 1, 0.5, "2 7");
  o += line(times(120, (i) => `M${polar(330, i * 3, x, y).map(n).join(" ")}L${polar(i % 5 ? 322 : 312, i * 3, x, y).map(n).join(" ")}`), B, 1);
  for (let i = 0; i < 12; i++) o += at(...polar(313 - 34, i * 30, x, y), line(["M-7 8V-8L7 8V-8", "M0 9V-9M-7 -2L0 -9L7 -2", "M-6 -8H6L-6 8H6", "M0 -9L7 0L0 9L-7 0z", "M-6 9V-5A6 6 0 0 1 6 -5V9M-6 2H6", "M-7 -8L7 8M7 -8L-7 8M0 -9V9"][i % 6], L, 1.7), `rotate(${i * 30 + 90})`);
  o += `<g transform="translate(${x} ${y})" fill="none" stroke="${B}" stroke-width="1.3"><path d="${gearPath(36, 186, 13)}"/><path d="${gearPath(16, 82, 12)}"/><circle r="66"/>${times(6, (i) => `<path transform="rotate(${i * 60})" d="M0 -120C26 -140 26 -168 0 -186C-26 -168 -26 -140 0 -120zM0 -132V-174"/>`)}</g>`;
  o += times(3, (i) => `<ellipse cx="${x}" cy="${y}" rx="296" ry="112" fill="none" stroke="${L}" stroke-width="1.2" opacity=".7" transform="rotate(${i * 60 + 15} ${x} ${y})"/>`) + circle(x, y, 60, "url(#cg)") + crystal(x, y, 46) + [15, 75, 135].map((a) => circle(...polar(296, a, x, y), 6, L)).join("");
  return svg(700, 700, o, cdefs);
}
const chain = svg(120, 14, line("M0 7H42M78 7H120M42 7Q48 -1 54 7T60 1M78 7Q72 -1 66 7T60 1M42 7Q48 15 54 7M78 7Q72 15 66 7", B, 1.1) + path("M60 1L66 7L60 13L54 7z", `fill="${L}" stroke="${B}"`) + circle(0, 7, 2.2, B) + circle(120, 7, 2.2, B) + circle(20, 7, 1.4, B) + circle(100, 7, 1.4, B));
const cluster = svg(170, 140, circle(108, 86, 56, "url(#cg)") + crystal(78, 104, 32, -30, "cv") + crystal(140, 104, 30, 30) + crystal(108, 80, 54) + crystal(92, 116, 20, -14) + crystal(124, 118, 20, 14, "cv") + line("M52 136Q80 124 108 132T166 134", B, 2), cdefs);
const works = svg(170, 140, `<g fill="none" stroke="${B}" stroke-width="1.7">${at(108, 80, `<path d="${gearPath(18, 44, 8)}"/><circle r="35"/><circle r="13"/>${times(5, (i) => `<path transform="rotate(${i * 72})" d="M-4 -13Q-10 -26 -5 -34M4 -13Q10 -26 5 -34"/>`)}`)}${at(38, 112, `<path d="${gearPath(10, 17, 6)}" transform="rotate(9)"/><circle r="6"/>`)}</g>` + crystal(108, 80, 11), cdefs);
const half = "M85 70C104 38 146 34 150 66C152 88 124 92 122 74C121 64 134 60 137 69M85 70C96 96 130 112 158 96C168 90 164 76 154 80M108 48C112 30 132 20 148 28M112 92C116 112 138 126 154 118";
const scroll = svg(170, 140, line(half, B, 2) + `<g transform="translate(170 0) scale(-1 1)">${line(half, B, 2)}</g>` + crystal(85, 70, 20) + circle(85, 108, 3, B) + circle(85, 118, 2, B) + circle(85, 32, 3, B) + circle(85, 22, 2, B), cdefs);
export default { skyline, astrolabe: astrolabe(), chain, "print-1": cluster, "print-2": works, "print-3": scroll };
