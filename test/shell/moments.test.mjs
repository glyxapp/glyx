// node --test test/shell/moments.test.mjs
// Moments (docs/moments.md): which one runs, and the theme it makes.
import test from "node:test";
import assert from "node:assert/strict";
import { activeMoment, layered, minuteOf, daysOf, sortMoments, momentStep, holdPreset } from "../../src/moments.js";

// 2026-11-09 is a Monday.
const at = (day, hm) => new Date(2026, 10, day, ...hm.split(":").map(Number));
const DAY = [
  { name: "Morning", at: "06:00", days: "weekdays", page: "Morning" },
  { name: "Work", at: "09:00", days: "weekdays", page: "Code" },
  { name: "Weekend", at: "08:30", days: "weekend" },
  { name: "Night", at: "21:00", page: "Night", theme: { skin: "lofi" } },
];
const name = (m) => m?.moment.name ?? null;

test("times and days are read as written, and nothing else", () => {
  assert.equal(minuteOf("06:30"), 390);
  assert.equal(minuteOf("23:59"), 1439);
  for (const bad of ["6:30", "24:00", "12:60", "", null, "noon"]) assert.equal(minuteOf(bad), null);
  assert.deepEqual([...daysOf({})], [0, 1, 2, 3, 4, 5, 6]);
  assert.deepEqual([...daysOf({ days: "weekend" })], [5, 6]);
  assert.deepEqual([...daysOf({ days: ["mon", "fri", "funday"] })], [0, 4]);
  assert.equal(daysOf({ days: "sometimes" }).size, 0);
});

test("the latest moment that has started runs, and Night runs on past midnight", () => {
  assert.equal(activeMoment([], at(9, "10:00")), null);
  assert.equal(activeMoment(undefined), null);
  assert.equal(name(activeMoment(DAY, at(9, "06:00"))), "Morning");
  assert.equal(name(activeMoment(DAY, at(9, "08:59"))), "Morning");
  assert.equal(name(activeMoment(DAY, at(9, "09:00"))), "Work");
  assert.equal(name(activeMoment(DAY, at(9, "23:30"))), "Night");
  // Tuesday 02:00: Monday's Night.
  const late = activeMoment(DAY, at(10, "02:00"));
  assert.equal(name(late), "Night");
  assert.equal(late.start.getDate(), 9);
  assert.equal(late.key, "2026-11-09@21:00#3");
  // Saturday: no Morning or Work; Friday's Night until Weekend at 08:30.
  assert.equal(name(activeMoment(DAY, at(14, "08:00"))), "Night");
  assert.equal(name(activeMoment(DAY, at(14, "08:30"))), "Weekend");
});

test("a run keeps its key while it lasts, and the next day's run has another", () => {
  const a = activeMoment(DAY, at(9, "21:05")).key;
  assert.equal(activeMoment(DAY, at(10, "05:59")).key, a);
  assert.notEqual(activeMoment(DAY, at(10, "21:05")).key, a);
});

test("a moment on one day a week runs until it comes round again", () => {
  const weekly = [{ name: "Review", at: "17:00", days: ["fri"] }];
  // Monday 09:00: last Friday's, and so on the Friday itself before 17:00 (a week back).
  assert.equal(activeMoment(weekly, at(9, "09:00")).start.getDate(), 6);
  assert.equal(activeMoment(weekly, at(13, "16:59")).start.getDate(), 6);
  assert.equal(activeMoment(weekly, at(13, "17:00")).start.getDate(), 13);
  // Moments that cannot run are left out.
  assert.equal(activeMoment([{ name: "X", at: "7am" }, { name: "Y", at: "07:00", days: [] }], at(9, "12:00")), null);
});

test("the theme: app, under the moment, under the page's skin; an accent goes with its skin", () => {
  const app = { skin: "paper", preset: "light", accent: "#2563eb" };
  // No moment: the app's, its accent too.
  assert.deepEqual(layered(app, null, null, "glyx"), { skin: "paper", preset: "light", accent: "#2563eb" });
  // A moment with a skin: its skin and accent (none: the skin's own), the app's preset.
  assert.deepEqual(layered(app, { skin: "lofi" }, null, "glyx"), { skin: "lofi", preset: "light", accent: null });
  assert.deepEqual(layered(app, { skin: "nature", accent: "#4a7c48", preset: "dark" }, null, "glyx"), { skin: "nature", preset: "dark", accent: "#4a7c48" });
  // A moment without a skin keeps the app's, and may change its accent or preset.
  assert.deepEqual(layered(app, { preset: "dark" }, null, "glyx"), { skin: "paper", preset: "dark", accent: "#2563eb" });
  assert.deepEqual(layered(app, { accent: "#ff0000" }, null, "glyx"), { skin: "paper", preset: "light", accent: "#ff0000" });
  // A page's own skin wins, with that skin's accent; the moment's preset still picks its scheme.
  assert.deepEqual(layered(app, { skin: "lofi", preset: "dark" }, "mochi", "glyx"), { skin: "mochi", preset: "dark", accent: null });
  // The title bar's choice for this moment wins over the moment's preset.
  assert.equal(layered(app, { preset: "dark" }, null, "glyx", "light").preset, "light");
  // The app without a skin is the default one.
  assert.equal(layered({ preset: "dark" }, null, null, "glyx").skin, "glyx");
});

test("a moment that starts opens its page and says so, but only once, and not at launch", () => {
  const pages = [{ name: "Morning" }, { name: "Code" }, { name: "Night" }];
  const step = (last, shown, busy, now) => momentStep({ moments: DAY, pages, last, shown, busy, now });
  // At launch: open Night, nothing said.
  const launch = step(undefined, 0, false, at(9, "22:00"));
  assert.deepEqual(launch, { key: "2026-11-09@21:00#3", page: 2, say: null });
  // The same run again: nothing to do, even on another page the user opened.
  assert.equal(step(launch.key, 1, false, at(9, "23:00")), null);
  // Morning starts while Glyx runs: its page, and a line for the toast.
  assert.deepEqual(step(launch.key, 2, false, at(10, "06:00")), { key: "2026-11-10@06:00#0", page: 0, say: "Morning · Morning page" });
  // Already on its page: no page to open; its skin is named.
  assert.deepEqual(step("x", 2, false, at(9, "21:00")), { key: "2026-11-09@21:00#3", page: null, say: "Night · Lo-fi Café" });
  // Edit layout or Focus: the page waits, and the moment with it.
  assert.equal(step(launch.key, 2, true, at(10, "06:00")), null);
  // A moment without a page acts at once, busy or not.
  assert.deepEqual(step("x", 1, true, at(14, "09:00")), { key: "2026-11-14@08:30#2", page: null, say: "Weekend" });
  // Moments all gone: nothing runs any more.
  assert.deepEqual(momentStep({ moments: [], pages, last: "x", shown: 0, busy: false }), { key: null, page: null, say: null });
});

test("the light/dark button holds a moment's preset until it ends", () => {
  const night = [{ name: "Night", at: "21:00", theme: { skin: "nature", preset: "dark" } }];
  const held = holdPreset(night, null, "dark", "nature", true, at(9, "22:00"));
  assert.deepEqual(held, { key: "2026-11-09@21:00#0", preset: "light" });
  // Again: back to dark.
  assert.equal(holdPreset(night, held, "light", "nature", true, at(9, "22:30")).preset, "dark");
  // A moment without a preset leaves the button as it was.
  assert.equal(holdPreset([{ name: "Work", at: "09:00" }], null, "dark", "glyx", true, at(9, "10:00")), null);
});

test("moments sort by time, a broken time last", () => {
  assert.deepEqual(sortMoments([{ at: "21:00" }, { at: "x" }, { at: "06:00" }]).map((m) => m.at), ["06:00", "21:00", "x"]);
});
