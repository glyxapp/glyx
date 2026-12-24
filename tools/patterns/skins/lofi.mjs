// Lo-fi Café: the lit windows across the street, a windowsill with a sleeping cat, a mug and
// a plant, a string of bulbs under the title bar; a coffee ring and a tape on the cards.
import { at, circle, ellipse, glow, grad, line, n, path, polar, rect, rng, smooth, svg, times } from "../draw.mjs";

const r = rng(3307), A = "#e8a15c", K = "#f3e6d3";

function street() {
  const W = 1400, H = 330;
  let o = "";
  for (const [fill, lo, hi, a] of [["#2b1d2b", 150, 300, 0.4], ["#1c1318", 90, 220, 1]]) for (let x = 0; x < W;) {
    const w = Math.min(r(80, 150), W - x < 170 ? W - x : 999), h = r(lo, hi), y = H - h;
    o += rect(x, y, w + 0.5, h, fill) + rect(x - 3, y - 4, w + 6, 5, fill) + (r() < 0.5 ? rect(x + w * 0.6, y - 20, 12, 18, fill) : line(`M${n(x + w * 0.3)} ${n(y - 4)}v-22m-9 6h18m-14 6h10`, fill, 2));
    for (let wy = y + 16; wy < H - 20; wy += 28) for (let wx = x + 12; wx < x + w - 18; wx += 24) {
      const lit = r() < 0.36;
      o += rect(wx, wy, 13, 17, lit ? ["#ffc877", "#ffb05c", "#ffe0a8", "#f2a0a0"][Math.floor(r(0, 4))] : "#0f0a0d", `opacity="${n(lit ? a * r(0.55, 1) : 0.6)}"`) + (lit ? line(`M${n(wx + 6.5)} ${n(wy)}v17M${n(wx)} ${n(wy + 7)}h13`, fill, 1.2) : "");
    }
    x += w;
  }
  return svg(W, H, o);
}

const plant = (x, y, z) => { // a monstera in a clay pot
  let o = "";
  for (const [dx, dy, s, t] of [[-46, -84, 26, -46], [-20, -112, 30, -16], [18, -118, 32, 14], [48, -88, 27, 44], [-58, -48, 20, -78], [60, -50, 21, 80], [2, -78, 24, 2]]) {
    o += line(`M0 -34Q${n(dx * 0.25)} ${n(dy * 0.6 - 10)} ${dx} ${dy}`, "#4c6b45", 2.4);
    const cut = [-1, 1].map((m) => [0.28, 0.52, 0.74].map((k) => `M${n(m * s * 0.95)} ${n(-s * 1.9 * k - 2)}L${n(m * s * 0.24)} ${n(-s * 1.9 * k + 5)}`).join("")).join("");
    o += at(dx, dy + s * 0.5, path(`M0 0C${n(-s * 1.15)} ${n(-s * 0.1)} ${n(-s)} ${n(-s * 1.5)} 0 ${n(-s * 1.95)}C${n(s)} ${n(-s * 1.5)} ${n(s * 1.15)} ${n(-s * 0.1)} 0 0z`, `fill="url(#lf)"`) + line(cut, "#1b1411", 2.6) + line(`M0 0V${n(-s * 1.7)}`, "#c6dca6", 1.2, `opacity=".5"`), `rotate(${t})`);
  }
  return at(x, y, o + path("M-30 -40H30L23 0H-23z", `fill="url(#pt)"`) + rect(-34, -46, 68, 11, "#c9744a", `rx="2"`) + rect(-34, -37, 68, 2.4, "#7d4227"), `scale(${z})`);
};
const cat = (x, y) => at(x, y, ellipse(0, 1, 88, 7, "#000", `opacity=".35"`)
  + path("M-74 0C-84 -40 -46 -66 4 -62C52 -60 80 -34 76 0z", `fill="url(#ct)"`)
  + path("M-70 2C-104 0 -98 -28 -78 -24C-70 -22 -74 -12 -80 -12C-72 -4 -40 -6 -8 -4V2z", `fill="#c67f45"`) + line("M-86 -20Q-90 -10 -80 -4M-62 -7L-58 0M-46 -6L-43 1", "#8f5229", 2.6)
  + path("M28 -8C16 -30 22 -52 40 -56L42 -72L56 -60Q66 -62 74 -58L88 -68L88 -50C100 -34 96 -10 78 -4C62 2 40 2 28 -8z", `fill="#dd9656"`) + path("M44 -67L46 -58L53 -60zM86 -63L84 -53L77 -57z", `fill="#f3bda0"`)
  + line("M42 -30Q48 -25 54 -30M70 -31Q76 -26 82 -31", "#3a2015", 2) + path("M59 -23H65L62 -19z", `fill="#b3563f"`) + line("M62 -19Q58 -14 54 -17M62 -19Q66 -14 70 -17", "#3a2015", 1.4) + line("M34 -22L18 -25M34 -18L19 -15M90 -24L104 -28M90 -20L104 -18", "#f6e0c4", 1)
  + line("M58 -58V-48M66 -58V-48M-40 -52Q-32 -40 -36 -28M-16 -60Q-8 -46 -12 -32M8 -61Q14 -50 12 -38", "#a8622f", 3.4) + path("M38 0C38 -9 58 -9 60 0z", `fill="#eab07a"`));
const mug = (x, y) => at(x, y, line(smooth([[-6, -58], [-12, -72], [-3, -86], [-10, -102]]), K, 3, `opacity=".28"`) + line(smooth([[9, -58], [15, -74], [6, -88], [12, -104]]), K, 3, `opacity=".2"`)
  + line("M24 -38C44 -42 44 -12 22 -14", "#d9c3a4", 6) + path("M-26 -48H26L23 -6Q22 0 16 0H-16Q-22 0 -23 -6z", `fill="url(#mg)"`) + ellipse(0, -48, 26, 5.4, "#f7ead6") + ellipse(0, -47.4, 22, 4, "#4a2a18") + path("M0 -14C-13 -22 -11 -34 -4 -34Q0 -34 0 -29Q0 -34 4 -34C11 -34 13 -22 0 -14z", `fill="#c9744a"`));
const sill = svg(1100, 240, rect(0, 212, 1100, 28, "url(#wd)") + rect(0, 210, 1100, 4, "#7d5536") + line("M40 222Q190 218 330 223T700 221T1070 224M10 232Q240 229 480 233T1090 231", "#2c1a10", 1, `opacity=".6"`)
  + mug(860, 212) + cat(700, 212) + plant(1010, 212, 0.8),
grad("wd", ["#5d3c25", "#2a190f"]) + grad("lf", ["#8fae6b", "#3f5f3e"]) + grad("pt", ["#c9744a", "#7d4227"]) + grad("ct", ["#e6a263", "#b86f38"]) + grad("mg", ["#f3e2c8", "#c4a988"]) + `<linearGradient id="lt" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffd890" stop-opacity=".5"/><stop offset="1" stop-color="#ffd890" stop-opacity="0"/></linearGradient>`);

const wire = (x) => { const k = ((x % 140) / 140 - 0.5) * 2; return 4 + 11 * (1 - k * k); };
const bulbs = svg(420, 44, line(times(85, (i) => `${i ? "L" : "M"}${i * 5} ${n(wire(Math.min(i * 5, 419.9)))}`), "#0e0806", 1.6) + [14, 42, 70, 98, 126].flatMap((x) => [x, x + 140, x + 280]).map((x, i) => at(x, wire(x), circle(0, 13, 15, `url(#b${i % 3})`) + rect(-2.4, 0, 4.8, 6, "#1a100b") + path("M-3 6C-7 11 -5 19 0 20C5 19 7 11 3 6z", `fill="${["#ffd58a", "#ffb76b", "#ffe9bd"][i % 3]}"`))).join(""),
["#ffc766", "#ff9d4d", "#ffe2a0"].map((c, i) => glow(`b${i}`, c, 0.55)).join(""));

/** What a cup leaves on the page: a ring, thicker on one side, and a few drops. */
function ring() {
  const edge = (q, wob) => Array.from({ length: 28 }, (_, i) => polar(q + r(-wob, wob), (i * 360) / 28, 104, 78));
  const drops = [[38, 116, 5], [28, 104, 2.4], [48, 126, 2], [162, 26, 2.8]].map(([x, y, z]) => circle(x, y, z, A, `opacity=".7"`)).join("");
  return svg(170, 140, `<path d="${smooth(edge(54, 0.9), true)}${smooth(edge(47, 1.3), true)}" fill="${A}" fill-rule="evenodd" opacity=".8"/>` + line(smooth(edge(43, 1.4), true), A, 0.9, `opacity=".6"`) + line(smooth(edge(54, 0.7).slice(3, 14)), A, 3.4) + drops);
}
const phones = svg(170, 140, line("M44 88C34 14 154 14 144 88", K, 5) + line("M52 86C46 28 142 28 136 86", K, 1.4) + [[34, 1], [130, -1]].map(([x]) => rect(x, 78, 24, 42, A, `rx="11"`)).join("") + rect(54, 82, 8, 34, "none", `rx="4" stroke="${K}" stroke-width="1.6"`) + rect(126, 82, 8, 34, "none", `rx="4" stroke="${K}" stroke-width="1.6"`) + line("M82 96V74L108 68V90", "#9cb380", 3) + ellipse(77, 97, 6, 4.4, "#9cb380") + ellipse(103, 91, 6, 4.4, "#9cb380"));
const sprig = svg(170, 140, line(smooth([[30, 134], [66, 108], [104, 76], [148, 26]]), "#9cb380", 2) + times(9, (i) => { const k = 0.1 + i * 0.1, x = 30 + 118 * k, y = 134 - 108 * k - 14 * Math.sin(k * 3), d = i % 2 ? -92 : 8; return at(x, y, path("M0 0C8 -11 26 -11 36 0C26 9 8 9 0 0z", `fill="#9cb380" fill-opacity=".45" stroke="#9cb380" stroke-width="1.3"`) + line("M0 0H28", "#9cb380", 0.9), `rotate(${d - 6 * i % 20})`); }));

export default { street: street(), sill, bulbs, "print-1": ring(), "print-2": phones, "print-3": sprig };
