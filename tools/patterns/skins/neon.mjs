// Neon 84: a skyline on the horizon, palms, and tapes on the cards.
import { at, circle, grad, line, n, path, poly, rect, rng, svg, times } from "../draw.mjs";

const r = rng(1984), P = "#ff3fd8", C = "#2de2e6", Y = "#ffe66d";

function city() {
  const W = 1800, H = 170;
  let far = "", near = "";
  for (let x = 0; x < W;) { const w = r(26, 60), k = Math.abs(x + w / 2 - W / 2) / (W / 2), h = r(26, 60) + k * 50; far += rect(x, H - h, w + 1, h, "#4a1668"); x += w; }
  for (let x = 0; x < W;) {
    const w = r(30, 66), k = Math.abs(x + w / 2 - W / 2) / (W / 2), h = r(18, 44) + Math.pow(k, 0.8) * r(40, 96), y = H - h, top = r();
    near += rect(x, y, w, h, "url(#b)") + line(`M${n(x)} ${n(y)}H${n(x + w)}`, k > 0.5 ? P : C, 1.2, `opacity=".85"`);
    if (top < 0.25) near += line(`M${n(x + w / 2)} ${n(y)}V${n(y - r(12, 28))}`, C, 1.2);
    else if (top < 0.45) near += path(poly([[x + 4, y], [x + w / 2, y - 14], [x + w - 4, y]]), `fill="#1c0836" stroke="${P}" stroke-width="1"`);
    else if (top < 0.6) near += rect(x + w * 0.25, y - 9, w * 0.5, 9, "#1c0836", `stroke="${C}" stroke-width=".8"`);
    for (let wy = y + 7; wy < H - 6; wy += 7) for (let wx = x + 5; wx < x + w - 6; wx += 6) if (r() < 0.4) near += rect(wx, wy, 3, 3.4, r() < 0.7 ? "#ffcf6e" : C, `opacity="${n(r(0.35, 1))}"`);
    x += w + (r() < 0.3 ? r(2, 10) : 0);
  }
  return svg(W, H, `<g opacity=".7">${far}</g>${near}`, grad("b", ["#2a0d4d", "#0b0318"]));
}

/** A palm: a ringed trunk, and fronds of leaflets that hang from their rib. */
function palm(flip) {
  const top = [150, 96], fill = "#0a0216", rim = "#ff3fd8";
  let o = path("M62 420C74 300 96 190 144 96L156 98C116 194 100 304 94 420z", `fill="${fill}" stroke="${rim}" stroke-width="1" stroke-opacity=".7"`);
  o += line(times(24, (i) => { const k = i / 24, x = 78 + 70 * Math.pow(k, 1.7), y = 408 - k * 300, w = 15 - k * 8; return `M${n(x - w)} ${n(y)}Q${n(x)} ${n(y + 5)} ${n(x + w * 0.9)} ${n(y - 1)}`; }), rim, 0.9, `opacity=".45"`);
  for (const [dx, dy, lift] of [[-138, 40, -62], [-128, -14, -58], [-84, -62, -40], [-22, -84, -26], [48, -76, -30], [104, -40, -48], [134, 20, -58], [112, 74, -52], [-104, 88, -44], [-40, 104, -10], [58, 112, -14]]) {
    const q = (t) => [top[0] + 2 * (1 - t) * t * dx * 0.55 + t * t * dx, top[1] + 2 * (1 - t) * t * (dy * 0.2 + lift) + t * t * dy];
    let leaves = "";
    for (let t = 0.1; t <= 1; t += 0.045) for (const s of [-1, 1]) {
      const [x, y] = q(t), len = 34 * Math.sin(Math.PI * (0.18 + t * 0.78)) + 6;
      leaves += `M${n(x)} ${n(y)}Q${n(x + dx * 0.05 + s * 5)} ${n(y + len * 0.45)} ${n(x + dx * 0.13 + s * 8)} ${n(y + len)}`;
    }
    const rib = `M${top.join(" ")}${Array.from({ length: 10 }, (_, i) => `L${q((i + 1) / 10).map(n).join(" ")}`).join("")}`;
    o += line(leaves, "#8a1f94", 4.2) + line(leaves, fill, 2.8) + line(rib, rim, 1.4);
  }
  o += [[-7, 8], [5, 11], [0, 2]].map(([a, b]) => circle(top[0] + a, top[1] + b, 6, "#1c0836", `stroke="${rim}" stroke-width=".8"`)).join("");
  return svg(310, 420, flip ? `<g transform="translate(310 0) scale(-1 1)">${o}</g>` : o);
}


const tape = (x, y, z, solid) => at(x, y, rect(0, 0, 110, 70, solid ? "#28124d" : "none", `rx="6" stroke="${P}" stroke-width="2"`) + rect(9, 8, 92, 40, solid ? "#ffe9c9" : "none", `rx="3" stroke="${C}" stroke-width="1.4"`)
  + (solid ? rect(9, 16, 92, 5, "#ff8c42") + rect(9, 21, 92, 5, P) + rect(9, 26, 92, 5, "#9d7bff") : line("M9 16H101M15 12H60", C, 1.2)) + rect(26, 24, 58, 18, solid ? "#1a0b33" : "none", `rx="9" stroke="${P}" stroke-width="1.4"`)
  + [36, 74].map((cx) => circle(cx, 33, 6.4, solid ? "#fbeaff" : "none", `stroke="${C}" stroke-width="1.4"`) + line(times(3, (i) => { const a = (i * Math.PI) / 3; return `M${n(cx - 4 * Math.cos(a))} ${n(33 - 4 * Math.sin(a))}L${n(cx + 4 * Math.cos(a))} ${n(33 + 4 * Math.sin(a))}`; }), solid ? "#28124d" : C, 1.2)).join("") + line("M50 28V38M56 28V38M61 28V38", C, 1) + path("M24 70L30 55H80L86 70", `fill="none" stroke="${P}" stroke-width="1.6"`) + circle(38, 63, 1.6, C) + circle(72, 63, 1.6, C), `scale(${z}) rotate(-7)`);
const sunset = () => `<clipPath id="c"><path d="${times(9, (i) => `M40 ${n(26 + i * 11.4)}H156V${n(26 + i * 11.4 + 9.6 - i * 0.75)}H40z`)}"/></clipPath>`;
const pyramids = () => line("M20 128L78 38L136 128zM78 38L98 128M58 128L78 38M34 106H122M49 83H108M64 60H93", C, 1.4) + line("M96 128L130 74L164 128zM130 74L142 128M108 109H152M119 92H142", P, 1.4) + line("M6 128H166", Y, 1.6);
const stripes = svg(96, 40, [[P, 0], ["#ff8c42", 7], [Y, 14], [C, 21]].map(([c, d]) => line(`M${30 + d} 1.5H${96}`, "none") + path(poly([[56 + d - 7, 0], [60.5 + d - 7, 0], [96, 39 - d], [96, 43.5 - d]]), `fill="${c}"`)).join(""));

export default {
  city: city(), "palm-l": palm(false), "palm-r": palm(true), stripes,
  "print-1": svg(170, 140, tape(26, 58, 1.15, false)),
  "print-2": svg(170, 140, `<g clip-path="url(#c)">${circle(98, 76, 50, "url(#s)")}</g>${line("M20 126H166M34 134H152", P, 1.6)}`, grad("s", [Y, "#ff8c42", P]) + sunset()),
  "print-3": svg(170, 140, pyramids()),
  clock: svg(86, 66, tape(6, 13, 0.68, true)),
};
