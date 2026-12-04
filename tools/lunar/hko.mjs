// Compares lunar.js with the Hong Kong Observatory's Gregorian-Lunar conversion tables, 1901-2100.
// Usage: node tools/lunar/hko.mjs <folder with T1901e.txt ... T2100e.txt>
// Download them from https://www.hko.gov.hk/en/gts/time/calendar/text/files/T{YYYY}e.txt
import fs from "node:fs";
import { loadLunar } from "./load.mjs";

const dir = process.argv[2];
const L = loadLunar(undefined, { hko: true });
const ROW = /^(\d{4})\/(\d{1,2})\/(\d{1,2})\s+(?:(\d+)(?:st|nd|rd|th) Lunar(?: [Mm]onth)?|(\d+))\s+\w+day\s*(.*?)\s*$/;
const dates = [];
const terms = [];
let lastMonth = null;
let leap = false;
let prevTerm = null;
for (let y = 1901; y <= 2100; y++) {
  for (const line of fs.readFileSync(`${dir}/T${y}e.txt`, "latin1").split(/\r?\n/)) {
    const m = ROW.exec(line);
    if (!m) continue;
    const [, gy, gm, gd, monthNo, dayNo, term] = m;
    if (monthNo) {
      leap = Number(monthNo) === lastMonth; // a month number seen twice in a row is the leap month
      lastMonth = Number(monthNo);
    }
    const hko = { day: monthNo ? 1 : Number(dayNo), month: lastMonth, leap };
    const ours = L.fromSolar(Number(gd), Number(gm), Number(gy));
    if (hko.month !== null && (ours.day !== hko.day || ours.month !== hko.month || ours.leap !== hko.leap)) {
      dates.push(`${gy}-${gm}-${gd}: HKO ${hko.day}/${hko.month}${hko.leap ? "L" : ""}, Glyx ${ours.day}/${ours.month}${ours.leap ? "L" : ""}`);
    }
    // HKO names the day a term starts on; here a term starts when the term at the day's end changes.
    const t = L.describe(ours).term;
    if (prevTerm !== null && (t !== prevTerm) !== Boolean(term)) terms.push(`${gy}-${gm}-${gd}: HKO "${term}", Glyx ${t !== prevTerm ? t : "-"}`);
    prevTerm = t;
  }
}
console.log(`Lunar dates that differ: ${dates.length}`);
for (const d of dates) console.log("  " + d);
console.log(`Days where a solar term starts on one side only: ${terms.length}`);
for (const d of terms) console.log("  " + d);
