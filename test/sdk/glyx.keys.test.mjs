// node --test test/sdk/glyx.keys.test.mjs
// Typing (plugins/glyx.keys): its panel, from the title bar's ⤢. What it asks the host for (four
// weeks of quarters and every day kept), and what it makes of the counts: the totals, the days
// with keys, the calendar of the last weeks, the busiest hours and weekdays and the best days,
// all from counts the host kept and nothing guessed. The page runs on the mock host
// (tools/plugin-dev), whose `keys` answers made-up counts; panelStats is given counts of its own.
import test from "node:test";
import assert from "node:assert";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { mockHost } from "../../tools/plugin-dev/mock-host.mjs";

process.env.TZ = "America/New_York";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const DAY = 86400;
/** A plain copy of what the page made (its objects have the VM's prototypes). */
const plain = (v) => JSON.parse(JSON.stringify(v));

test("Typing: every string in English and Vietnamese, every one the page asks for there; ⤢ opens the panel, which the page has", () => {
  const page = read("plugins/glyx.keys/main.js");
  const table = page.match(/^const STR = \{[\s\S]*?\r?\n\};/m)[0];
  const str = vm.runInNewContext(`(${table.slice("const STR = ".length, -1)})`);
  for (const [k, v] of Object.entries(str)) assert.ok(v.en && v.vi, k);
  const asked = [...page.matchAll(/\bT\("(\w+)"/g)].map((m) => m[1]);
  assert.deepEqual(asked.filter((k) => !str[k]), []);
  const manifest = JSON.parse(read("plugins/glyx.keys/manifest.json"));
  assert.deepEqual(manifest.actions.detail, { kind: "button", label: { en: "Details", vi: "Chi tiết" }, icon: "⤢", panel: "detail" });
  const html = read("plugins/glyx.keys/index.html");
  assert.match(html, /<section id="panel"><\/section>\r?\n<script src="\/_sdk\/glyx-sdk\.js"><\/script>\r?\n<script src="\/_sdk\/glyx-charts\.js"><\/script>/);
});

test("Typing: the panel asks for four weeks of quarters and every day kept, and draws without an error; the card asks for what it did", async () => {
  const panel = await mockHost("plugins/glyx.keys", { mode: "panel" });
  // The counts the panel drew from (the mock host's made-up ones, counting for some 400 days):
  // every day since counting began, and quarters from midnight four weeks ago.
  const drawn = plain(panel.run("panelNext[0]"));
  const m = new Date();
  m.setHours(0, 0, 0, 0);
  m.setDate(m.getDate() - 28);
  assert.ok(drawn.days.length > 390, `${drawn.days.length} days`);
  assert.ok(drawn.slots[0][0] >= m.getTime() / 1000 && drawn.slots[0][0] < m.getTime() / 1000 + DAY);
  assert.deepEqual(panel.posts.filter((p) => p.type === "status" && p.status === "error"), []);
  // It drew from the made-up counts: the head and the figures are there.
  const box = panel.run(`document.getElementById("panel")`);
  assert.ok(box.childNodes.length >= 5, "head, figures, today, calendar, hours and weekdays");
  // The card: its own days, not the panel's, and no panel drawn.
  const card = await mockHost("plugins/glyx.keys", { mode: "card" });
  assert.equal(card.run(`document.getElementById("panel").childNodes.length`), 0);
  assert.equal(card.run("panelNext"), null);
});

/** Counts as the host gives them: `days` [[day start, keys]] at local midnights, quarters `slots`, words a sixth of the keys. */
function snapshot({ days, slots, since }) {
  const w = (list) => list.map(([t, n]) => [t, Math.round(n / 6)]);
  return { counting: true, error: null, since, slotSecs: 900, total: 0, slots, days, minutes: [], lastMinute: 42, words: { total: 0, since, slots: w(slots), days: w(days), minutes: [], lastMinute: 7 }, now: Date.now() / 1000 };
}

test("Typing: panelStats counts totals, days with keys and the best days from the days kept, and the calendar from Monday with days not counted left empty", async () => {
  const p = await mockHost("plugins/glyx.keys", { mode: "panel" });
  const now = new Date();
  // Local midnight `back` days ago, as the host's days start.
  const mid = (back) => {
    const d = new Date(now);
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() - back);
    return d.getTime() / 1000;
  };
  // Counting began 40 days ago; keys on some days; 3 000 today in the quarter that began at midnight.
  const days = [[mid(40), 100], [mid(35), 9000], [mid(20), 600], [mid(8), 1200], [mid(6), 300], [mid(1), 2400], [mid(0), 3000]];
  const s = snapshot({ days, slots: [[mid(0), 3000], [mid(1) + 10 * 3600, 2400]], since: mid(40) + 3600 });
  const st = plain(p.run(`panelStats(${JSON.stringify(s)})`));
  assert.deepEqual(st.totals.d7, { keys: 300 + 2400 + 3000, words: 50 + 400 + 500 });
  assert.deepEqual(st.totals.d30, { keys: 600 + 1200 + 300 + 2400 + 3000, words: 100 + 200 + 50 + 400 + 500 });
  assert.equal(st.totals.all.keys, 100 + 9000 + 600 + 1200 + 300 + 2400 + 3000);
  assert.deepEqual([st.active, st.counted], [7, 41]);
  // Per day with keys over the last 30 days: 5 such days.
  assert.deepEqual(st.perDay, { keys: Math.round(7500 / 5), words: Math.round(1250 / 5) });
  assert.deepEqual(st.best.map((b) => b.keys), [9000, 3000, 2400, 1200, 600]);
  assert.equal(st.today.keys, 3000);
  // The calendar: 26 weeks of 7 days, Monday first; today in the last week, the days after it and
  // those before counting began empty (null), the days between without keys at 0.
  assert.equal(st.weeks.length, 26);
  assert.ok(st.weeks.every((w) => w.length === 7));
  const cells = st.weeks.flat();
  const key = (back) => {
    const d = new Date(mid(back) * 1000);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  assert.equal(new Date(`${cells[0].key}T12:00:00`).getDay(), 1, "Monday first");
  const at = cells.findIndex((c) => c.key === key(0));
  assert.equal(cells[at].keys, 3000);
  assert.ok(cells.slice(at + 1).every((c) => c.keys === null), "after today");
  assert.equal(cells.find((c) => c.key === key(41)).keys, null, "before counting began");
  assert.equal(cells.find((c) => c.key === key(39)).keys, 0);
  assert.equal(cells.find((c) => c.key === key(35)).keys, 9000);
  // Four shades by the quartiles of the days shown with keys; a day without keys is the lightest.
  assert.equal(p.run(`panelStats(${JSON.stringify(s)}).level(0)`), 0);
  assert.equal(p.run(`panelStats(${JSON.stringify(s)}).level(9000)`), 4);
  assert.equal(p.run(`panelStats(${JSON.stringify(s)}).level(100)`), 1);
});

test("Typing: the calendar finds a day by its date when the host's day starts an hour off (summer time), and the weekdays leave today out", async () => {
  const p = await mockHost("plugins/glyx.keys", { mode: "panel" });
  const now = new Date();
  const mid = (back) => {
    const d = new Date(now);
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() - back);
    return d.getTime() / 1000;
  };
  // The host makes day starts with one offset: a day across summer time starts at 23:00 or 01:00.
  const days = [[mid(100) - 3600, 700], [mid(101) + 3600, 500], [mid(0), 9999]];
  const s = snapshot({ days, slots: [], since: mid(150) });
  const st = plain(p.run(`panelStats(${JSON.stringify(s)})`));
  const key = (back) => {
    const d = new Date(mid(back) * 1000);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  const cells = st.weeks.flat();
  assert.equal(cells.find((c) => c.key === key(100)).keys, 700);
  assert.equal(cells.find((c) => c.key === key(101)).keys, 500);
  // Weekday averages: whole days only; today's 9 999 is in no average.
  assert.equal(st.weekdays.length, 7);
  assert.ok(st.weekdays.some((x) => x.keys !== null), "some weekday has an average to check");
  assert.ok(st.weekdays.every((x) => (x.keys ?? 0) < 9999 / 10));
});

test("Typing: the busiest hours are the quarters of the last four weeks by local hour, per day with keys, the three largest named", async () => {
  const p = await mockHost("plugins/glyx.keys", { mode: "panel" });
  const now = new Date();
  const at = (back, h, m = 0) => {
    const d = new Date(now);
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() - back);
    d.setHours(h, m);
    return d.getTime() / 1000;
  };
  // Two days with keys: 10:00 and 10:45 on one, 10:15 and 15:00 on the other; one older than 28 days.
  const slots = [[at(2, 10), 400], [at(2, 10, 45), 200], [at(3, 10, 15), 600], [at(3, 15), 300], [at(3, 21), 30], [at(40, 9), 9999]];
  const s = snapshot({ days: [], slots, since: at(60, 0) });
  const st = plain(p.run(`panelStats(${JSON.stringify(s)})`));
  assert.equal(st.hourDays, 2);
  assert.equal(st.hours[10], (400 + 200 + 600) / 2);
  assert.equal(st.hours[15], 150);
  assert.equal(st.hours[9], 0, "a quarter older than four weeks is not counted");
  assert.deepEqual(st.top, [10, 15, 21]);
});

test("Typing: the card keeps today's keys and words for the other computers, and shows theirs today (docs/profiles.md §6.4)", async () => {
  const t = new Date();
  const today = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`;
  const office = { id: "b", name: "OFFICE", value: { [today]: { k: 1234, w: 200 }, "2020-01-01": { k: 9, w: 1 } } };
  const card = await mockHost("plugins/glyx.keys", { mode: "card", config: { range: "1d" }, store: { states: { days: { value: null, rev: 1, epoch: "dev", v: 1, devices: [office] } } } });
  await card.settle();
  // This computer's count of today, under today's date: each computer's own, never added up.
  const kept = card.state("days");
  assert.ok(kept?.[today] && Number.isFinite(kept[today].k) && Number.isFinite(kept[today].w), JSON.stringify(kept));
  assert.match(card.run(`document.getElementById("root").textContent`), /Other computers\s*OFFICE 1,234/);
});

test("Typing: the days of over a month ago leave `days` as today's is written, so the map never fills", async () => {
  const key = (back) => {
    const t = new Date(Date.now() - back * 86400000);
    return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`;
  };
  // 399 days kept so far: with today's the map would be at the 400 the host allows, then past it.
  const value = Object.fromEntries(Array.from({ length: 399 }, (_, i) => [key(i + 1), { k: i + 1, w: 1 }]));
  const card = await mockHost("plugins/glyx.keys", { mode: "card", config: { range: "1d" }, store: { states: { days: { value, rev: 1, epoch: "dev", v: 1, devices: [] } } } });
  await card.settle();
  const kept = Object.keys(card.state("days")).sort();
  assert.ok(kept.includes(key(0)), "today's is written");
  assert.ok(kept.length <= 32, `${kept.length} days kept`);
  assert.ok(kept.includes(key(20)) && !kept.includes(key(40)), "the last month stays, what is older goes");
});

test("Typing: a day's bars are the hours of the clock on the days the clocks change, and yesterday so far ends at the same time on the clock", async () => {
  const p = await mockHost("plugins/glyx.keys", { mode: "card" });
  const at = (text) => new Date(text).getTime() / 1000;
  // New York, 8 March 2026: 02:00 becomes 03:00, and the day is 23 hours long.
  const start = at("2026-03-08T00:00:00-05:00"), end = at("2026-03-09T00:00:00-04:00");
  assert.equal(end - start, 23 * 3600);
  const slots = [[at("2026-03-08T01:30:00-05:00"), 1], [at("2026-03-08T03:30:00-04:00"), 10], [at("2026-03-08T23:45:00-04:00"), 100], [end, 7], [start - 1, 7]];
  const hours = plain(p.run(`byClockHour(${JSON.stringify(slots)}, ${start}, ${end})`));
  assert.deepEqual([hours[1], hours[2], hours[3], hours[23], hours.reduce((a, b) => a + b, 0)], [1, 0, 10, 100, 111]);
  // 1 November 2026: 02:00 becomes 01:00, and both of its hours named 01 are that bar.
  const back = at("2026-11-01T00:00:00-04:00"), backEnd = at("2026-11-02T00:00:00-05:00");
  assert.equal(backEnd - back, 25 * 3600);
  const twice = plain(p.run(`byClockHour(${JSON.stringify([[at("2026-11-01T01:15:00-04:00"), 3], [at("2026-11-01T01:15:00-05:00"), 4], [at("2026-11-01T23:59:00-05:00"), 5]])}, ${back}, ${backEnd})`));
  assert.deepEqual([twice[1], twice[2], twice[23]], [7, 0, 5]);
  // 10:00 on the day after the change: yesterday at 10:00 was 23 hours before, not 24.
  assert.equal(p.run(`sameClock(${at("2026-03-09T10:00:00-04:00")})`), at("2026-03-08T10:00:00-04:00"));
  assert.equal(p.run(`sameClock(${at("2026-03-10T10:00:00-04:00")})`), at("2026-03-09T10:00:00-04:00"));
});
