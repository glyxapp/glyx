// node --test test/sdk/glyx.countdown.test.mjs
// Countdown (plugins/glyx.countdown): reading a date line, the next occurrence of every kind
// (solar and lunar, yearly, monthly, weekly, daily, with and without a time), how long until it,
// the reminders set ahead, and the glance. The page runs in a bare VM with sdk/lunar.js, as
// test/sdk/glyx.bank-rates.test.mjs runs its page.
import test from "node:test";
// Loose asserts: values made inside the VM have its prototypes, which strict ones compare.
import assert from "node:assert";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { hostHelpers } from "../support/host-helpers.mjs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const manifest = JSON.parse(read("../../plugins/glyx.countdown/manifest.json"));

function node() {
  const n = {
    dataset: {}, style: { setProperty() {} }, children: [], hidden: false, textContent: "",
    classList: { toggle() {}, add() {}, remove() {} }, firstElementChild: null,
    addEventListener() {}, append() {}, replaceChildren() {}, setAttribute() {},
  };
  n.firstElementChild = { style: {} };
  return n;
}

function load({ locale = "en", events = [], remindAt = "08:00" } = {}) {
  let def;
  const alarms = new Map();
  const nodes = new Map();
  const win = {
    URL, Intl, console,
    document: {
      getElementById: (id) => nodes.get(id) || (nodes.set(id, node()), nodes.get(id)),
      createElement: node, querySelectorAll: () => [],
    },
    host: {
      widget: (d) => ((def = d), {}),
      t: (s) => (typeof s === "string" ? s : s[locale] ?? s.en), locale: locale === "vi" ? "vi-VN" : "en-US", timeZone: "Asia/Ho_Chi_Minh", mode: "card",
      setHeader() {},
      supports: () => true,
      alarm: {
        set: async (name, at, n) => void alarms.set(name, { at, ...n }),
        cancel: async (name) => alarms.delete(name),
      },
    },
  };
  win.window = win;
  vm.createContext(hostHelpers(win));
  for (const f of ["../../sdk/lunar.js", "../../plugins/glyx.countdown/main.js"]) vm.runInContext(read(f), win);
  const run = (code) => vm.runInContext(code, win);
  run(`cfg = Object.assign(cfg, ${JSON.stringify({ events, remindAt })})`);
  return { def, run, alarms, nodes, win };
}

/** A wall time in the VM, and its parts back as "YYYY-MM-DD HH:MM". */
const at = (run, y, mo, d, h = 0, mi = 0) => run(`new Date(${y}, ${mo - 1}, ${d}, ${h}, ${mi})`);
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;

test("countdown: the manifest: a clock widget with reminders, its presets' dates all read", () => {
  assert.equal(manifest.id, "glyx.countdown");
  assert.deepEqual(manifest.permissions, { notify: true, label: true });
  assert.equal(manifest.size.default, "6x4");
  const { run } = load();
  const parse = run("parse");
  for (const p of manifest.presets) for (const e of p.config.events) assert.ok(parse(e.date), `${p.name.en}: ${e.date}`);
  for (const e of manifest.config.events.default) assert.ok(parse(e.date), e.date);
  // The page loads the lunar calendar from the SDK before its own code.
  const html = read("../../plugins/glyx.countdown/index.html");
  assert.deepEqual([...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]), ["/_sdk/glyx-sdk.js", "/_sdk/lunar.js", "main.js"]);
});

test("countdown: a date line: every kind, Vietnamese weekdays, and what is not a date", () => {
  const { run } = load();
  const parse = (s) => {
    const p = run("parse")(s);
    return p && JSON.parse(JSON.stringify({ ...p, days: p.days ? [...p.days].sort() : undefined }));
  };
  assert.deepEqual(parse("2027-06-11"), { kind: "once", year: 2027, month: 6, day: 11, at: null });
  assert.deepEqual(parse("2026-12-31 23:59"), { kind: "once", year: 2026, month: 12, day: 31, at: 23 * 60 + 59 });
  assert.deepEqual(parse("12-24"), { kind: "yearly", month: 12, day: 24, at: null });
  assert.deepEqual(parse("L 03-10"), { kind: "lunar", year: null, month: 3, day: 10, at: null });
  assert.deepEqual(parse("âm 2027-01-01"), { kind: "lunar", year: 2027, month: 1, day: 1, at: null });
  assert.deepEqual(parse("L *-15"), { kind: "lunarMonthly", day: 15, at: null });
  assert.deepEqual(parse("*-05 09:00"), { kind: "monthly", day: 5, at: 540 });
  assert.deepEqual(parse("17:30"), { kind: "daily", at: 1050 });
  assert.deepEqual(parse("mon-fri 17:30"), { kind: "weekly", days: [1, 2, 3, 4, 5], at: 1050 });
  assert.deepEqual(parse("T2 - T6 17:30"), { kind: "weekly", days: [1, 2, 3, 4, 5], at: 1050 });
  assert.deepEqual(parse("fri-mon"), { kind: "weekly", days: [0, 1, 5, 6], at: null });
  assert.deepEqual(parse("CN"), { kind: "weekly", days: [0], at: null });
  for (const bad of ["", null, "tomorrow", "13-01", "L 01-31", "25:00", "2026-12-31 24:10", "L 2027-*-15", "*-32"]) assert.equal(run("parse")(bad), null, String(bad));
});

test("countdown: the next time each kind comes, from Friday 27 November 2026 at 18:00", () => {
  const { run } = load();
  const next = (s, now = at(run, 2026, 11, 27, 18)) => {
    const o = run("next")(run("parse")(s), now);
    return o && iso(o.at);
  };
  // Tết Đinh Mùi.
  assert.equal(next("L 01-01"), "2027-02-06 00:00");
  assert.equal(next("12-24"), "2026-12-24 00:00");
  // Today, a whole day, still counts while it lasts; a time today that went by is tomorrow's.
  assert.equal(next("11-27"), "2026-11-27 00:00");
  assert.equal(next("17:30"), "2026-11-28 17:30");
  assert.equal(next("19:00"), "2026-11-27 19:00");
  // Friday evening: the work day's end is Monday's.
  assert.equal(next("mon-fri 17:30"), "2026-11-30 17:30");
  assert.equal(next("sat"), "2026-11-28 00:00");
  // The 31st of a 30-day month is its last day.
  assert.equal(next("*-31"), "2026-11-30 00:00");
  assert.equal(next("*-05"), "2026-12-05 00:00");
  // Once, gone by: never again.
  assert.equal(next("2026-01-01"), null);
  // 29 February: years away.
  assert.equal(next("02-29"), "2028-02-29 00:00");
  // The next rằm is a lunar 15th, within a lunar month.
  const r = run("next")(run("parse")("L *-15"), at(run, 2026, 11, 27, 18));
  const l = run("lunarOf")(r.day);
  assert.equal(l.day, 15);
  assert.ok(r.day - at(run, 2026, 11, 27) < 31 * 86400000);
});

test("countdown: how long until it: days, hours and minutes, minutes and seconds, today", () => {
  const { run } = load();
  const left = (s, now) => {
    const p = run("parse")(s);
    const o = { p, ...run("next")(p, now) };
    return JSON.parse(JSON.stringify(run("left")(o, now)));
  };
  const now = at(run, 2026, 11, 27, 18);
  assert.deepEqual(left("12-24", now), { parts: [[27, "days"]] });
  assert.deepEqual(left("11-28", now), { parts: [[1, "day"]] });
  assert.deepEqual(left("11-27", now), { today: true });
  assert.deepEqual(left("2026-11-29 20:30", now), { parts: [[2, "days"], [2, "h"]] });
  assert.deepEqual(left("19:15", now), { parts: [[1, "h"], [15, "min"]] });
  assert.deepEqual(left("18:20", run("new Date(2026, 10, 27, 18, 0, 30)")), { parts: [[19, "min"], [30, "s"]] });
  // The short form beside a row.
  const short = (s) => {
    const p = run("parse")(s);
    return run("short")({ p, ...run("next")(p, now) }, now);
  };
  assert.equal(short("12-24"), "in 27 days");
  assert.equal(short("11-28"), "tomorrow");
  assert.equal(short("19:15"), "in 1h 15m");
});

test("countdown: the dates nearest first, a date that is not one left out and said", () => {
  const { run, nodes } = load({ events: [{ date: "12-24", label: "Noel" }, { date: "nonsense" }, { date: "11-30", label: "Soon" }, { date: "2020-01-01", label: "Gone" }] });
  const list = run("occurrences")(at(run, 2026, 11, 27, 18));
  assert.deepEqual([...list].map((o) => o.label), ["Soon", "Noel"]);
  run("draw")(at(run, 2026, 11, 27, 18));
  assert.equal(nodes.get("name").textContent, "Soon");
  assert.equal(nodes.get("foot").textContent, "Not a date: nonsense");
});

test("countdown: reminders: days before at the reminder time, the next one's when it went by, none without remind", () => {
  const { run } = load({
    remindAt: "07:30",
    events: [
      { date: "12-02", label: "Exam", remind: 3 },
      { date: "11-28", label: "Late", remind: 3 },
      { date: "12-01 20:00", label: "Party", remind: 0 },
      { date: "12-10", label: "Nothing" },
      { date: "12-11", label: "Empty", remind: "" },
    ],
  });
  const r = [...run("reminders")(at(run, 2026, 11, 27, 18))].map((x) => [x.title, iso(x.at), x.body]);
  assert.deepEqual(r, [
    ["Exam", "2026-11-29 07:30", "In 3 days · Wed, Dec 2, 2026"],
    ["Party", "2026-12-01 20:00", "Today · Tue, Dec 1, 2026 · 20:00"],
    // Its reminder, on 25 November, went by: next year's.
    ["Late", "2027-11-25 07:30", "In 3 days · Sun, Nov 28, 2027"],
  ]);
});

test("countdown: alarms are set for the reminders and cancelled when they go", async () => {
  const t = load({ events: [{ date: "L 01-01", label: "Tết", remind: 7 }] });
  t.run("syncAlarms()");
  await new Promise((r) => setImmediate(r));
  assert.equal(t.alarms.size, 1);
  const a = t.alarms.get("r0");
  assert.equal(a.title, "Tết");
  assert.match(a.body, /^In 7 days · /);
  t.run(`cfg.events = []; syncAlarms()`);
  await new Promise((r) => setImmediate(r));
  assert.equal(t.alarms.size, 0);
});

test("countdown: Vietnamese: the date with its lunar day, the glance", () => {
  const { run } = load({ locale: "vi", events: [{ date: "L 01-01", label: "Tết" }] });
  const now = at(run, 2026, 11, 27, 18);
  const o = run("occurrences")(now)[0];
  assert.equal(run("whenText")(o), "Thứ Bảy, 6/2/2027 · 1/1 ÂL");
  const g = run("glanceOf")(now);
  assert.equal(g.text, "71");
  assert.equal(g.emoji, "⏳");
  assert.equal(g.sub, "Tết\ncòn 71 ngày");
  // A timed one under an hour away: minutes, "p" for phút.
  run(`cfg.events = [{ date: "18:40", label: "Về" }]`);
  assert.equal(run("glanceOf")(now).text, "40p");
});

test("countdown: the two dates it starts with are named in the UI's language; a name typed stays", () => {
  const names = (locale, events = manifest.config.events.default) => {
    const { run } = load({ locale, events });
    return [...run("occurrences")(at(run, 2026, 12, 22))].map((o) => o.label);
  };
  assert.ok(manifest.config.events.default.every((e) => !e.label), "the default carries no name of one language");
  assert.deepEqual(names("en"), ["New Year", "Lunar New Year (Tết)"]);
  assert.deepEqual(names("vi"), ["Năm mới", "Tết Nguyên Đán"]);
  // Another date with no name is shown as typed; a lunar date of one year is not Tết every year.
  assert.deepEqual(names("en", [{ date: "12-24" }, { date: "01-01", label: "Mẹ về" }, { date: "L 2027-01-01" }]), ["12-24", "Mẹ về", "L 2027-01-01"]);
});

test("countdown: a reminder over a year ahead waits; one refused is tried again; the slots move on while the card is unseen", async () => {
  // 15 June 2028 with a week's notice is 560 days from 27 November 2026: the host keeps no alarm that far.
  const far = load({ events: [{ date: "2028-06-15", label: "Far", remind: 7 }, { date: "12-02", label: "Exam", remind: 3 }] });
  const titles = (t, y, mo, d) => [...t.run("reminders")(at(t.run, y, mo, d, 18))].map((x) => x.title);
  assert.deepEqual(titles(far, 2026, 11, 27), ["Exam"]);
  assert.deepEqual(titles(far, 2027, 6, 20), ["Exam", "Far"], "set once it is within a year");

  // The host refuses one: it is asked again at the next look, and the others were set meanwhile.
  const t = load({ events: [{ date: "12-02", label: "Exam", remind: 3 }, { date: "mon-fri 17:30", label: "Home", remind: 0 }] });
  const set = t.win.host.alarm.set;
  let refuse = true;
  const asked = [];
  t.win.host.alarm.set = async (name, when, n) => {
    asked.push(n.title);
    if (n.title === "Home" && refuse) throw Object.assign(new Error("no"), { code: "BAD_ARGS" });
    return set(name, when, n);
  };
  t.run("syncAlarms()");
  await new Promise((r) => setImmediate(r));
  assert.deepEqual([...t.alarms.values()].map((a) => a.title), ["Exam"]);
  refuse = false;
  t.run("syncAlarms()");
  await new Promise((r) => setImmediate(r));
  assert.deepEqual([...t.alarms.values()].map((a) => a.title).sort(), ["Exam", "Home"]);
  assert.deepEqual(asked.filter((x) => x === "Exam").length, 1, "one already set is not set again");

  // Unseen (Glyx in the tray), the widget's runner sets the next ones as time goes and as one rings.
  const u = load({ events: [{ date: "12-02", label: "Exam", remind: 3 }] });
  u.def.onTick({ config: {}, runner: false });
  await new Promise((r) => setImmediate(r));
  assert.equal(u.alarms.size, 0, "a page that is not the runner sets nothing");
  u.def.onTick({ config: {}, runner: true });
  await new Promise((r) => setImmediate(r));
  assert.equal(u.alarms.size, 1);
  u.run("cfg.events = []");
  u.def.onAlarm({ config: {}, runner: true });
  await new Promise((r) => setImmediate(r));
  assert.equal(u.alarms.size, 0);
});
