// Finds every new moon and solar term from 1800 to 2199 within a minute of a local midnight, asks
// JPL Horizons (DE440) for its instant, and reports any that DE440 puts on the other day.
// Usage: node tools/lunar/de440.mjs [window in seconds, default 60]
import { loadLunar } from "./load.mjs";

const L = loadLunar();
const WINDOW = Number(process.argv[2] || 60) / 86400;
const fromMidnight = (jd) => { const x = jd + 0.5 + L.zone(jd); return x - Math.round(x); };
const events = [];
for (let k = L.lunationOf(L.dayNumber(1800, 1, 1)); k <= L.lunationOf(L.dayNumber(2200, 1, 1)); k++) {
  const jd = L.newMoon(k);
  if (Math.abs(fromMidnight(jd)) < WINDOW) events.push({ kind: "new moon", jd });
}
for (let jd = L.dayNumber(1800, 1, 1) - 0.5; jd < L.dayNumber(2200, 1, 1); jd++) {
  const a = L.termAt(jd);
  if (a === L.termAt(jd + 1)) continue;
  let lo = jd, hi = jd + 1;
  for (let i = 0; i < 50; i++) { const mid = (lo + hi) / 2; if (L.termAt(mid) === a) lo = mid; else hi = mid; }
  if (Math.abs(fromMidnight(hi)) < WINDOW) events.push({ kind: "term", term: L.termAt(hi), jd: hi });
}

async function longitudes(body, ttStart) {
  const q = new URLSearchParams({
    format: "text", COMMAND: `'${body}'`, OBJ_DATA: "'NO'", MAKE_EPHEM: "'YES'", EPHEM_TYPE: "'OBSERVER'", CENTER: "'500@399'",
    START_TIME: `'JD${ttStart.toFixed(6)}'`, STOP_TIME: `'JD${(ttStart + 10 / 1440).toFixed(6)}'`, STEP_SIZE: "'1m'",
    QUANTITIES: "'31'", TIME_TYPE: "'TT'", EXTRA_PREC: "'YES'", CAL_FORMAT: "'JD'",
  });
  const text = await (await fetch(`https://ssd.jpl.nasa.gov/api/horizons.api?${q}`)).text();
  return text.slice(text.indexOf("$$SOE") + 5, text.indexOf("$$EOE")).trim().split("\n")
    .map((r) => r.trim().split(/\s+/).map(Number)).map((p) => [p[0], p[p.length - 2]]);
}
const wrap = (d) => ((d + 540) % 360) - 180;

let flipped = 0;
for (const e of events) {
  // DE440 is in TT; its instant is turned to UT with the same ΔT lunar.js uses, so only the ephemeris differs.
  const tt = e.jd + L.ttMinusUt(e.jd);
  const sun = await longitudes("10", tt - 5 / 1440);
  const moon = e.kind === "new moon" ? await longitudes("301", tt - 5 / 1440) : null;
  const f = sun.map(([jd, s], i) => [jd, moon ? wrap(moon[i][1] - s) : wrap(s - e.term * 15)]);
  const i = f.findIndex((p, j) => j > 0 && f[j - 1][1] < 0 && p[1] >= 0);
  const de440 = f[i - 1][0] + ((f[i][0] - f[i - 1][0]) * -f[i - 1][1]) / (f[i][1] - f[i - 1][1]) - (tt - e.jd);
  const same = Math.sign(fromMidnight(e.jd)) === Math.sign(fromMidnight(de440));
  if (!same) flipped++;
  console.log(`${e.kind}${e.term != null ? ` ${e.term}` : ""}: ${(fromMidnight(e.jd) * 86400).toFixed(1)} s from midnight, ` +
    `DE440 ${((de440 - e.jd) * 86400).toFixed(1)} s later${same ? "" : "  <- other day"}`);
}
console.log(`${events.length} events within ${WINDOW * 86400} s of midnight; ${flipped} on another day in DE440`);
