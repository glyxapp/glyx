// node --test test/sdk/glyx.habits.test.mjs
// Habits (plugins/glyx.habits): its page runs in a bare VM with a host that records its widget and
// what it writes, and its pure parts are called with run("name"): days in the user's time zone
// (midnight, DST), weeks by the locale or the option, streaks of daily and N-a-week habits, the
// first week of a habit added mid-week, the heatmap, the add bar's text and the glance. Two pages
// on one list (test/support/shared-state.mjs) tick different days of a habit at the same moment,
// and the host refuses a new habit.
import test from "node:test";
// Loose asserts: values made inside the VM have its prototypes, which strict ones compare.
import assert from "node:assert";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { hostHelpers } from "../support/host-helpers.mjs";
import { sharedState } from "../support/shared-state.mjs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

/** An element that takes whatever the page does to it. */
function node() {
  return {
    dataset: {}, style: { setProperty() {}, removeProperty() {} }, children: [], childNodes: [],
    classList: { toggle() {}, add() {}, remove() {}, contains: () => false },
    addEventListener() {}, append() {}, prepend() {}, replaceChildren() {}, remove() {}, after() {},
    setAttribute() {}, removeAttribute() {}, toggleAttribute() {}, hasAttribute: () => false,
    querySelector: () => null, querySelectorAll: () => [], getBoundingClientRect: () => ({ width: 0, height: 0, top: 0, bottom: 0 }),
    observe() {}, cloneNode: () => node(), matches: () => false, closest: () => null, focus() {}, select() {},
  };
}

/**
 * The page, loaded with the habits `list`, in time zone `tz` and `locale`, its clock at `now`
 * (epoch ms; Date.now() in the page): the widget definition, its handlers, its writes, its add
 * bar. `handle`: the list's handle when two pages share one (sharedState); else the page's own,
 * which records the ops it is given and, for an update, the list it leaves.
 */
function load({ list = [], tz = "UTC", locale = "en-US", now = null, handle = null } = {}) {
  const writes = [];
  const on = { items: {} };
  const copy = (v) => JSON.parse(JSON.stringify(v));
  const h = handle || {
    value: list,
    ops: (ops) => (writes.push(copy(ops)), Promise.resolve()),
    update: (fn) => ((h.value = copy(fn(copy(h.value)))), writes.push(h.value), Promise.resolve()),
  };
  const w = { state: { habits: h }, config: {} };
  // The add bar: one element, with the listeners the page gave it.
  const input = Object.assign(node(), { value: "", listeners: {} });
  input.addEventListener = (type, fn) => (input.listeners[type] = fn);
  let def;
  class FakeDate extends Date {
    constructor(...a) { super(...(a.length ? a : [now ?? Date.now()])); }
    static now() { return now ?? Date.now(); }
  }
  const win = {
    URL, Intl, console, Promise, Date: FakeDate, CSS: { escape: (s) => s },
    addEventListener() {},
    document: {
      getElementById: (id) => (id === "input" ? input : node()), querySelectorAll: () => [], querySelector: () => null, createElement: node, createElementNS: node,
      body: node(), documentElement: node(), addEventListener() {}, head: node(),
    },
    host: {
      widget: (d) => ((def = d), w),
      items: { on: (id, cb) => (on.items[id] = cb) },
      actions: { on() {}, update() {} },
      t: (s) => (typeof s === "string" ? s : s.en), locale, timeZone: tz, size: {}, variant: null, mode: "card",
      setHeader() {}, setStatus() {}, fit() {}, onDrop() {}, celebrate() {}, toast: () => Promise.resolve(false),
      config: { patch: () => Promise.resolve() },
    },
  };
  win.window = win;
  vm.createContext(hostHelpers(win));
  vm.runInContext(read("../../plugins/glyx.habits/main.js"), win);
  const run = (code) => vm.runInContext(code, win);
  return { def, w, on, writes, run, input };
}
const plain = (v) => JSON.parse(JSON.stringify(v));

// Day numbers (days since 1970-01-01) of a few dates.
const D = (iso) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 86_400_000;
// 2026-11-09 is a Monday.
const MON = D("2026-11-09");
const habit = (over = {}) => ({ id: "h1", at: 0, name: "Run", emoji: "🏃", times: 7, from: MON - 60, days: [], ...over });
const days = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

test("Habits: a day is the date in the user's time zone, so midnight is theirs", () => {
  const { run } = load();
  const dayOf = run("dayOf");
  // 23:59:59 in Hà Nội (UTC+7) is still the 9th; a second later the 10th.
  assert.equal(dayOf(Date.UTC(2026, 10, 9, 16, 59, 59), "Asia/Ho_Chi_Minh"), MON);
  assert.equal(dayOf(Date.UTC(2026, 10, 9, 17, 0, 0), "Asia/Ho_Chi_Minh"), MON + 1);
  // The same instant is the 9th in UTC and the 10th in Hà Nội.
  assert.equal(dayOf(Date.UTC(2026, 10, 9, 18), "UTC"), MON);
  // West of UTC: 01:00 UTC on the 10th is still the 9th in Los Angeles.
  assert.equal(dayOf(Date.UTC(2026, 10, 10, 1), "America/Los_Angeles"), MON);
  assert.equal(run("dayNum")("2026-11-09"), MON);
  assert.ok(Number.isNaN(run("dayNum")("9/11/2026")));
});

test("Habits: DST changes no day: the 25-hour and 23-hour days of New York and London are one day each", () => {
  const { run } = load();
  const dayOf = run("dayOf");
  const NY = "America/New_York";
  // Clocks went back on 2026-11-01 at 02:00 EDT: that day ran from 04:00 UTC to 05:00 UTC the next.
  assert.equal(dayOf(Date.UTC(2026, 10, 1, 3, 59), NY), D("2026-10-31"));
  assert.equal(dayOf(Date.UTC(2026, 10, 1, 4, 0), NY), D("2026-11-01"));
  assert.equal(dayOf(Date.UTC(2026, 10, 2, 4, 59), NY), D("2026-11-01"));
  assert.equal(dayOf(Date.UTC(2026, 10, 2, 5, 0), NY), D("2026-11-02"));
  // Forward on 2026-03-08: 23 hours, from 05:00 UTC to 04:00 UTC.
  assert.equal(dayOf(Date.UTC(2026, 2, 8, 4, 59), NY), D("2026-03-07"));
  assert.equal(dayOf(Date.UTC(2026, 2, 9, 3, 59), NY), D("2026-03-08"));
  assert.equal(dayOf(Date.UTC(2026, 2, 9, 4, 0), NY), D("2026-03-09"));
  // A tick at 23:30 local every evening around both changes: consecutive days, an unbroken streak.
  // 23:30 in New York is 03:30 UTC the next day under EDT (UTC−4), 04:30 under EST (UTC−5).
  const evenings = (y, m, d0, offs) => offs.map((off, i) => Date.UTC(y, m, d0 + i, 23 + off, 30));
  for (const instants of [evenings(2026, 9, 29, [4, 4, 4, 5, 5, 5]), evenings(2026, 2, 5, [5, 5, 5, 4, 4, 4])]) {
    const ticks = instants.map((t) => dayOf(t, NY));
    assert.deepEqual(ticks, days(ticks[0], ticks[0] + 5));
    const today = ticks.at(-1);
    assert.equal(run("streakOf")(habit({ days: ticks, from: ticks[0] }), today, 1).n, 6);
  }
  // London, 2026-03-29: a day of 23 hours, still one.
  assert.equal(dayOf(Date.UTC(2026, 2, 29, 0, 30), "Europe/London"), D("2026-03-29"));
  assert.equal(dayOf(Date.UTC(2026, 2, 29, 22, 59), "Europe/London"), D("2026-03-29"));
  assert.equal(dayOf(Date.UTC(2026, 2, 29, 23, 0), "Europe/London"), D("2026-03-30"));
});

test("Habits: weeks start as the locale says, or as the option picks", () => {
  const { run } = load();
  const first = run("firstDayOf");
  assert.equal(first({}, "vi-VN"), 1);
  assert.equal(first({}, "en-US"), 7);
  assert.equal(first({}, "en-GB"), 1);
  assert.equal(first({ weekStart: "auto" }, "en-US"), 7);
  assert.equal(first({ weekStart: "mon" }, "en-US"), 1);
  assert.equal(first({ weekStart: "sun" }, "vi-VN"), 7);
  assert.equal(first({ weekStart: "sat" }, "vi-VN"), 6);
  assert.equal(first({}, "not a locale!"), 1);
  // 1970-01-01 (day 0) was a Thursday; 2026-11-09 a Monday.
  assert.equal(run("isoDow")(0), 4);
  assert.equal(run("isoDow")(MON), 1);
  assert.equal(run("isoDow")(MON - 1), 7);
  assert.equal(run("isoDow")(-1), 3);
  const weekOf = run("weekOf");
  assert.equal(weekOf(MON + 3, 1), MON);
  assert.equal(weekOf(MON + 6, 1), MON);
  assert.equal(weekOf(MON + 7, 1), MON + 7);
  // Sunday-first: Sunday the 8th starts the week holding Monday the 9th; Sunday the 15th the next.
  assert.equal(weekOf(MON, 7), MON - 1);
  assert.equal(weekOf(MON + 6, 7), MON + 6);
  assert.equal(weekOf(MON + 5, 6), MON + 5);
  assert.equal(weekOf(MON + 4, 6), MON - 2);
});

test("Habits: a daily streak counts days in a row; today not done yet does not break it, a missed day does", () => {
  const { run } = load();
  const streak = (d, today = MON) => plain(run("streakOf")(habit({ days: d }), today, 1));
  assert.deepEqual(streak([]), { n: 0, best: 0, unit: "day" });
  assert.equal(streak(days(MON - 3, MON - 1)).n, 3);
  assert.equal(streak(days(MON - 3, MON)).n, 4);
  // Yesterday missed: today's tick starts over.
  assert.equal(streak([MON - 3, MON - 2, MON]).n, 1);
  assert.equal(streak([MON - 3, MON - 2]).n, 0);
  // The best run, even long ago; ticks after today (a clock put back) do not count.
  const s = streak([...days(MON - 40, MON - 31), MON - 2, MON - 1, MON + 1, MON + 2]);
  assert.equal(s.n, 2);
  assert.equal(s.best, 10);
  // Unsorted, repeated and odd values are read safely.
  assert.equal(streak([MON - 1, MON - 2, MON - 1, "x", null, 1.5]).n, 2);
  // Crossing midnight: at 23:59 the streak counts up to yesterday; at 00:00 the next day, the same.
  assert.equal(streak(days(MON - 3, MON - 1), MON).n, 3);
  assert.equal(streak(days(MON - 3, MON), MON + 1).n, 4);
  assert.equal(streak(days(MON - 3, MON - 1), MON + 1).n, 0);
});

test("Habits: an N-a-week streak counts weeks that reached N; this week counts once reached and breaks nothing before", () => {
  const { run } = load();
  const streak = (d, today, first = 1, times = 3) => plain(run("streakOf")(habit({ times, days: d, from: MON - 70 }), today, first));
  // Mondays-first. Weeks of Oct 26, Nov 2 met (3 each); this week (Nov 9) 1 so far.
  const ticks = [MON - 14, MON - 12, MON - 10, MON - 7, MON - 6, MON - 5, MON];
  assert.deepEqual(streak(ticks, MON + 2), { n: 2, best: 2, unit: "week" });
  // This week reaches 3 on Wednesday: 3.
  assert.equal(streak([...ticks, MON + 1, MON + 2], MON + 2).n, 3);
  // A week short: the streak starts after it.
  assert.equal(streak([MON - 21, MON - 20, MON - 19, MON - 14, MON - 7, MON - 6, MON - 5], MON).n, 1);
  // Last week missed, this week not over: 0; once this week is reached: 1.
  assert.equal(streak([MON - 14, MON - 13, MON - 12], MON + 6).n, 0);
  assert.equal(streak([MON - 14, MON - 13, MON - 12, MON, MON + 1, MON + 2], MON + 6).n, 1);
  // Week boundaries follow the first day: Sun 8 / Sat 14 / Sun 15 are in different weeks.
  const edge = [MON - 1, MON + 5, MON + 6];
  // Monday-first: Sun 8 is last week's (1 of 3, not met); Sat 14 and Sun 15 this week's (2 of 3).
  assert.equal(streak(edge, MON + 6, 1).n, 0);
  // Sunday-first: Sun 8 to Sat 14 holds 8 and 14 (2); Sun 15 starts a new week (1): none met.
  assert.equal(streak(edge, MON + 6, 7).n, 0);
  // 2 a week: Sunday-first, the week of Sun 8 is met; Monday-first, the week of Mon 9 is.
  assert.equal(streak(edge, MON + 5, 7, 2).n, 1);
  assert.equal(streak(edge, MON + 6, 1, 2).n, 1);
  assert.equal(streak(edge, MON + 6, 7, 2).n, 1);
  // Saturday-first: Sat 14 and Sun 15 are one week; Sun 8 is in the week of Sat 7.
  assert.equal(streak(edge, MON + 6, 6, 2).n, 1);
});

test("Habits: a habit added mid-week asks for its share of the week; added on the first day, all of it", () => {
  const { run } = load();
  const target = run("weekTarget");
  // 3 a week, weeks from Monday the 9th.
  assert.equal(target(3, MON, MON), 3);
  assert.equal(target(3, MON, MON - 20), 3);
  assert.equal(target(3, MON, MON + 4), 2); // Friday: 3 days left of 7 → ceil(9/7)
  assert.equal(target(3, MON, MON + 6), 1); // Sunday, the last day
  assert.equal(target(6, MON, MON + 3), 4); // Thursday: 4 days left → ceil(24/7)
  assert.equal(target(1, MON, MON + 6), 1);
  assert.equal(target(3, MON, MON + 7), 0); // the week before it began
  const week = (h, today, first = 1) => plain(run("weekOfHabit")(h, today, first));
  // Added on Friday, done Friday and Saturday: this first week is met, a streak of 1.
  const fri = habit({ times: 3, from: MON + 4, days: [MON + 4, MON + 5] });
  assert.deepEqual(week(fri, MON + 5), { ws: MON, done: 2, target: 2, met: true, first: true });
  assert.equal(run("streakOf")(fri, MON + 5, 1).n, 1);
  // The next week asks for all 3.
  assert.equal(week(fri, MON + 7).target, 3);
  assert.equal(run("streakOf")(fri, MON + 9, 1).n, 1);
  // Sunday-first, Friday the 13th leaves 2 days of its week (13, 14): ceil(6/7) = 1.
  assert.equal(week(habit({ times: 3, from: MON + 4 }), MON + 4, 7).target, 1);
  // A day filled in before it was added moves its start back, and the first week's target with it.
  const filled = habit({ times: 3, from: MON + 4, days: [MON + 1] });
  assert.equal(run("startOf")(filled, MON + 4), MON + 1);
  assert.equal(week(filled, MON + 4).target, 3);
  // A daily habit added today: due today, no streak yet.
  const now = habit({ from: MON, days: [] });
  assert.ok(run("dueToday")(now, MON, 1));
  assert.equal(run("streakOf")(now, MON, 1).n, 0);
  // A habit with nothing stored for when it began started today.
  assert.equal(run("startOf")({ days: [] }, MON), MON);
});

test("Habits: today's count leaves out a habit already met for the week, unless it was done today", () => {
  const { run } = load();
  const list = [
    habit({ id: "a", days: [MON + 2] }),
    habit({ id: "b", days: [] }),
    habit({ id: "c", times: 2, days: [MON - 7, MON + 1] }),           // 1 of 2 this week: due
    habit({ id: "d", times: 2, days: [MON, MON + 1] }),               // met, before today: not due
    habit({ id: "e", times: 2, days: [MON, MON + 2] }),               // met, done today: counts, done
  ];
  assert.deepEqual(plain(run("todayOf")(list, MON + 2, 1)), { done: 2, total: 4 });
  assert.ok(!run("dueToday")(list[3], MON + 2, 1));
  assert.ok(run("dueToday")(list[4], MON + 2, 1));
  assert.deepEqual(plain(run("todayOf")([], MON, 1)), { done: 0, total: 0 });
});

test("Habits: the heatmap counts per day the habits begun by then and those done", () => {
  const { run } = load();
  const list = [habit({ id: "a", from: MON - 3, days: [MON - 3, MON - 1, MON] }), habit({ id: "b", from: MON - 1, days: [MON] })];
  const heat = plain(run("heatOf")(list, MON - 4, MON));
  assert.deepEqual(heat, [
    { day: MON - 4, done: 0, total: 0 },
    { day: MON - 3, done: 1, total: 1 },
    { day: MON - 2, done: 0, total: 1 },
    { day: MON - 1, done: 1, total: 2 },
    { day: MON, done: 2, total: 2 },
  ]);
  const level = run("levelOf");
  assert.deepEqual(heat.map((x) => level(x)), [0, 4, 0, 2, 4]);
  assert.equal(level({ done: 1, total: 5 }), 1);
  assert.equal(level({ done: 3, total: 5 }), 3);
  assert.equal(level({ done: 0, total: 0 }), 0);
});

test("Habits: the add bar reads an emoji, a name, and how many times a week", () => {
  const { run } = load();
  const parse = (t) => plain(run("parseHabit")(t));
  assert.deepEqual(parse("🏃 Run 3x"), { emoji: "🏃", name: "Run", times: 3 });
  assert.deepEqual(parse("Run 3 x / week"), { emoji: "✅", name: "Run", times: 3 });
  assert.deepEqual(parse("Run 3×"), { emoji: "✅", name: "Run", times: 3 });
  assert.deepEqual(parse("Run 2/w"), { emoji: "✅", name: "Run", times: 2 });
  assert.deepEqual(parse("Swim 2 times a week"), { emoji: "✅", name: "Swim", times: 2 });
  assert.deepEqual(parse("📚 Đọc sách 2 lần/tuần"), { emoji: "📚", name: "Đọc sách", times: 2 });
  assert.deepEqual(parse("Thiền 4 lần mỗi tuần"), { emoji: "✅", name: "Thiền", times: 4 });
  // A skin tone and a joined emoji stay one emoji.
  assert.deepEqual(parse("🧘🏽‍♀️ Yoga"), { emoji: "🧘🏽‍♀️", name: "Yoga", times: 7 });
  assert.deepEqual(parse("❤️ Call mum"), { emoji: "❤️", name: "Call mum", times: 7 });
  // 7 a week is every day; numbers that are not a count a week stay in the name.
  assert.deepEqual(parse("Push-ups 7x"), { emoji: "✅", name: "Push-ups", times: 7 });
  assert.deepEqual(parse("Drink 8 glasses"), { emoji: "✅", name: "Drink 8 glasses", times: 7 });
  assert.deepEqual(parse("Run 9x"), { emoji: "✅", name: "Run 9x", times: 7 });
  assert.deepEqual(parse("Read 20 pages"), { emoji: "✅", name: "Read 20 pages", times: 7 });
  assert.deepEqual(parse("  Walk   the   dog  "), { emoji: "✅", name: "Walk the dog", times: 7 });
  assert.equal(parse(""), null);
  assert.equal(parse("🏃"), null);
  assert.equal(parse("3x"), null);
  assert.equal(parse(null), null);
  assert.equal(parse("x".repeat(500)).name.length, 80);
  // What edit puts in the bar reads back the same.
  for (const h of [habit({ times: 3 }), habit({ emoji: "🧘🏽‍♀️", name: "Yoga", times: 7 })]) {
    const p = parse(run("textOf")(h));
    assert.deepEqual(p, { emoji: h.emoji, name: h.name, times: h.times });
  }
  assert.equal(run("timesOf")({ times: 0 }), 7);
  assert.equal(run("timesOf")({ times: "3" }), 3);
  assert.equal(run("timesOf")({}), 7);
});

test("Habits: adding takes today in the user's zone; ticking toggles a day, never a day to come; delete has Undo", async () => {
  // 23:30 UTC on the 9th is 06:30 on the 10th in Hà Nội.
  const at = Date.UTC(2026, 10, 9, 23, 30);
  const { run, writes, on, w } = load({ tz: "Asia/Ho_Chi_Minh", now: at });
  assert.equal(run("today")(), MON + 1);
  run("add")("🏃 Run 3x");
  const [ins] = writes[0];
  assert.equal(ins.op, "insert");
  assert.deepEqual({ ...ins.item, id: "x", at: 0 }, { id: "x", at: 0, emoji: "🏃", name: "Run", times: 3, from: MON + 1, days: [] });
  assert.equal(run("add")("   "), false);
  // Ticking: the day goes into the habit's days as the host has them, or out of them; the rest
  // of the habit and the other habits stay as they are.
  const other = { id: "h0", name: "Read", emoji: "📚", times: 7, from: 0, days: [MON] };
  w.state.habits.value = [other, { id: "h1", name: "Run", emoji: "🏃", times: 7, from: 0, days: [MON - 1] }];
  const draw = () => run("items = w.state.habits.value");
  draw();
  run(`toggleDay('h1', ${MON + 1}, null)`);
  assert.deepEqual(writes.at(-1), [other, { id: "h1", name: "Run", emoji: "🏃", times: 7, from: 0, days: [MON - 1, MON + 1] }]);
  draw();
  run(`toggleDay('h1', ${MON - 1}, null)`);
  assert.deepEqual(writes.at(-1)[1].days, [MON + 1]);
  draw();
  const n = writes.length;
  run(`toggleDay('h1', ${MON + 2}, null)`);
  run(`toggleDay('nope', ${MON}, null)`);
  assert.equal(writes.length, n, "no day to come, no unknown habit");
  // The item menu's "today" takes today's tick away again.
  on.items.today("h1");
  assert.deepEqual(writes.at(-1)[1].days, []);
  // Delete, then Undo puts it back where it was.
  w.state.habits.value = [{ id: "a", name: "A" }, { id: "h1", name: "Run" }];
  run("items = w.state.habits.value");
  on.items.delete("h1");
  assert.deepEqual(writes.at(-1), [{ op: "remove", ids: ["h1"] }]);
});

test("Habits: the glance says done today of those due, fits four characters, and names the longest streak", () => {
  const { run } = load();
  const glance = (list) => plain(run("glanceOf")(list, MON, 1));
  assert.deepEqual(glance([]), { emoji: "✅", text: "–", sub: "No habits yet" });
  let g = glance([habit({ id: "a", days: days(MON - 4, MON) }), habit({ id: "b", name: "Read", emoji: "📚" })]);
  assert.equal(g.text, "1/2");
  assert.equal(g.progress, 50);
  assert.match(g.sub, /^habits done today\n🔥 Run 5 d$/);
  assert.match(g.tooltip, /✓ 🏃 Run\n· 📚 Read/);
  g = glance([habit({ id: "a", days: [MON] })]);
  assert.match(g.sub, /^all done today/);
  // Twelve habits: "3/12" fits, "10/12" does not.
  const many = Array.from({ length: 12 }, (_, i) => habit({ id: `h${i}`, days: i < 10 ? [MON] : [] }));
  g = glance(many);
  assert.equal(g.text, "10");
  assert.match(g.sub, /^of 12 habits done today/);
  assert.ok(glance(many.map((h, i) => ({ ...h, days: i < 3 ? [MON] : [] }))).text.length <= 4);
});

test("Habits: the widget's glance and state key follow the list name, as To-do does", () => {
  const { def } = load({ list: [habit({ days: [MON] })] });
  assert.equal(def.state.habits.key({ list: "  gym " }), "habits:gym");
  assert.equal(def.state.habits.key({}), "habits:default");
  assert.equal(def.state.habits.atOf({ at: 5 }), 5);
  assert.equal(def.tick, "minute");
  const g = def.glance({ state: { habits: { value: [habit({ days: [] }), null, { id: "x" }] } }, config: {} });
  assert.equal(g.text, "0/1");
});

test("Habits: the manifest keeps habits as the user's own list, backed up and never cut, with translated text", () => {
  const m = JSON.parse(read("../../plugins/glyx.habits/manifest.json"));
  assert.equal(m.id, "glyx.habits");
  assert.equal(m.apiVersion, 2);
  assert.deepEqual(m.permissions, { storage: true, label: true });
  const s = m.state.habits;
  assert.equal(s.kind, "user");
  assert.equal(s.shape, "list");
  assert.equal(s.scope, "plugin");
  assert.equal(s.key, "habits:*");
  assert.equal(s.maxAge, undefined, "user data never expires");
  assert.ok(s.count.en.includes("{n}") && s.count.vi.includes("{n}"));
  for (const a of Object.values(m.itemActions)) assert.ok(a.label.en && a.label.vi);
  for (const c of Object.values(m.config)) assert.ok(c.label.en && c.label.vi);
  for (const v of Object.values(m.config.weekStart.labels)) assert.ok(v.en && v.vi);
  const { run } = load();
  for (const [k, v] of Object.entries(plain(run("STR")))) assert.ok(v.en && v.vi, k);
});

test("Habits: two widgets ticking different days of one habit at the same moment keep both ticks", async () => {
  const at = Date.UTC(2026, 10, 9, 12);
  const shared = sharedState([habit({ days: [MON - 3] }), habit({ id: "h2", name: "Read", days: [MON - 1] })], { shape: "list" });
  // A card and the same list on another page: each draws the list as it last heard of it.
  const pages = [load({ now: at, handle: shared.handle() }), load({ now: at, handle: shared.handle() })];
  for (const p of pages) p.run("items = w.state.habits.value");
  const settled = () => new Promise((r) => setTimeout(r, 0));
  // Yesterday on one, today on the other, before either has heard of the other's.
  pages[0].run(`toggleDay('h1', ${MON - 1}, null)`);
  pages[1].run(`toggleDay('h1', ${MON}, null)`);
  await settled();
  assert.deepEqual(shared.value[0].days, [MON - 3, MON - 1, MON], "neither tick undoes the other");
  assert.deepEqual(shared.value[1], habit({ id: "h2", name: "Read", days: [MON - 1] }), "the other habit is as it was");
  // A tick taken away on one while the other, which still shows the list as it was, ticks a day.
  pages[0].w.state.habits.hear();
  pages[0].run("items = w.state.habits.value");
  pages[0].run(`toggleDay('h1', ${MON - 3}, null)`);
  pages[1].run(`toggleDay('h1', ${MON - 2}, null)`);
  await settled();
  assert.deepEqual(shared.value[0].days, [MON - 2, MON - 1, MON]);
  // Both tick the same day: it is ticked, not ticked and taken away again.
  for (const p of pages) (p.w.state.habits.hear(), p.run("items = w.state.habits.value"));
  for (const p of pages) p.run(`toggleDay('h2', ${MON}, null)`);
  await settled();
  assert.deepEqual(shared.value[1].days, [MON - 1, MON]);
  // A new name saved by one page while the other ticks: an op of that habit's fields only.
  pages[0].run("change([{ op: 'update', id: 'h2', patch: { name: 'Read more', emoji: '📚', times: 3 } }])");
  pages[1].run(`toggleDay('h2', ${MON - 2}, null)`);
  await settled();
  assert.deepEqual([shared.value[1].name, shared.value[1].times, shared.value[1].days], ["Read more", 3, [MON - 2, MON - 1, MON]]);
});

test("Habits: a tick shows before the host answers, and goes again when the host refuses it", async () => {
  const at = Date.UTC(2026, 10, 9, 12);
  const shared = sharedState([habit({ days: [MON - 1] })], { shape: "list" });
  const { run, def } = load({ now: at, handle: shared.handle() });
  run("items = w.state.habits.value");
  const shown = () => plain(run("items"))[0].days;
  const settled = () => new Promise((r) => setTimeout(r, 0));
  // Drawn at once; saved a moment later, and still shown.
  run(`toggleDay('h1', ${MON}, null)`);
  assert.deepEqual(shown(), [MON - 1, MON], "shown before the host answers");
  assert.deepEqual(shared.value[0].days, [MON - 1]);
  await settled();
  assert.deepEqual(shared.value[0].days, [MON - 1, MON]);
  assert.deepEqual(shown(), [MON - 1, MON]);
  // Two quick taps: the second takes away the tick the first shows, and nothing flickers back.
  run(`toggleDay('h1', ${MON - 2}, null)`);
  run(`toggleDay('h1', ${MON - 2}, null)`);
  assert.deepEqual(shown(), [MON - 1, MON]);
  await settled();
  assert.deepEqual([shown(), shared.value[0].days], [[MON - 1, MON], [MON - 1, MON]]);
  // A render while a tick is on its way (another page's change came) keeps it shown.
  run(`toggleDay('h1', ${MON - 3}, null)`);
  def.render({ state: { habits: { value: [habit({ days: [MON - 1, MON] })] } }, config: {}, changed: ["state"], first: false });
  assert.deepEqual(shown(), [MON - 3, MON - 1, MON]);
  await settled();
  // Refused (the store is full): the tick goes again, and the host's list is as it was.
  shared.refuse = "QUOTA_EXCEEDED";
  run(`toggleDay('h1', ${MON - 4}, null)`);
  assert.deepEqual(shown(), [MON - 4, MON - 3, MON - 1, MON]);
  await settled();
  assert.deepEqual(shown(), [MON - 3, MON - 1, MON]);
  assert.deepEqual(shared.value[0].days, [MON - 3, MON - 1, MON]);
});

test("Habits: a habit the host did not save comes back to the add bar, unless something was typed since", async () => {
  const shared = sharedState([], { shape: "list" });
  const { input } = load({ handle: shared.handle() });
  const enter = (text) => ((input.value = text), input.listeners.keydown({ key: "Enter", isComposing: false }));
  const settled = () => new Promise((r) => setTimeout(r, 0));
  // Saved: the bar is empty for the next one.
  enter("🏃 Run 3x");
  assert.equal(input.value, "");
  await settled();
  assert.equal(input.value, "");
  assert.equal(shared.value.length, 1);
  // Refused (the store is full): what was typed is there again.
  shared.refuse = "QUOTA_EXCEEDED";
  enter("📚 Read 2x");
  assert.equal(input.value, "", "cleared at once, as when it is saved");
  await settled();
  assert.equal(input.value, "📚 Read 2x");
  assert.equal(shared.value.length, 1);
  // Refused after the next one was started: that one is not written over.
  enter("🧘 Yoga");
  input.value = "Wal";
  await settled();
  assert.equal(input.value, "Wal");
  // A text that names no habit stays as typed, and nothing is sent.
  shared.refuse = null;
  enter("3x");
  assert.equal(input.value, "3x");
  assert.equal(shared.value.length, 1);
});
