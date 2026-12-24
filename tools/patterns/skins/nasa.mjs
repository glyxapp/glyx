// Mission Control: a star chart, a space station, and blueprints on the cards.
import { at, circle, ellipse, glow, grad, line, n, path, polar, poly, rect, rng, svg, text, times } from "../draw.mjs";

const r = rng(1969), C = "#4fd1ff", A = "#ffb547";
const seg = (a, b) => `M${a.map(n).join(" ")}L${b.map(n).join(" ")}`;
const ticks = (x, y, q, step, len, c, w = 1) => line(Array.from({ length: 360 / step }, (_, i) => seg(polar(q, i * step, x, y), polar(q + (i % 3 ? len : len * 2), i * step, x, y))).join(""), c, w);

function chart() {
  const x = 300, y = 300;
  let o = [70, 130, 190, 250].map((q, i) => circle(x, y, q, "none", `stroke="${C}" stroke-opacity="${i === 3 ? 0.7 : 0.32}" ${i % 2 ? `stroke-dasharray="3 6"` : ""}`)).join("") + ticks(x, y, 250, 5, 5, C);
  o += `<g opacity=".28">${line(times(6, (i) => seg(polar(24, i * 30, x, y), polar(250, i * 30, x, y)) + seg(polar(24, i * 30 + 180, x, y), polar(250, i * 30 + 180, x, y))), C)}</g>`;
  o += times(12, (i) => text(...polar(272, i * 30 - 90, x - 10, y + 4), String(i * 30).padStart(3, "0"), 11, C));
  o += path(`M${x} ${y}L${polar(250, -62, x, y).map(n).join(" ")}A250 250 0 0 1 ${polar(250, -20, x, y).map(n).join(" ")}z`, `fill="url(#sw)"`);
  const figures = [[[-172, -96], [-128, -120], [-82, -112], [-46, -88], [-20, -116], [22, -106], [6, -66], [-46, -88]], [[52, 52], [92, 84], [144, 74], [170, 112], [122, 138], [92, 84]], [[-150, 60], [-106, 96], [-60, 78], [-34, 128], [-92, 160]]];
  for (const f of figures) o += line(poly(f.map(([a, b]) => [x + a, y + b]), false), A, 1, `opacity=".7"`) + f.map(([a, b], i) => circle(x + a, y + b, i % 3 ? 2.4 : 3.6, i % 3 ? "#e8f7ff" : A)).join("");
  o += times(70, () => circle(...polar(r(20, 240), r(0, 360), x, y), r(0.5, 1.5), "#cfe6ff", `opacity="${n(r(0.3, 1))}"`));
  return svg(600, 600, o + text(x + 28, y - 116, "CASSIOPEIA", 10, A) + text(x + 104, y + 60, "LYRA 18H36", 10, A) + text(x - 160, y + 44, "CETUS", 10, A), `<radialGradient id="sw" gradientUnits="userSpaceOnUse" cx="${x}" cy="${y}" r="250"><stop offset="0" stop-color="${C}" stop-opacity=".34"/><stop offset="1" stop-color="${C}" stop-opacity=".03"/></radialGradient>`);
}

/** A solar wing: two blankets of cells on a mast. */
const wing = (x, y, w, h) => times(2, (k) => at(x + k * (w + 5), y, rect(0, 0, w, h, "url(#cell)", `stroke="${C}" stroke-width="1"`) + `<g opacity=".55">${line(times(Math.floor(h / 9), (i) => `M0 ${n(i * 9)}H${w}`) + `M${n(w / 3)} 0V${h}M${n((w * 2) / 3)} 0V${h}`, C, 0.6)}</g>`)) + line(`M${n(x + w + 2.5)} ${n(y - 5)}V${n(y + h + 5)}`, "#dfeaf2", 2);
const module = (x, y, w, h) => rect(x, y, w, h, "url(#hull)", `rx="${n(h * 0.24)}" stroke="#eaf4fb" stroke-width=".8"`) + line(`M${n(x + w * 0.24)} ${n(y + 1)}V${n(y + h - 1)}M${n(x + w * 0.76)} ${n(y + 1)}V${n(y + h - 1)}`, "#40566b", 1) + times(Math.floor(w / 16), (i) => circle(x + 9 + i * 14, y + h * 0.4, 1.9, i % 2 ? "#ffd98a" : "#16293b"));
function station() {
  const truss = line(`M20 128H500M20 138H500${times(48, (i) => `M${20 + i * 10} ${i % 2 ? 128 : 138}L${30 + i * 10} ${i % 2 ? 138 : 128}`)}`, "#9fb6c8", 1);
  const dish = path("M338 62Q352 92 384 90Q378 60 338 62z", `fill="url(#hull)" stroke="#eaf4fb" stroke-width=".8"`) + line("M362 78L350 88M352 98L364 112", "#dfeaf2", 1.6);
  return svg(520, 270, [22, 82, 390, 450].map((x) => wing(x, 14, 22, 106) + wing(x, 146, 22, 106)).join("") + truss + module(176, 118, 74, 30) + module(246, 114, 60, 38) + module(302, 119, 66, 28) + module(262, 60, 26, 56) + module(264, 150, 24, 60) + module(206, 146, 22, 40) + dish
    + line("M214 118C214 92 232 84 226 66C222 56 210 58 208 66", "#ffb547", 3) + circle(276, 58, 3, "#ff5b4f") + circle(276, 58, 9, "url(#rd)"), grad("hull", ["#f0f6fa", "#8399ab", "#3c4f60"]) + grad("cell", ["#17436b", "#0b2340"]) + glow("rd", "#ff5b4f"));
}

/** A rocket as a blueprint: outline, stages, and a dimension line. */
const rocket = (c = C) => line("M70 14C78 22 82 32 82 44V62H86V96H88V122H52V96H54V62H58V44C58 32 62 22 70 14zM70 14V6M58 44H82M58 62H82M54 78H86M54 96H86M52 122L44 134V112L52 104M88 122L96 134V112L88 104M58 122L54 132H66L63 122M77 122L74 132H86L82 122M66 62V96M74 62V96", c, 1.5) + line("M112 14V122M107 14H117M107 122H117", A, 1) + text(118, 72, "110M", 10, A) + rect(62, 48, 16, 10, "none", `stroke="${A}"`);
const orbit = () => circle(100, 84, 22, "none", `stroke="${C}" stroke-width="1.5"`) + line("M79 78Q100 88 121 78M82 96Q100 104 118 96M100 62Q88 84 100 106M100 62Q112 84 100 106", C, 0.9) + ellipse(100, 84, 64, 26, "none", `stroke="${C}" stroke-dasharray="4 4" transform="rotate(-24 100 84)"`) + ellipse(86, 88, 44, 36, "none", `stroke="${A}" stroke-width="1.3" transform="rotate(-24 100 84)"`) + circle(159, 57, 4, A) + ticks(100, 84, 32, 15, 2, C, 0.8);
const scope = () => rect(30, 30, 130, 84, "none", `stroke="${C}" stroke-width="1.4" rx="3"`) + `<g opacity=".4">${line(`${times(6, (i) => `M${48 + i * 18} 30V114`)}${times(3, (i) => `M30 ${51 + i * 21}H160`)}`, C, 0.7)}</g>` + line("M30 80H52L58 72L64 88L70 40L78 104L84 74L90 80H114L120 72L126 88L132 52L140 98L146 80H160", A, 1.7) + text(30, 24, "FLT 11  CH 02", 10, C) + text(30, 128, "HR 068", 10, C) + text(116, 128, "T+04:12", 10, A);

export default {
  chart: chart(), station: station(),
  ruler: svg(200, 12, line(times(20, (i) => `M${i * 10 + 0.5} 0V${i % 10 ? (i % 5 ? 3 : 6) : 10}`), C, 1)),
  "print-1": svg(170, 140, rocket()), "print-2": svg(170, 140, orbit()), "print-3": svg(170, 140, scope()),
  clock: svg(60, 72, at(30, 34, path("M-6 24Q0 42 6 24z", `fill="#ffb547"`) + path("M-3 24Q0 35 3 24z", `fill="#fff3d0"`) + path("M-9 8L-18 22V28L-8 22zM9 8L18 22V28L8 22z", `fill="#e4572e"`) + path("M0 -32C10 -22 12 -6 9 24H-9C-12 -6 -10 -22 0 -32z", `fill="url(#h)"`) + path("M0 -32C5 -27 8 -21 9.5 -14H-9.5C-8 -21 -5 -27 0 -32z", `fill="#e4572e"`) + circle(0, -4, 5, "#16405f", `stroke="#cfd9e2" stroke-width="2"`)), grad("h", ["#ffffff", "#f2f6f9", "#9fb2c2"], true)),
};
