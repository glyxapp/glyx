// Numbers behind docs/grid.md section 2: widget widths per column count, and row heights vs measured content.
// Run: node docs/ui/grid-calc.mjs
const G = 14, P = 14;
const Ws = [1100, 1282, 1440, 1600, 1920, 2560];
const Ns = [8, 12, 16, 24];
const cell = (W, n) => (W - 2 * P - (n - 1) * G) / n;
const span = (W, n, k) => k * cell(W, n) + (k - 1) * G;
console.log("== cell / step (cell+gap) / gap share of width ==");
for (const n of Ns) console.log(n, Ws.map((W) => `${W}:${cell(W, n).toFixed(0)}/${(cell(W, n) + G).toFixed(0)}/${(((n - 1) * G) / (W - 2 * P) * 100).toFixed(0)}%`).join("  "));
// Widths we want to hit at 1282: today's S/M/L, min usable (240), clock 4x3 ~ 600, news 620, half, third, quarter
const targets = { "S 300": 300, "M 400": 400, "L 520": 520, "min 240": 240, "1/3": (1254 - 2 * G) / 3, "1/4": (1254 - 3 * G) / 4, "1/2": (1254 - G) / 2, "2/3": ((1254 - 2 * G) / 3) * 2 + G };
console.log("\n== best span at 1282 for each target: k -> px (error) ==");
for (const n of Ns) {
  const row = Object.entries(targets).map(([name, t]) => {
    let best = 1;
    for (let k = 1; k <= n; k++) if (Math.abs(span(1282, n, k) - t) < Math.abs(span(1282, n, best) - t)) best = k;
    const e = span(1282, n, best) - t;
    return `${name}=${best}(${e >= 0 ? "+" : ""}${e.toFixed(0)})`;
  });
  console.log(String(n).padStart(2), row.join("  "));
}
console.log("\n== usable widget widths at 1282 (>=240px) and how many distinct choices up to half the page ==");
for (const n of Ns) {
  const ks = [];
  for (let k = 1; k <= n; k++) { const w = span(1282, n, k); if (w >= 240 && w <= 640) ks.push(`${k}:${w.toFixed(0)}`); }
  console.log(String(n).padStart(2), ks.length, ks.join(" "));
}
console.log("\n== exact fractions available (whole page split in equal columns) ==");
for (const n of Ns) console.log(n, [2, 3, 4, 5, 6, 8].filter((d) => n % d === 0).map((d) => `1/${d}`).join(" "));
// Rows: natural heights today (logical px) vs row grids
const H = { Clock: 245, Focus: 185, Timer: 214, Claude: 162, ChatGPT: 132, Markets: 293, System: 150, Services: 120 };
console.log("\n== rows: nearest height and leftover/overflow per widget ==");
for (const [R, g] of [[72, 14], [29, 14], [36, 14], [22, 14]]) {
  const step = R + g;
  let sum = 0;
  const row = Object.entries(H).map(([k, h]) => {
    const r = Math.max(1, Math.round((h + g) / step));
    const px = r * step - g;
    sum += Math.abs(px - h);
    return `${k} ${r}r ${px - h >= 0 ? "+" : ""}${px - h}`;
  });
  console.log(`R${R} step ${step}: avg |err| ${(sum / Object.keys(H).length).toFixed(0)}px | ${row.join(", ")}`);
}
