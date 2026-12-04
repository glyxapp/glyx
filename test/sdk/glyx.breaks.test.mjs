// node --test test/sdk/glyx.breaks.test.mjs
// Breaks (plugins/glyx.breaks): its page runs in a bare VM with a host that records its widget,
// and its pure parts are called with run("name"): the stretch and breaks read from the keys
// counts, the reminders, what the card and the glance show, and the write it makes per reading.
import test from "node:test";
// Loose asserts: values made inside the VM have its prototypes, which strict ones compare.
import assert from "node:assert";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { hostHelpers } from "../support/host-helpers.mjs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

/** An element that takes whatever the page does to it. */
function node() {
  const n = {
    dataset: {}, style: { setProperty() {}, removeProperty() {} }, children: [], childNodes: [],
    classList: { toggle() {}, add() {}, remove() {}, contains: () => false },
    addEventListener() {}, append() {}, prepend() {}, replaceChildren() {}, remove() {}, after() {},
    setAttribute() {}, removeAttribute() {}, toggleAttribute() {}, hasAttribute: () => false,
    querySelector: () => null, querySelectorAll: () => [], getBoundingClientRect: () => ({ width: 0, height: 0, top: 0, bottom: 0 }),
    observe() {}, cloneNode: () => node(), matches: () => false, closest: () => null, focus() {},
  };
  return n;
}

/**
 * The page's clock: the morning the tests are written for (T0), not the real one. The page reads
 * Date.now() (an alarm is never set in the past: at least 5 s from now), so with the real clock
 * every test that expects an alarm at a time of that morning failed once that morning had passed.
 */
class TestDate extends Date {
  constructor(...args) {
    super(...(args.length ? args : [T0 * 1000]));
  }
  static now() {
    return T0 * 1000;
  }
}

/** The plugin's page, loaded: its widget definition, the handle it got, its handlers, what it asked of the host. */
function load(files, { host: over = {} } = {}) {
  const on = { items: {}, actions: {} };
  const updates = {};
  const calls = { notify: [], alarm: [], presence: [] };
  const w = { state: {}, config: {}, invalidate() {} };
  let def;
  const win = {
    URL, Intl, console, Promise, Date: TestDate,
    innerWidth: 800, innerHeight: 600,
    addEventListener() {},
    document: {
      getElementById: node, querySelectorAll: () => [], querySelector: () => null, createElement: node, createElementNS: node,
      body: node(), documentElement: node(), addEventListener() {}, head: node(),
    },
    host: {
      widget: (d) => ((def = d), w),
      items: { on: (id, cb) => (on.items[id] = cb) },
      actions: { on: (id, cb) => (on.actions[id] = cb), update: (id, patch) => (updates[id] = { ...updates[id], ...patch }) },
      t: (s) => (typeof s === "string" ? s : s.en), locale: "en-US", timeZone: "UTC", size: {}, variant: null, mode: "card",
      setHeader() {}, setStatus() {}, fit() {}, onDrop() {}, toast: () => Promise.resolve(false),
      setPresence: (...a) => calls.presence.push(a),
      notify: (title, body) => (calls.notify.push([title, body]), Promise.resolve()),
      supports: (f) => f === "alarm",
      alarm: { set: (name, at) => (calls.alarm.push(["set", name, at]), Promise.resolve()), cancel: (name) => (calls.alarm.push(["cancel", name]), Promise.resolve(true)) },
      config: { patch: () => Promise.resolve() },
      ...over,
    },
  };
  win.window = win;
  vm.createContext(hostHelpers(win));
  for (const f of files) vm.runInContext(read(f), win);
  const run = (code) => vm.runInContext(code, win);
  return { win, def, w, on, updates, calls, run };
}

const FILES = ["../../plugins/glyx.breaks/main.js"];
const plain = (v) => JSON.parse(JSON.stringify(v));

// 2026-11-09 08:00 UTC, on a minute.
const T0 = Date.UTC(2026, 10, 9, 8, 0) / 1000;
const M = (n) => T0 + n * 60;

/**
 * A keys snapshot at `now` (epoch s): the minutes of the last hour from `active`, epoch seconds
 * of minutes with keys (any second in the minute), and quarters before it from `slots`.
 */
function snap(now, active = [], { slots = [], error = null, counting = true } = {}) {
  const minute = Math.floor(now / 60);
  const on = new Set(active.map((t) => Math.floor(t / 60)));
  const minutes = Array.from({ length: 60 }, (_, i) => (on.has(minute - 59 + i) ? 4 : 0));
  return { counting, error, total: 0, since: null, slotSecs: 900, slots, days: null, minutes, lastMinute: 0, words: { total: 0, since: null, slots: [], days: null, minutes: [], lastMinute: 0 }, now };
}
/** Minutes `a` to `b` (inclusive) after T0, as epoch seconds. */
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => M(a + i));

const cfg = { work: 50, pause: 5, eyes: false, notify: true };

test("Breaks: the spans of a snapshot are the minutes with keys of the last hour, quarters before it, oldest first", () => {
  const { run } = load(FILES);
  const now = M(90) + 30;
  const s = snap(now, [M(89), M(90)], { slots: [[M(0), 10], [M(15), 0], [M(30), 3], [M(75), 9]] });
  const spans = plain(run("spans")(s));
  // The window starts at minute 31; the quarter at 30 is cut there, the one at 75 is inside it.
  assert.deepEqual(spans, [[M(0), M(15)], [M(30), M(31)], [M(89), M(90)], [M(90), M(91)]]);
  // After `from`: what began before starts at it.
  assert.deepEqual(plain(run("spans")(s, M(89) + 30)), [[M(89) + 30, M(90)], [M(90), M(91)]]);
  assert.deepEqual(plain(run("spans")({ now: "x" })), []);
  assert.deepEqual(plain(run("spans")({ now, minutes: null, slots: [null, ["a", 1], [M(0)]] })), []);
});

test("Breaks: a first reading starts the stretch at the first key of the last hour, not in older quarters", () => {
  const { run } = load(FILES);
  const now = M(100);
  const s = run("advance")(null, snap(now, range(70, 100), { slots: [[M(0), 50], [M(15), 50], [M(30), 50]] }), cfg);
  assert.equal(s.start, M(70));
  assert.equal(s.last, M(101));
  assert.deepEqual(plain(s.breaks), []);
  // Nothing typed at all: no stretch.
  const none = run("advance")(null, snap(now, []), cfg);
  assert.equal(none.start, null);
  assert.equal(none.last, null);
});

test("Breaks: a pause shorter than the break length keeps the stretch; as long as it is a break, and the next key starts a stretch", () => {
  const { run } = load(FILES);
  const advance = run("advance");
  // 0–10 typing, 4 minutes off (11–14), typing again from 15: one stretch.
  let s = advance(null, snap(M(20), [...range(0, 10), ...range(15, 20)]), cfg);
  assert.equal(s.start, M(0));
  assert.equal(s.breaks.length, 0);
  // Then 5 minutes off (21–25), typing from 26: a break from the end of minute 20 to 26.
  s = advance(s, snap(M(30), [...range(0, 10), ...range(15, 20), ...range(26, 30)]), cfg);
  assert.deepEqual(plain(s.breaks), [{ at: M(21), end: M(26) }]);
  assert.equal(s.start, M(26));
  assert.equal(s.eyes, M(26));
  // The same reading again changes nothing.
  const again = advance(s, snap(M(30), [...range(0, 10), ...range(15, 20), ...range(26, 30)]), cfg);
  assert.ok(run("same")(again, s));
});

test("Breaks: a pause still going becomes a break at the reading that finds it long enough, and ends at the next key", () => {
  const { run } = load(FILES);
  const advance = run("advance");
  let s = advance(null, snap(M(10), range(0, 10)), cfg);
  // 4 minutes 59 after the last minute ended: not yet.
  s = advance(s, snap(M(11) + 299, range(0, 10)), cfg);
  assert.equal(s.start, M(0));
  // 5 minutes: a break, still going.
  s = advance(s, snap(M(16), range(0, 10)), cfg);
  assert.equal(s.start, null);
  assert.deepEqual(plain(s.breaks), [{ at: M(11), end: null }]);
  // Read again while away: still the one break.
  s = advance(s, snap(M(25), range(0, 10)), cfg);
  assert.equal(s.breaks.length, 1);
  // Back at minute 40: it ends there and a stretch starts.
  s = advance(s, snap(M(41), [...range(0, 10), M(40), M(41)]), cfg);
  assert.deepEqual(plain(s.breaks), [{ at: M(11), end: M(40) }]);
  assert.equal(s.start, M(40));
  // The break length follows the option: with 15 minutes, a 10-minute pause is not one.
  const long = { ...cfg, pause: 15 };
  let t = advance(null, snap(M(10), range(0, 10)), long);
  t = advance(t, snap(M(25), [...range(0, 10), ...range(21, 25)]), long);
  assert.equal(t.start, M(0));
  assert.equal(t.breaks.length, 0);
});

test("Breaks: hours the page did not see are read from quarters: an empty quarter is a break, quarters with keys are not", () => {
  const { run } = load(FILES);
  const advance = run("advance");
  const s0 = advance(null, snap(M(10), range(0, 10)), cfg);
  // Read again 3 hours later: quarters at 15–30 and 60–75 had keys, 30–60 none; typing the last hour.
  const now = M(190);
  const slots = [[M(0), 40], [M(15), 30], [M(60), 20], [M(75), 25], [M(90), 30], [M(105), 30], [M(120), 30]];
  const s = advance(s0, snap(now, range(131, 190), { slots }), cfg);
  // The stretch went on into the quarter at 15 (it began at 0), broke at 30 to 60, and from 60 on
  // the quarters join up with the minutes.
  assert.deepEqual(plain(s.breaks), [{ at: M(30), end: M(60) }]);
  assert.equal(s.start, M(60));
  // A day the source does not reach back to (`last` before its quarters) is a break.
  const old = { ...plain(s0), last: M(-2000), start: M(-2100) };
  const t = advance(old, snap(M(10), range(0, 10)), cfg);
  assert.deepEqual(plain(t.breaks), [{ at: M(-2000), end: M(0) }]);
  assert.equal(t.start, M(0));
});

test("Breaks: a failed reading, or none, changes nothing; odd stored values are read safely", () => {
  const { run } = load(FILES);
  const advance = run("advance");
  const s0 = advance(null, snap(M(10), range(0, 10)), cfg);
  assert.ok(run("same")(advance(s0, snap(M(30), [], { error: "Raw Input refused" }), cfg), s0));
  assert.ok(run("same")(advance(s0, null, cfg), s0));
  const odd = advance({ start: "x", breaks: "no", last: undefined }, snap(M(10), range(5, 10)), cfg);
  assert.equal(odd.start, M(5));
  assert.deepEqual(plain(odd.breaks), []);
  // Options out of range are held to the manifest's.
  assert.equal(run("workOf")({ work: 5000 }), 180 * 60);
  assert.equal(run("workOf")({ work: "abc" }), 50 * 60);
  assert.equal(run("pauseOf")({ pause: 0 }), 5 * 60);
  assert.equal(run("pauseOf")({ pause: 1 }), 2 * 60);
});

test("Breaks: the reminder to stand up goes out once a stretch, again after a Snooze, and a break starts over", () => {
  const { run } = load(FILES);
  const step = run("stepOf");
  let s = run("advance")(null, snap(M(0), [M(0)]), cfg);
  let r = step(s, snap(M(49), range(0, 49)), cfg);
  assert.equal(r.said, null);
  assert.equal(run("standAt")(r.s, cfg), M(50));
  r = step(r.s, snap(M(50), range(0, 50)), cfg);
  assert.equal(r.said, "stand");
  assert.equal(r.s.told, M(50));
  assert.equal(run("standAt")(r.s, cfg), null);
  r = step(r.s, snap(M(55), range(0, 55)), cfg);
  assert.equal(r.said, null, "once a stretch");
  // Snooze: 10 minutes from the click.
  s = run("snoozed")(r.s, M(56), cfg);
  assert.equal(s.snooze, M(66));
  r = step(s, snap(M(65), range(0, 65)), cfg);
  assert.equal(r.said, null);
  r = step(r.s, snap(M(66), range(0, 66)), cfg);
  assert.equal(r.said, "stand");
  assert.equal(r.s.snooze, 0);
  // A Snooze before it is due never brings it sooner.
  const early = run("snoozed")(run("advance")(null, snap(M(10), range(0, 10)), cfg), M(10), cfg);
  assert.equal(early.snooze, M(50));
  // Took a break: the stretch ends now, the next key starts one with its own reminder.
  s = run("tookBreak")(r.s, M(70));
  assert.equal(s.start, null);
  assert.deepEqual(plain(s.breaks.at(-1)), { at: M(70), end: null, by: "you" });
  r = step(s, snap(M(72), [...range(0, 70), M(71), M(72)]), cfg);
  assert.equal(r.s.start, M(71));
  assert.deepEqual(plain(r.s.breaks.at(-1)), { at: M(70), end: M(71), by: "you" });
  assert.equal(run("standAt")(r.s, cfg), M(121));
  // Took a break while on one does nothing.
  const onBreak = run("advance")(null, snap(M(20), range(0, 10)), cfg);
  assert.ok(run("same")(run("tookBreak")(onBreak, M(20)), onBreak));
});

test("Breaks: with eyes on, a rest every 20 minutes of a stretch; standing up rests them too", () => {
  const { run } = load(FILES);
  const eyes = { ...cfg, eyes: true, work: 50 };
  const step = run("stepOf");
  let r = step(null, snap(M(0), [M(0)]), eyes);
  assert.equal(run("eyesAt")(r.s, eyes), M(20));
  r = step(r.s, snap(M(20), range(0, 20)), eyes);
  assert.equal(r.said, "eyes");
  r = step(r.s, snap(M(21), range(0, 21)), eyes);
  assert.equal(r.said, null);
  assert.equal(run("nextAt")(r.s, eyes), M(40));
  r = step(r.s, snap(M(40), range(0, 40)), eyes);
  assert.equal(r.said, "eyes");
  // At 50 the stand-up reminder is due; at 60 the eyes would be: standing up moved them to 70.
  r = step(r.s, snap(M(50), range(0, 50)), eyes);
  assert.equal(r.said, "stand");
  assert.equal(run("eyesAt")(r.s, eyes), M(70));
  // Off: none.
  assert.equal(run("eyesAt")(r.s, cfg), null);
});

test("Breaks: what the card shows: waiting, at work, paused, due, on a break, with today's breaks in the user's time zone", () => {
  const { run } = load(FILES);
  const view = run("view");
  assert.equal(view(null, M(0), cfg, "UTC").phase, "idle");
  let s = run("advance")(null, snap(M(30), range(0, 30)), cfg);
  let v = view(s, M(30), cfg, "UTC");
  assert.equal(v.phase, "work");
  assert.equal(v.secs, 30 * 60);
  assert.equal(Math.round(v.pct), 60);
  assert.equal(v.stand, M(50));
  // Three minutes since the last key: paused, not yet a break.
  v = view(s, M(34), cfg, "UTC");
  assert.equal(v.phase, "paused");
  // Five: a break, shown before a reading has written it.
  v = view(s, M(36), cfg, "UTC");
  assert.equal(v.phase, "break");
  assert.equal(v.secs, 5 * 60);
  assert.equal(v.todays.length, 1);
  // Past the time to stand up.
  s = run("advance")(null, snap(M(55), range(0, 55)), cfg);
  v = view(s, M(55), cfg, "UTC");
  assert.equal(v.phase, "due");
  assert.equal(v.pct, 100);
  // Today is the user's day: 23:50 in Hà Nội (UTC+7) is 16:50 UTC; a break at 17:05 UTC is tomorrow there.
  const ev = Date.UTC(2026, 10, 9, 16, 50) / 1000;
  const hn = { ...run("fresh")(), start: ev + 1200, last: ev + 1440, breaks: [{ at: ev - 3600, end: ev - 3000 }, { at: ev + 900, end: ev + 1200 }] };
  assert.equal(view(hn, ev + 1500, cfg, "Asia/Ho_Chi_Minh").todays.length, 1);
  assert.equal(view(hn, ev + 1500, cfg, "UTC").todays.length, 2);
  assert.equal(view(hn, ev + 1500, cfg, "UTC").rested, 900);
});

test("Breaks: the glance says the minutes since the last break, warns once it is time, and fits four characters", () => {
  const { run } = load(FILES);
  const glance = run("glanceOf");
  let s = run("advance")(null, snap(M(38), range(0, 38)), cfg);
  let g = plain(glance(s, M(38), cfg));
  assert.equal(g.text, "38m");
  assert.equal(g.level, "ok");
  assert.equal(g.progress, 76);
  assert.match(g.sub, /since a break\nStand up at/);
  s = run("advance")(null, snap(M(59), range(0, 59)), cfg);
  g = plain(glance(s, M(59), cfg));
  assert.equal(g.level, "warn");
  assert.equal(g.progress, 100);
  assert.match(g.sub, /Time to stand up\n9 min over/);
  g = plain(glance(run("snoozed")(s, M(59), cfg), M(59), cfg));
  assert.match(g.sub, /Snoozed until/);
  g = plain(glance(s, M(70), cfg));
  assert.equal(g.emoji, "☕");
  assert.equal(g.text, "10m");
  assert.equal(plain(glance(null, M(0), cfg)).text, "–");
  const short = run("short");
  assert.equal(short(65 * 60), "1h05");
  assert.equal(short(9 * 3600 + 59 * 60), "9h59");
  assert.equal(short(12 * 3600), "12h");
  assert.equal(short(300 * 3600), "99h");
  for (const t of ["38m", "1h05", "12h"]) assert.ok(t.length <= 4);
  assert.equal(run("dur")(3600), "1 h");
  assert.equal(run("dur")(3900), "1 h 5 min");
});

test("Breaks: sessions compare equal whatever order the host keeps their fields in", () => {
  const { run } = load(FILES);
  const same = run("same");
  const a = { start: 1, last: 2, told: 0, snooze: 0, eyes: 1, breaks: [{ at: 0, end: 1 }] };
  const b = { breaks: [{ end: 1, at: 0 }], eyes: 1, last: 2, snooze: 0, start: 1, told: 0 };
  assert.ok(same(a, b));
  assert.ok(!same(a, { ...b, last: 3 }));
  assert.ok(!same(a, { ...b, breaks: [{ at: 0, end: null }] }));
  assert.ok(same(null, { start: null, last: null, breaks: [] }));
});

/** A state handle as the SDK gives it: `update` runs on the newest value and writes it. */
function handle(value) {
  const h = { value, writes: 0 };
  h.update = async (fn) => {
    h.value = JSON.parse(JSON.stringify(fn(JSON.parse(JSON.stringify(h.value)))));
    h.writes++;
  };
  return h;
}

test("Breaks: each reading writes only when the session changed, says a reminder once, and sets the alarm for the next", async () => {
  const { run, calls } = load(FILES);
  const take = run("take");
  const h = handle(null);
  await take(snap(M(10), range(0, 10)), cfg, h);
  assert.equal(h.writes, 1);
  // The readings a second while typing within the same minute: no write.
  await take(snap(M(10) + 20, range(0, 10)), cfg, h);
  await take(snap(M(10) + 40, range(0, 10)), cfg, h);
  assert.equal(h.writes, 1);
  // The alarm wakes the page when the reminder is due, without a notification of its own.
  assert.deepEqual(calls.alarm.at(-1), ["set", "check", M(50) * 1000]);
  await take(snap(M(50), range(0, 50)), cfg, h);
  assert.equal(calls.notify.length, 1);
  assert.equal(calls.notify[0][0], "Time to stand up");
  assert.match(calls.notify[0][1], /^50 min at the keyboard/);
  await take(snap(M(50) + 30, range(0, 50)), cfg, h);
  assert.equal(calls.notify.length, 1, "once");
  // Nothing left to remind of: the alarm is cancelled.
  assert.deepEqual(calls.alarm.at(-1), ["cancel", "check"]);
  // Notifications off: marked said, not shown, no alarm.
  const off = handle(null);
  await take(snap(M(10), range(0, 10)), { ...cfg, notify: false }, off);
  await take(snap(M(50), range(0, 50)), { ...cfg, notify: false }, off);
  assert.equal(calls.notify.length, 1);
  assert.ok(off.value.told);
  // A failed reading writes nothing.
  const before = off.writes;
  await take(snap(M(60), [], { error: "x" }), cfg, off);
  assert.equal(off.writes, before);
});

test("Breaks: the alarm reads the keys itself, and a break it finds means no reminder", async () => {
  let reading = null;
  const { def, calls } = load(FILES, { host: { keys: async () => reading } });
  const h = handle(null);
  const state = { session: h };
  // Typing 0–20, then away: the alarm at 50 finds a break, not a stretch.
  h.value = plain(load(FILES).run("advance")(null, snap(M(20), range(0, 20)), cfg));
  reading = snap(M(50), range(0, 20));
  await def.onAlarm({ name: "check", runner: true, config: cfg, state });
  assert.equal(calls.notify.length, 0);
  assert.equal(h.value.start, null);
  assert.equal(h.value.breaks.length, 1);
  // Not the runner, or another alarm: nothing.
  await def.onAlarm({ name: "check", runner: false, config: cfg, state });
  await def.onAlarm({ name: "other", runner: true, config: cfg, state });
  // Still typing at 50: the reminder.
  h.value = plain(load(FILES).run("advance")(null, snap(M(20), range(0, 20)), cfg));
  reading = snap(M(50), range(0, 50), { slots: [] });
  // The minutes of the last hour reach back to minute -9: the stretch began at 0.
  await def.onAlarm({ name: "check", runner: true, config: cfg, state });
  assert.equal(calls.notify.length, 1);
});

test("Breaks: the manifest declares keys, storage, notify and label, the session state, and translated actions", () => {
  const m = JSON.parse(read("../../plugins/glyx.breaks/manifest.json"));
  assert.equal(m.id, "glyx.breaks");
  assert.equal(m.apiVersion, 2);
  assert.deepEqual(m.permissions, { keys: true, storage: true, notify: true, label: true });
  assert.deepEqual(m.state.session, { scope: "widget", kind: "state", label: m.state.session.label });
  for (const a of Object.values(m.actions)) assert.ok(a.label.en && a.label.vi);
  for (const c of Object.values(m.config)) assert.ok(c.label.en && c.label.vi);
  assert.ok(m.size.shapes.includes(m.size.default));
  // Every key the page uses has both languages.
  const { run } = load(FILES);
  for (const [k, v] of Object.entries(plain(run("STR")))) assert.ok(v.en && v.vi, k);
});
