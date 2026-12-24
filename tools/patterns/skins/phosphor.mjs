// Phosphor: what a vector display showed — a terrain in lines, a radar — and pixel
// creatures, a globe in wires and a disk on the cards.
import { circle, ellipse, glow, line, n, path, polar, rect, rng, smooth, svg, text, times } from "../draw.mjs";

const r = rng(8086), G = "#39ff6a", Y = "#e8ff59";
/** Hills drawn as one line behind the other, each hiding what is behind it. */
function terrain() {
  const W = 1400, H = 280, rows = 20;
  let o = "";
  const hills = Array.from({ length: 9 }, () => [r(0, W), r(0, 1), r(60, 150), r(0.35, 1)]);
  for (let j = 0; j < rows; j++) {
    const k = j / (rows - 1), base = 118 + Math.pow(k, 1.5) * 158, pts = [];
    for (let x = 0; x <= W; x += 20) {
      let y = 0;
      for (const [hx, hk, hw, hh] of hills) for (const wrap of [-W, 0, W]) y += hh * Math.exp(-(((x - hx - wrap) / hw) ** 2) - ((k - hk * 0.8) / 0.2) ** 2);
      const edge = (x / W) * Math.PI * 2;
      pts.push([x, base - y * (78 + k * 26) - 3 * Math.sin(edge * 9 + j * 1.7) - 2.5 * Math.sin(edge * 17 + j * 2.9)]);
    }
    const d = smooth(pts);
    o += path(`${d}V${H}H0z`, `fill="#010a04"`) + line(d, G, 0.8 + k * 0.9, `opacity="${n(0.25 + k * 0.6)}"`);
  }
  return svg(W, H, o);
}
const radar = svg(300, 300, circle(150, 150, 140, "url(#s)") + path(`M150 150L${polar(136, -70, 150, 150).map(n).join(" ")}A136 136 0 0 1 ${polar(136, -24, 150, 150).map(n).join(" ")}z`, `fill="${G}" opacity=".22"`) + [34, 68, 102, 136].map((q) => circle(150, 150, q, "none", `stroke="${G}" stroke-width="${q === 136 ? 2 : 1}" opacity="${q === 136 ? 0.9 : 0.5}"`)).join("") + line("M14 150H286M150 14V286", G, 1, `opacity=".5"`) + line(times(72, (i) => `M${polar(136, i * 5, 150, 150).map(n).join(" ")}L${polar(i % 6 ? 131 : 125, i * 5, 150, 150).map(n).join(" ")}`), G, 1) + line(`M150 150L${polar(136, -24, 150, 150).map(n).join(" ")}`, G, 2.4) + [[196, 98], [112, 84], [208, 190], [92, 196]].map(([x, y], i) => circle(x, y, 8, "url(#p)") + circle(x, y, 2.6, i ? G : Y) + text(x + 8, y - 5, ["TGT-01", "C4", "D9", "B2"][i], 10, i ? G : Y)).join(""), glow("s", "#0f5a28", 0.5) + glow("p", G, 0.7));
/** A sprite: each row of `rows` is a line of dots, "#" lit and "o" in the second colour. */
const sprite = (rows, x, y, z) => rows.map((row, j) => [...row].map((c, i) => (c === "." ? "" : rect(x + i * z, y + j * z, z * 0.88, z * 0.88, c === "o" ? Y : G))).join("")).join("");
const CRAB = ["..#.....#..", "...#...#...", "..#######..", ".##o###o##.", "###########", "#.#######.#", "#.#.....#.#", "...##.##..."], SQUID = ["...##...", "..####..", ".######.", "##o##o##", "########", "..#..#..", ".#.##.#.", "#.#..#.#"], SHIP = ["......#......", ".....###.....", ".....###.....", ".###########.", "#############", "#############"];
const invaders = svg(170, 140, sprite(CRAB, 78, 18, 7.4) + sprite(SQUID, 26, 30, 4.6) + sprite(SHIP, 94, 112, 4) + rect(118, 86, 3, 14, Y));
/** A globe in wires, tilted, with something in orbit. No digits: they would read as the card's own. */
const globe = svg(170, 140, `<g transform="rotate(-18 106 78)">${circle(106, 78, 46, "none", `stroke="${G}" stroke-width="1.8"`)}${[12, 28, 40].map((q) => ellipse(106, 78, q, 46, "none", `stroke="${G}" stroke-width="1"`)).join("")}${[-32, -17, 0, 17, 32].map((dy) => ellipse(106, 78 + dy, Math.sqrt(46 * 46 - dy * dy), Math.sqrt(46 * 46 - dy * dy) * 0.16, "none", `stroke="${G}" stroke-width="1"`)).join("")}${ellipse(106, 78, 70, 17, "none", `stroke="${Y}" stroke-width="1.6" stroke-dasharray="6 4"`)}</g>` + rect(38, 95, 7, 7, Y));
const disk = svg(170, 140, line("M58 22H142L156 36V126H58zM78 22V56H134V22M118 28V50H126V28zM72 126V78H142V126M82 92H132M82 102H132M82 112H112", G, 2.2) + text(82, 88, "A:/GLYX", 9, Y));
const rule = svg(16, 6, rect(0, 0, 10, 1.4, G) + rect(0, 4, 10, 1.4, G) + rect(12, 0, 2, 5.4, G));
export default { terrain: terrain(), radar, rule, "print-1": invaders, "print-2": globe, "print-3": disk, clock: svg(77, 56, sprite(CRAB, 0, 0, 7)) };
