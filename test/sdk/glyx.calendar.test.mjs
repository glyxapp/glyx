// node --test test/sdk/glyx.calendar.test.mjs
// Calendar (plugins/glyx.calendar) as the Lịch âm mini app: its page (lunar.js, screen.js, main.js)
// runs in a bare VM with a host that records what it is asked, its clock pinned at 2026-11-10 in
// Hà Nội. The screen's pure parts are called through LunarScreen: the converter both ways (leap
// months, the 29-day month), the month's cells and solar terms, the holidays beside your own dates,
// the dates it saves and the keys; then the screen drawn in a panel, without the card's code.
import test from "node:test";
// Loose asserts: values made inside the VM have its prototypes, which strict ones compare.
import assert from "node:assert";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { hostHelpers } from "../support/host-helpers.mjs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const DIR = "../../plugins/glyx.calendar/";
const manifest = JSON.parse(read(`${DIR}manifest.json`));

/** A small DOM: elements keep their children and text, and count what is redrawn. */
function makeDocument() {
  const byId = new Map();
  const asked = [];
  const doc = { activeElement: null };
  class Node {
    constructor(tag) {
      this.tagName = String(tag).toUpperCase();
      this.children = [];
      this.dataset = {};
      this.attrs = {};
      this.listeners = {};
      this.style = { setProperty() {}, removeProperty() {} };
      this.className = "";
      this.own = "";
      this.redrawn = 0;
      this.hidden = false;
      this.value = "";
      const self = this;
      this.classList = {
        toggle(c, on) {
          const has = self.className.split(" ").includes(c);
          if (on ?? !has) this.add(c);
          else this.remove(c);
        },
        add(c) {
          if (!self.className.split(" ").includes(c)) self.className = `${self.className} ${c}`.trim();
        },
        remove(c) {
          self.className = self.className.split(" ").filter((x) => x && x !== c).join(" ");
        },
        contains: (c) => self.className.split(" ").includes(c),
      };
    }
    get firstChild() {
      return this.children[0] ?? null;
    }
    get textContent() {
      return this.own + this.children.map((c) => c.textContent).join("");
    }
    set textContent(v) {
      this.own = String(v ?? "");
      this.children = [];
    }
    kids(list) {
      return list.map((k) => (typeof k === "string" ? Object.assign(new Node("#text"), { own: k }) : k));
    }
    append(...k) {
      this.children.push(...this.kids(k));
    }
    replaceChildren(...k) {
      this.redrawn++;
      this.own = "";
      this.children = this.kids(k);
    }
    setAttribute(k, v) {
      this.attrs[k] = String(v);
    }
    getAttribute(k) {
      return this.attrs[k] ?? null;
    }
    removeAttribute(k) {
      delete this.attrs[k];
    }
    toggleAttribute(k, on) {
      if (on) this.attrs[k] = "";
      else delete this.attrs[k];
    }
    hasAttribute(k) {
      return k in this.attrs;
    }
    addEventListener(type, fn) {
      (this.listeners[type] ||= []).push(fn);
    }
    /** Every descendant, depth first. */
    all() {
      return this.children.flatMap((c) => [c, ...c.all()]);
    }
    querySelectorAll() {
      return [];
    }
    querySelector() {
      return null;
    }
    contains(n) {
      return n === this || this.all().includes(n);
    }
    closest() {
      return null;
    }
    focus() {
      doc.activeElement = this;
    }
    remove() {}
    observe() {}
    getBoundingClientRect() {
      return { width: 0, height: 0, top: 0, bottom: 0 };
    }
  }
  Object.assign(doc, {
    getElementById(id) {
      asked.push(id);
      if (!byId.has(id)) byId.set(id, Object.assign(new Node("div"), { id }));
      return byId.get(id);
    },
    createElement: (t) => new Node(t),
    createElementNS: (_, t) => new Node(t),
    querySelectorAll: () => [],
    querySelector: () => null,
    addEventListener(type, fn) {
      (doc.listeners[type] ||= []).push(fn);
    },
    listeners: {},
    body: new Node("body"),
    documentElement: new Node("html"),
    head: new Node("head"),
  });
  return { doc, byId, asked };
}

/**
 * The page in `mode` ("card" or "panel"), its clock at `now` (an ISO instant), the options
 * `config`: the widget definition, the host's records and run() into the page's scope.
 */
function load({ mode = "card", locale = "en-US", now = "2026-11-10T03:30:00Z", route = null, surface = null, variant = "month", patchList = true } = {}) {
  const clock = { now: Date.parse(now) };
  class FakeDate extends Date {
    constructor(...a) {
      super(...(a.length ? a : [clock.now]));
    }
    static now() {
      return clock.now;
    }
  }
  const { doc, byId, asked } = makeDocument();
  const rec = { updates: [], invalidated: 0, patches: [], toasts: [], closed: 0, timers: [], commands: {} };
  let def;
  const host = {
    mode, surface, route, variant, locale, timeZone: "Asia/Ho_Chi_Minh", size: {},
    t: (s) => (typeof s === "string" ? s : s[locale.slice(0, 2)] ?? s.en),
    widget: (d) => ((def = d), { invalidate: () => rec.invalidated++ }),
    actions: { on() {}, update: (id, v) => rec.updates.push([id, v]) },
    onSize() {}, setHeader() {}, log() {},
    supports: (f) => (f === "config.patch.list" ? patchList : true),
    toast: (text, opts) => (rec.toasts.push([text, opts ?? null]), Promise.resolve(false)),
    config: { patch: (p) => (rec.patches.push(JSON.parse(JSON.stringify(p))), Promise.resolve()) },
    commands: { on: (id, cb) => (rec.commands[id] = cb) },
    closePanel: () => rec.closed++,
    openPanel() {},
  };
  // Timers are recorded, not run: a test fires one by hand.
  const setTimeout = (fn, ms) => rec.timers.push({ fn, ms, live: true });
  const clearTimeout = (id) => rec.timers[id - 1] && (rec.timers[id - 1].live = false);
  const win = { URL, Intl, console, Promise, Map, Set, Date: FakeDate, document: doc, host, setTimeout, clearTimeout, addEventListener() {} };
  win.window = win;
  win.globalThis = win;
  vm.createContext(hostHelpers(win));
  for (const f of ["../../sdk/lunar.js", `${DIR}screen.js`, `${DIR}main.js`]) vm.runInContext(read(f), win, { filename: f.split("/").pop() });
  const run = (code) => vm.runInContext(code, win);
  const askedAtLoad = asked.length;
  return { def, host, rec, run, win, clock, byId, asked, askedAtLoad, doc, S: run("LunarScreen"), key: run("key") };
}

const PRESET = manifest.presets[0].config.events;
const plain = (v) => JSON.parse(JSON.stringify(v));

test("Calendar: the manifest makes it the Lịch âm app, a widget and a screen", () => {
  assert.equal(manifest.apiVersion, 3);
  assert.equal(manifest.version, "0.5.0");
  assert.deepEqual(manifest.contributes.apps, [{ id: "lunar", name: { en: "Lunar calendar", vi: "Lịch âm" }, widget: {}, screen: { entry: "index.html", route: "month", surfaces: ["page", "window"] } }]);
  // "Add a date", which takes text, so another package may run it too (host.commands.run).
  assert.deepEqual(manifest.contributes.commands.map((c) => [c.id, c.label.en, !!c.input]), [["add", "Add date", true]]);
  // As plugins.rs checks it: a-z, 0-9 and -, at most 32; the name in both languages (the shell
  // shows the one of the UI language).
  assert.match(manifest.contributes.apps[0].id, /^[a-z0-9-]{1,32}$/);
  assert.deepEqual(Object.keys(manifest.contributes.apps[0].name), ["en", "vi"]);
  // The single-key shortcuts can be turned off (WCAG 2.1.4), from the screen itself: a quick option, on by default.
  assert.deepEqual([manifest.config.keys.type, manifest.config.keys.default, manifest.config.keys.quick], ["boolean", true, true]);
  // The screen adds and removes your dates one at a time.
  assert.equal(manifest.config.events.quick, true);
  assert.deepEqual(Object.keys(manifest.variants), ["month", "week", "day"]);
  // screen.js needs lunar.js, and main.js needs LunarScreen when it draws.
  const html = read(`${DIR}index.html`);
  const order = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(order, ["/_sdk/glyx-sdk.js", "/_sdk/lunar.js", "screen.js", "main.js"]);
  // Nothing in the screen is a part the SDK may switch off.
  const screen = html.slice(html.indexOf('<main id="screen"'), html.indexOf("</main>"));
  assert.doesNotMatch(screen, /data-part|data-min-|data-fit/);
});

test("Calendar: the screen's holidays are the Holidays (VN) preset's", () => {
  const { S } = load();
  assert.deepEqual(plain(S.HOLIDAYS), PRESET);
  assert.ok(Object.isFrozen(S.HOLIDAYS) && Object.isFrozen(S.HOLIDAYS[0]));
});

test("Calendar: lunar dates convert to the known days", () => {
  const { S, key } = load();
  const on = (d, m, y) => key(S.fromLunar(d, m, y).date);
  assert.equal(on(1, 1, 2026), "2026-02-17"); // Tết Bính Ngọ
  assert.equal(on(1, 1, 2025), "2025-01-29");
  assert.equal(on(1, 1, 2030), "2030-02-02"); // a day before China's
  assert.equal(on(10, 3, 2026), "2026-04-26"); // Giỗ Tổ
  assert.equal(on(15, 8, 2026), "2026-09-25"); // Trung thu
  assert.equal(on(23, 12, 2025), "2026-02-10"); // Ông Táo, the year before Tết
  const { l, names } = S.toLunar(new Date(2026, 10, 10));
  assert.deepEqual([l.day, l.month, l.year, l.leap], [2, 10, 2026, false]);
  assert.deepEqual([names.year, names.month, names.day, names.term], ["Bính Ngọ", "Kỷ Hợi", "Mậu Tý", "Lập đông"]);
  assert.deepEqual(names.goodHours.map((h) => h.name), ["Tý", "Sửu", "Mão", "Ngọ", "Thân", "Dậu"]);
  // The Vietnamese zodiac: Ngọ the horse, Hợi the pig, Tý the rat; Sửu the buffalo, Mão the cat.
  assert.deepEqual(names.animal, { year: "horse", month: "pig", day: "rat" });
  assert.deepEqual(names.goodHours.map((h) => h.animal), ["rat", "buffalo", "cat", "horse", "monkey", "rooster"]);
  // Twelve days in a row name every branch once, and each has its picture.
  const animals = new Set(Array.from({ length: 12 }, (_, i) => S.toLunar(new Date(2026, 10, 10 + i)).names.animal.day));
  assert.equal(animals.size, 12);
  for (const a of animals) assert.match(read(`../../plugins/glyx.calendar/zodiac/${a}.svg`), /^<svg /);
});

test("Calendar: leap months, and a round trip over every day of 2025", () => {
  const { S, key } = load();
  assert.deepEqual([2025, 2026, 2028, 2033].map(S.leapMonthOf), [6, 0, 5, 11]);
  const leap6 = S.fromLunar(1, 6, 2025, true);
  assert.equal(key(leap6.date), "2025-07-25");
  assert.equal(S.toLunar(leap6.date).l.leap, true);
  // The regular 6th month comes first.
  assert.ok(S.fromLunar(1, 6, 2025).date < leap6.date);
  assert.deepEqual(plain(S.fromLunar(1, 6, 2026, true)), { error: "noleap" });
  for (let d = new Date(2025, 0, 1); d.getFullYear() === 2025; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) {
    const { l } = S.toLunar(d);
    assert.equal(key(S.fromLunar(l.day, l.month, l.year, l.leap).date), key(d));
  }
});

test("Calendar: a 29-day lunar month has no 30th in the converter", () => {
  const { S } = load();
  const short = [];
  for (let m = 1; m <= 12; m++) if (S.monthLength(m, 2026) === 29) short.push(m);
  assert.deepEqual(short, [2, 4, 5, 7, 8, 12]);
  assert.deepEqual(plain(S.fromLunar(30, 2, 2026)), { error: "short" });
  assert.ok(S.fromLunar(30, 1, 2026).date);
  for (const bad of [[1, 1, 1799], [1, 13, 2026], [0, 1, 2026], [31, 1, 2026], [1.5, 1, 2026], [NaN, 1, 2026]]) {
    assert.deepEqual(plain(S.fromLunar(...bad)), { error: "range" }, String(bad));
  }
  // The last lunar days of 2199 fall in 2200, past what lunar.js is good for.
  assert.deepEqual(plain(S.fromLunar(29, 12, 2199)), { error: "range" });
});

test("Calendar: the last months of lunar 1799, in January 1800, convert back", () => {
  const { S, key } = load();
  const { l } = S.toLunar(new Date(1800, 0, 10));
  assert.equal(l.year, 1799);
  assert.equal(key(S.fromLunar(l.day, l.month, l.year, l.leap).date), "1800-01-10");
  // Its earlier days are in solar 1799, before the range.
  assert.deepEqual(plain(S.fromLunar(1, 1, 1799)), { error: "range" });
});

test("Calendar: a month is 6 weeks of days with their lunar dates and the solar terms that begin", () => {
  const { S, key } = load();
  const feb = S.monthCells(2026, 2, 1);
  assert.equal(feb.cells.length, 42);
  assert.equal(key(feb.cells[0].date), "2026-01-26");
  assert.equal(feb.cells[0].date.getDay(), 1);
  const at = (v, k) => v.cells.find((c) => c.k === k);
  assert.equal(at(feb, "2026-02-04").termStart, true);
  assert.equal(at(feb, "2026-02-04").names.term, "Lập xuân");
  assert.equal(at(feb, "2026-02-03").termStart, false);
  assert.equal(at(feb, "2026-01-26").out, true);
  assert.equal(at(feb, "2026-02-17").l.day, 1);
  const nov = S.monthCells(2026, 11, 1);
  assert.equal(at(nov, "2026-11-07").termStart, true);
  assert.equal(at(nov, "2026-11-07").names.term, "Lập đông");
  // The week from Sunday.
  assert.equal(S.monthCells(2026, 11, 0).cells[0].date.getDay(), 0);
  // Worked out once.
  assert.equal(S.monthCells(2026, 2, 1), feb);
});

test("Calendar: holidays show with no dates of yours, once when the preset is applied, yours removable", () => {
  const page = load();
  const { S, run } = page;
  const from = new Date(2026, 0, 1);
  const to = new Date(2027, 0, 1);
  run("cfg.events = []");
  let marks = S.dayMarks(from, to);
  assert.deepEqual(plain(marks.get("2026-02-17")), { hol: ["Tết Nguyên Đán"], mine: [] });
  assert.deepEqual(plain(marks.get("2026-02-10")), { hol: ["Ông Công ông Táo"], mine: [] });
  assert.deepEqual(plain(marks.get("2026-04-26")), { hol: ["Giỗ Tổ Hùng Vương"], mine: [] });
  assert.equal(marks.get("2026-02-18"), undefined);
  page.win.__events = [...PRESET, { date: "L 10-02", label: "Giỗ ông" }, { date: "02-17", label: "Sinh nhật" }, { date: "01-01", label: " tết dương lịch " }];
  run("cfg.events = __events");
  marks = S.dayMarks(from, to);
  // The preset's Tết is the holiday, once; a birthday on the same day is yours, at its place.
  assert.deepEqual(plain(marks.get("2026-02-17")), { hol: ["Tết Nguyên Đán"], mine: [{ label: "Sinh nhật", i: 11 }] });
  assert.deepEqual(plain(marks.get("2026-01-01")), { hol: ["Tết Dương lịch"], mine: [] });
  assert.deepEqual(plain(marks.get("2026-11-10")), { hol: [], mine: [{ label: "Giỗ ông", i: 10 }] });
});

test("Calendar: when a lunar day falls in the next years", () => {
  const { S, key } = load();
  const dates = S.nextYears(10, 3, 2026);
  assert.deepEqual(dates.map(key), ["2026-04-26", "2027-04-16", "2028-04-04"]);
  // A 30th falls on the 29th of a year whose month is short, as an anniversary does.
  assert.ok(S.nextYears(30, 2, 2026, 1)[0]);
  assert.equal(S.nextYears(1, 1, 2199, 3).length, 1);
});

test("Calendar: a day as one of your dates, in the card's grammar", () => {
  const { S, run, win } = load();
  const LUNAR = run("LUNAR");
  assert.deepEqual(plain(S.eventText(new Date(2026, 10, 10), "solar")), { text: "11-10", leapNote: false });
  assert.deepEqual(plain(S.eventText(new Date(2026, 10, 10), "lunar")), { text: "L 10-02", leapNote: false });
  assert.deepEqual(plain(S.eventText(new Date(2026, 10, 10), "once")), { text: "2026-11-10", leapNote: false });
  // A day of the leap 6th month of 2025 is kept in the regular 6th.
  assert.deepEqual(plain(S.eventText(new Date(2025, 6, 25), "lunar")), { text: "L 06-01", leapNote: true });
  assert.ok(LUNAR.test("L 10-02") && LUNAR.test("L 06-01"));
  // And main.js reads it back on the day (the regular month's, for the leap one).
  assert.equal(run("key")(run("datesIn")({ date: "L 10-02" }, new Date(2026, 0, 1), new Date(2027, 0, 1))[0]), "2026-11-10");
  // 29 February every year is there in leap years only, not on 1 March in the others.
  assert.deepEqual(plain(S.eventText(new Date(2028, 1, 29), "solar")), { text: "02-29", leapNote: false });
  const on = (date, y) => [...run("datesIn")({ date }, new Date(y, 0, 1), new Date(y + 1, 0, 1))].map((d) => run("key")(d));
  assert.deepEqual(on("02-29", 2027), []);
  assert.deepEqual(on("02-29", 2028), ["2028-02-29"]);
  assert.deepEqual(on("2027-02-29", 2027), []);
  assert.deepEqual(on("2027-02-28", 2027), ["2027-02-28"]);
  // The next 29 February is found however far: from March 2028 it is 2032, and 2104 after 2096.
  win.__events = [{ date: "02-29", label: "Leap" }];
  run("cfg.events = __events");
  const next = (y, m, d) => run("key")(run("occurrences")(new Date(y, m - 1, d))[0].date);
  assert.equal(next(2028, 3, 1), "2032-02-29");
  assert.equal(next(2096, 3, 1), "2104-02-29");
});

test("Calendar: the keys move a day, a week, a month or a year, within 1800–2199", () => {
  const { S, key } = load();
  const go = (d, k, shift) => key(S.step(d, k, shift));
  assert.equal(go(new Date(2026, 10, 30), "ArrowRight"), "2026-12-01");
  assert.equal(go(new Date(2026, 10, 3), "ArrowUp"), "2026-10-27");
  assert.equal(go(new Date(2026, 0, 31), "PageDown"), "2026-02-28");
  assert.equal(go(new Date(2026, 2, 31), "["), "2026-02-28");
  assert.equal(go(new Date(2024, 1, 29), "PageUp", true), "2023-02-28");
  assert.equal(go(new Date(2199, 11, 31), "ArrowRight"), "2199-12-31");
  assert.equal(go(new Date(1800, 0, 1), "PageUp", true), "1800-01-01");
  assert.equal(S.step(new Date(2026, 0, 1), "a"), null);
});

/** The page as the screen, drawn once (init), with Lunar.describe counted. */
function screen(opts = {}) {
  const page = load({ mode: "panel", surface: "page", route: { name: "month", params: null }, ...opts });
  page.run(`
    globalThis.__described = 0;
    const real = Lunar;
    Lunar = Object.freeze({ ...real, describe: (l) => (globalThis.__described++, real.describe(l)) });
  `);
  const config = { firstDay: "monday", weekNumbers: false, lunar: false, events: opts.events ?? [], upcoming: 3 };
  page.render = (changed) => page.def.render({ config, changed });
  page.described = () => page.run("__described");
  return page;
}

test("Calendar: in a panel the screen is drawn, and none of the card", () => {
  const page = screen();
  page.render(["init"]);
  const after = page.asked.slice(page.askedAtLoad);
  for (const id of ["title", "grid", "sday", "lday", "hs", "upcoming", "mtile", "marks", "prog"]) assert.ok(!after.includes(id), id);
  assert.ok(after.includes("sc-grid") && after.includes("sc-day"));
  assert.deepEqual(page.rec.updates, []);
  assert.equal(page.rec.invalidated, 0);
  // A month's cells and the term coming up from them: 43 describe() calls, no almanac of its own.
  assert.ok(page.described() <= 43, String(page.described()));
  assert.equal(page.byId.get("screen").attrs["aria-busy"], "false");
  assert.equal(page.key(page.S.view.sel), "2026-11-10");
  // 6 weeks and a row of names; the chosen day is today, and has the focus.
  const grid = page.byId.get("sc-grid");
  assert.equal(grid.children.length, 7);
  const cells = grid.all().filter((n) => n.dataset.k);
  assert.equal(cells.length, 42);
  const today = cells.find((n) => n.dataset.k === "2026-11-10");
  assert.match(today.className, /\btoday\b/);
  assert.match(today.className, /\bsel\b/);
  assert.equal(today.attrs["aria-current"], "date");
  assert.equal(today.tabIndex, 0);
  assert.equal(page.doc.activeElement, today);
  assert.equal(cells.filter((n) => n.tabIndex === 0).length, 1);
  assert.match(page.byId.get("sc-mon").textContent, /November 2026/);
  assert.equal(page.byId.get("sc-sub").textContent, "Lunar months 9 – 10 · Bính Ngọ");
  // The day pane: the lunar day with its names and good hours.
  const day = page.byId.get("sc-day").textContent;
  for (const s of ["Mậu Tý", "Kỷ Hợi", "Bính Ngọ", "Lập đông", "Thân", "full month (30 days)"]) assert.ok(day.includes(s), s);

  // A minute later, the same day and two-hour period: nothing is drawn, nothing worked out.
  const drawn = grid.redrawn;
  const before = page.described();
  page.clock.now += 60_000;
  page.render(["now"]);
  page.render(["size"]);
  page.render(["theme", "resume"]);
  assert.equal(grid.redrawn, drawn);
  assert.equal(page.described(), before);
  // The next two-hour period redraws today's good hours only.
  const hs = page.byId.get("sc-day").all().find((n) => n.className === "sc-hs");
  const chips = hs.redrawn;
  page.clock.now = Date.parse("2026-11-10T05:05:00Z"); // 12:05 in Hà Nội, Ngọ
  page.render(["now"]);
  assert.equal(grid.redrawn, drawn);
  assert.equal(hs.redrawn, chips + 1);
  assert.ok(hs.all().some((n) => n.className === "sk-deco now" && n.textContent.startsWith("Ngọ")));
});

test("Calendar: past midnight the screen moves on to the new today", () => {
  const page = screen({ now: "2026-11-10T16:59:00Z" }); // 23:59 in Hà Nội
  page.render(["init"]);
  assert.equal(page.key(page.S.view.sel), "2026-11-10");
  page.clock.now = Date.parse("2026-11-10T17:01:00Z");
  page.render(["now"]);
  assert.equal(page.key(page.S.view.sel), "2026-11-11");
  const cells = page.byId.get("sc-grid").all().filter((n) => n.dataset.k);
  assert.match(cells.find((n) => n.dataset.k === "2026-11-11").className, /\btoday\b.*\bsel\b/);
  assert.doesNotMatch(cells.find((n) => n.dataset.k === "2026-11-10").className, /\btoday\b/);
});

test("Calendar: a route with a date opens on that day", () => {
  const page = screen();
  page.render(["init"]);
  page.host.route = { name: "month", params: { date: "2026-02-17" } };
  page.render(["route"]);
  assert.equal(page.key(page.S.view.sel), "2026-02-17");
  assert.deepEqual([page.S.view.y, page.S.view.m], [2026, 2]);
  assert.match(page.byId.get("sc-mon").textContent, /February 2026/);
  assert.ok(page.byId.get("sc-day").textContent.includes("Tết Nguyên Đán"));
  // Not a day: the screen stays where it is.
  page.host.route = { name: "month", params: { date: "2026-02-31" } };
  page.render(["route"]);
  assert.equal(page.key(page.S.view.sel), "2026-02-17");
});

test("Calendar: the converter shows the day, or says why there is none", () => {
  const page = screen();
  page.render(["init"]);
  const $ = (id) => page.byId.get(id);
  // Filled from the chosen day, and the leap box off in a year with no leap month.
  assert.deepEqual([$("sc-ld").value, $("sc-lm").value, $("sc-ly").value, $("sc-sdate").value], ["2", "10", "2026", "2026-11-10"]);
  assert.equal($("sc-ll").disabled, true);
  assert.match($("sc-years").textContent, /^Next years:/);
  Object.assign($("sc-ld"), { value: "30" });
  Object.assign($("sc-lm"), { value: "2" });
  assert.deepEqual(plain(page.S.convert()), { error: "short" });
  assert.equal($("sc-cerr").textContent, "Month 2 of lunar year 2026 has only 29 days");
  assert.equal($("sc-lf").attrs["aria-invalid"], "true");
  Object.assign($("sc-ld"), { value: "1" });
  Object.assign($("sc-lm"), { value: "6" });
  Object.assign($("sc-ly"), { value: "2025" });
  Object.assign($("sc-ll"), { checked: true });
  page.S.convert();
  assert.equal(page.key(page.S.view.sel), "2025-07-25");
  assert.deepEqual([page.S.view.y, page.S.view.m], [2025, 7]);
  assert.equal($("sc-cerr").textContent, "");
  assert.equal($("sc-ll").disabled, false);
  assert.ok($("sc-day").textContent.includes("of leap month 6"));
  // The leap 6th of 2025 has 29 days, the regular one 30: the message names the leap one.
  assert.equal(page.S.monthLength(6, 2025), 30);
  Object.assign($("sc-ld"), { value: "30" });
  assert.deepEqual(plain(page.S.convert()), { error: "short" });
  assert.equal($("sc-cerr").textContent, "Month 6 (leap) of lunar year 2025 has only 29 days");
});

test("Calendar: the keys and Esc in the screen", () => {
  const page = screen();
  page.render(["init"]);
  const key = (k, more = {}) => {
    const e = { key: k, shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, target: page.doc.activeElement || {}, prevented: false, preventDefault() { this.prevented = true; }, ...more };
    page.S.onKey(e);
    return e;
  };
  key("ArrowRight");
  assert.equal(page.key(page.S.view.sel), "2026-11-11");
  key("PageDown");
  assert.equal(page.key(page.S.view.sel), "2026-12-11");
  key("PageDown", { shiftKey: true });
  assert.equal(page.key(page.S.view.sel), "2027-12-11");
  // Shift+[ and Shift+] arrive as { and }: a year too.
  key("}", { shiftKey: true });
  assert.equal(page.key(page.S.view.sel), "2028-12-11");
  key("{", { shiftKey: true });
  assert.equal(page.key(page.S.view.sel), "2027-12-11");
  // Ctrl passes by (the command palette's keys).
  assert.equal(key("ArrowRight", { ctrlKey: true }).prevented, false);
  key("t");
  assert.equal(page.key(page.S.view.sel), "2026-11-10");
  // Typing in a field moves nothing.
  key("ArrowLeft", { target: { tagName: "INPUT", id: "sc-ly" } });
  assert.equal(page.key(page.S.view.sel), "2026-11-10");
  key("Escape");
  assert.equal(page.rec.closed, 1);
  // A window closes on its own ✕.
  page.host.surface = "window";
  key("Escape");
  assert.equal(page.rec.closed, 1);
});

test("Calendar: your dates are added and removed from the day, one at a time", async () => {
  const events = [{ date: "L 10-02", label: "Giỗ ông" }];
  const page = screen({ events });
  page.render(["init"]);
  const $ = (id) => page.byId.get(id);
  assert.equal($("sc-add").hidden, false);
  // Today is lunar 2/10: the repeat suggests the solar date, the lunar one is a choice.
  assert.deepEqual($("sc-kind").children.map((o) => o.value), ["lunar", "solar", "once"]);
  assert.equal($("sc-kind").value, "solar");
  await page.S.add("  Giỗ ông  ", "lunar");
  assert.deepEqual(page.rec.patches.at(-1), { events: { $append: { date: "L 10-02", label: "Giỗ ông" } } });
  await page.S.add("", "solar");
  assert.deepEqual(page.rec.patches.at(-1), { events: { $append: { date: "11-10", label: "11-10" } } });
  // On the day: yours with a remove button that names it.
  const rm = $("sc-day").all().find((n) => n.dataset.rm != null);
  assert.equal(rm.dataset.rm, "0");
  assert.equal(rm.attrs["aria-label"], "Delete Giỗ ông");
  await page.S.remove(0);
  assert.deepEqual(page.rec.patches.at(-1), { events: { $removeAt: 0, $expect: { date: "L 10-02", label: "Giỗ ông" } } });
  assert.deepEqual(page.rec.toasts.at(-1), ["Deleted Giỗ ông", { action: "Undo" }]);
  // A failed write says so.
  page.host.config.patch = () => Promise.reject(Object.assign(new Error("x"), { code: "CONFLICT" }));
  assert.equal(await page.S.remove(0), false);
  assert.equal(page.rec.toasts.at(-1)[0], "Could not delete Giỗ ông. Try again.");
});

/** The screen's delegated listener for `type`, called with `target` (a click finds its button). */
function fire(page, type, target) {
  const e = { target: type === "click" ? { closest: () => target } : target, preventDefault() {} };
  for (const fn of page.byId.get("screen").listeners[type] || []) fn(e);
  return e;
}

test("Calendar: the converter fills the other side of what was picked", () => {
  const page = screen();
  page.render(["init"]);
  const $ = (id) => page.doc.getElementById(id);
  // The form as the page has it: the solar date, the lunar side and the next years inside.
  $("sc-sdate").tagName = "INPUT";
  $("sc-conv").append($("sc-sdate"), $("sc-lf"), $("sc-years"));
  // A solar date picked (its field has the focus): the lunar side shows its lunar date.
  $("sc-sdate").value = "2026-02-17";
  page.doc.activeElement = $("sc-sdate");
  fire(page, "change", $("sc-sdate"));
  assert.equal(page.key(page.S.view.sel), "2026-02-17");
  assert.deepEqual([$("sc-ld").value, $("sc-lm").value, $("sc-ly").value], ["1", "1", "2026"]);
  assert.equal($("sc-sdate").value, "2026-02-17");
  // A lunar field being typed in is left alone by a redraw.
  $("sc-ld").tagName = "INPUT";
  $("sc-lf").append($("sc-ld"));
  page.doc.activeElement = $("sc-ld");
  $("sc-ld").value = "2";
  page.render(["config"]);
  assert.equal($("sc-ld").value, "2");
  // An "Every year:" date: the grid and the solar date move to it.
  page.doc.activeElement = null;
  page.render(["config"]);
  const go = $("sc-years").all().find((n) => n.dataset.sel);
  page.doc.activeElement = go;
  fire(page, "click", go);
  assert.equal(page.key(page.S.view.sel), go.dataset.sel);
  assert.equal($("sc-sdate").value, go.dataset.sel);
  // Its button went with the line: the focus is on the day's cell.
  assert.equal(page.doc.activeElement?.dataset?.k, go.dataset.sel);
});

test("Calendar: Go to month is drawn in the app's language, and a year out of range keeps the one shown", () => {
  const page = screen({ locale: "vi-VN" });
  page.render(["init"]);
  const $ = (id) => page.doc.getElementById(id);
  // The month is a button (no native month input, which shows the system's language).
  assert.match($("sc-mon").textContent, /^Tháng 11 năm 2026/);
  page.S.openPop($("sc-pick"), $("sc-mon"));
  assert.equal($("sc-pick").hidden, false);
  assert.equal($("sc-mon").attrs["aria-expanded"], "true");
  assert.equal($("sc-pky").value, "2026");
  const months = $("sc-pkm").children;
  assert.deepEqual([months.length, months[0].textContent, months[11].textContent], [12, "Tháng 1", "Tháng 12"]);
  assert.equal(months[10].attrs["aria-current"], "true");
  $("sc-pky").value = "2025";
  page.S.pickMonth(3);
  assert.deepEqual([page.S.view.y, page.S.view.m], [2025, 3]);
  assert.equal($("sc-pick").hidden, true);
  assert.equal($("sc-mon").attrs["aria-expanded"], "false");
  // A year half typed (out of range): the month picked in the year shown.
  page.S.openPop($("sc-pick"), $("sc-mon"));
  $("sc-pky").value = "202";
  page.S.pickMonth(7);
  assert.deepEqual([page.S.view.y, page.S.view.m], [2025, 7]);
  // Esc closes it, the focus back on its button.
  page.S.openPop($("sc-pick"), $("sc-mon"));
  page.S.onKey({ key: "Escape", target: $("sc-pky"), preventDefault() {} });
  assert.equal($("sc-pick").hidden, true);
  assert.equal(page.doc.activeElement, $("sc-mon"));
});

test("Calendar: single-key shortcuts can be turned off, and arrows on a header button stay its own", async () => {
  const page = screen();
  page.render(["init"]);
  const $ = (id) => page.byId.get(id);
  const key = (k, more = {}) => {
    const e = { key: k, shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, target: page.doc.activeElement || {}, prevented: false, preventDefault() { this.prevented = true; }, ...more };
    page.S.onKey(e);
    return e;
  };
  assert.equal(page.S.keysOn(), true);
  assert.equal($("sc-keysw").attrs["aria-checked"], "true");
  key("]");
  assert.equal(page.key(page.S.view.sel), "2026-12-10");
  await page.S.setKeys(false);
  assert.deepEqual(page.rec.patches.at(-1), { keys: false });
  assert.equal($("sc-keysw").attrs["aria-checked"], "false");
  assert.equal($("sc-today").attrs["aria-label"], "Today (Home)");
  // T and [ do nothing now; PageUp still moves a month.
  assert.equal(key("t").prevented, false);
  assert.equal(key("[").prevented, false);
  assert.equal(page.key(page.S.view.sel), "2026-12-10");
  key("PageUp");
  assert.equal(page.key(page.S.view.sel), "2026-11-10");
  // The option saved comes back with the refresh, and rules from then on.
  page.render = ((r) => (changed) => r(changed))(page.render);
  page.def.render({ config: { events: [], keys: false }, changed: ["config"] });
  assert.equal(page.S.keysOn(), false);
  // An arrow on the pager's button is not the month's.
  const btn = $("sc-next");
  btn.tagName = "BUTTON";
  assert.equal(key("ArrowLeft", { target: btn }).prevented, false);
  assert.equal(page.key(page.S.view.sel), "2026-11-10");
  // F1 lists the keys.
  key("F1");
  assert.ok("open" in $("sc-dlg-keys").attrs);
  assert.ok($("sc-klist").textContent.includes("(off)"));
});

test("Calendar: Sunday and holidays are red, Saturday plain; Vietnamese names marked lang=vi in English", () => {
  const page = screen();
  page.render(["init"]);
  const cells = page.byId.get("sc-grid").all().filter((n) => n.dataset.k);
  const at = (k) => cells.find((n) => n.dataset.k === k);
  assert.match(at("2026-11-15").className, /\bsun\b/);
  assert.doesNotMatch(at("2026-11-14").className, /\bsun\b/);
  // Each cell is found again by host.ui.keepFocus after a redraw.
  assert.equal(at("2026-11-10").dataset.key, "2026-11-10");
  const term = at("2026-11-07").all().find((n) => n.tagName === "EM");
  assert.equal(term.lang, "vi");
  assert.equal(page.byId.get("sc-sub").children.at(-1).lang, "vi");
});

test("Calendar: a Coming up day keeps the focus in the screen", () => {
  const page = screen();
  page.render(["init"]);
  const day = page.byId.get("sc-day");
  const go = day.all().find((n) => n.dataset.sel);
  page.doc.activeElement = go;
  fire(page, "click", go);
  assert.equal(page.key(page.S.view.sel), go.dataset.sel);
  assert.equal(page.doc.activeElement?.dataset?.k, go.dataset.sel);
});

test("Calendar: in a window of its own the screen says what it did, with Undo", async () => {
  const events = [{ date: "L 10-02", label: "Giỗ ông" }];
  const page = screen({ events, surface: "window" });
  page.render(["init"]);
  const msg = page.doc.getElementById("sc-msg");
  await page.S.add("Rằm", "lunar");
  assert.equal(msg.textContent, "Added Rằm");
  assert.deepEqual(page.rec.toasts, []);
  // A removal: its Undo is on the line, and puts the date back.
  const done = page.S.remove(0);
  await new Promise((r) => setImmediate(r));
  assert.match(msg.textContent, /^Deleted Giỗ ông/);
  const undo = msg.all().find((n) => n.dataset.undo);
  assert.equal(undo.textContent, "Undo");
  fire(page, "click", undo);
  assert.equal(await done, true);
  assert.deepEqual(page.rec.patches.at(-1), { events: { $append: { date: "L 10-02", label: "Giỗ ông" } } });
  assert.equal(msg.textContent, "");
  // A message goes after about 8 s.
  await page.S.add("Rằm", "lunar");
  const t = page.rec.timers.at(-1);
  assert.ok(t.live && t.ms >= 5000);
  t.fn();
  assert.equal(msg.textContent, "");
  assert.deepEqual(page.rec.toasts, []);
});

test("Calendar: a host without list edits shows no add or remove", () => {
  const page = screen({ events: [{ date: "L 10-02", label: "Giỗ ông" }], patchList: false });
  page.render(["init"]);
  assert.equal(page.byId.get("sc-add").hidden, true);
  const day = page.byId.get("sc-day");
  assert.ok(!day.all().some((n) => n.dataset.rm != null));
  assert.ok(day.textContent.includes("Giỗ ông"));
});

test("Calendar: Upcoming lists the holidays and your dates from today, each once, with how far it is", () => {
  // Yours on 20 November, and one named as the 1 January holiday (the preset applied): shown once.
  const events = [{ date: "11-20", label: "Ngày Nhà giáo" }, { date: "01-01", label: "Tết Dương lịch" }];
  const page = screen({ events });
  page.render(["init"]);
  const rows = page.byId.get("sc-up").all().filter((n) => n.dataset.sel);
  assert.deepEqual(rows.map((n) => n.dataset.sel), ["2026-11-20", "2027-01-01", "2027-01-30", "2027-02-06", "2027-02-20"]);
  assert.ok(rows[0].textContent.includes("Ngày Nhà giáo") && rows[0].textContent.endsWith("10 days"));
  assert.equal(rows.filter((n) => n.textContent.includes("Tết Dương lịch")).length, 1);
  // A click shows its day, the list stays as it is (it hangs on today).
  const up = page.byId.get("sc-up").redrawn;
  fire(page, "click", rows[3]);
  assert.equal(page.key(page.S.view.sel), "2027-02-06");
  assert.equal(page.byId.get("sc-up").redrawn, up);
  // The moon by the lunar day: new on the 1st (Tết, the day chosen), full on the 15th.
  assert.deepEqual([1, 8, 15, 23, 30].map((d) => page.S.moonPhase(d)), [0, 2, 4, 6, 7]);
  assert.ok(page.byId.get("sc-day").textContent.includes("New moon"));
});

test("Calendar: Add a date and Convert a date open as dialogs that Esc closes", () => {
  const page = screen();
  page.render(["init"]);
  const $ = (id) => page.byId.get(id);
  assert.equal($("sc-addbtn").hidden, false);
  fire(page, "click", Object.assign($("sc-addbtn"), { dataset: { open: "add" } }));
  assert.ok("open" in $("sc-dlg-add").attrs);
  assert.equal($("sc-adate").value, "2026-11-10");
  // The keys are the dialog's: the month behind stays put, and Esc closes it, not the screen.
  const key = (k) => page.S.onKey({ key: k, shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, target: {}, preventDefault() {} });
  key("ArrowRight");
  assert.equal(page.key(page.S.view.sel), "2026-11-10");
  key("Escape");
  assert.ok(!("open" in $("sc-dlg-add").attrs));
  assert.equal(page.rec.closed, 0);
  // The add dialog's date picks the day it adds; a saved date closes it.
  page.S.openDialog("add");
  Object.assign($("sc-adate"), { value: "2026-11-24" });
  fire(page, "change", $("sc-adate"));
  assert.equal(page.key(page.S.view.sel), "2026-11-24");
  return page.S.add("Rằm", "lunar").then(() => {
    assert.deepEqual(page.rec.patches.at(-1), { events: { $append: { date: "L 10-16", label: "Rằm" } } });
    assert.ok(!("open" in $("sc-dlg-add").attrs));
    // The converter: its line says the day on both calendars.
    page.S.openDialog("conv");
    assert.ok("open" in $("sc-dlg-conv").attrs);
    assert.match($("sc-cres").textContent, /November 24, 2026 · 16\/10 lunar, year of Bính Ngọ/);
    page.S.closeDialog();
    assert.ok(!("open" in $("sc-dlg-conv").attrs));
  });
});

test("Calendar: the screen speaks Vietnamese as Vietnamese calendars print it", () => {
  const page = screen({ locale: "vi-VN" });
  page.render(["init"]);
  assert.equal(page.byId.get("sc-sub").textContent, "Tháng 9 – 10 âm lịch · Bính Ngọ");
  const day = page.byId.get("sc-day").textContent;
  assert.ok(day.includes("tháng đủ (30 ngày)"));
  assert.ok(day.includes("Giờ hoàng đạo"));
  // Weekday names T2…CN.
  const head = page.byId.get("sc-grid").children[0].children.map((n) => n.textContent);
  assert.deepEqual(head, ["T2", "T3", "T4", "T5", "T6", "T7", "CN"]);
});

test("Calendar: the card is drawn as before", () => {
  const page = load({ mode: "card" });
  page.def.render({ config: { events: [] }, changed: ["init"] });
  const after = page.asked.slice(page.askedAtLoad);
  assert.ok(after.includes("title") && after.includes("grid"));
  assert.ok(!after.includes("sc-grid"));
  assert.ok(page.rec.updates.length > 0);
});

test("Calendar: Add a date takes a date and its name in one line, and saves it as a list op", async () => {
  const { rec, host } = load();
  const add = rec.commands.add;
  assert.equal(typeof add, "function");
  const run = async (text) => {
    try {
      return { ok: plain(await add({ text })) };
    } catch (e) {
      return { error: e.message };
    }
  };
  assert.deepEqual(await run("2026-12-24 Noel"), { ok: { say: "Added Noel" } });
  assert.deepEqual(await run("  12-24   Noel mỗi năm "), { ok: { say: "Added Noel mỗi năm" } });
  assert.deepEqual(await run("L 1-15 Rằm tháng Giêng"), { ok: { say: "Added Rằm tháng Giêng" } });
  assert.deepEqual(await run("âm 2027-03-10 Giỗ Tổ"), { ok: { say: "Added Giỗ Tổ" } });
  // No name: the date names it, as in the screen; 29 February every year is a date.
  assert.deepEqual(await run("2-29"), { ok: { say: "Added 02-29" } });
  assert.deepEqual(rec.patches, [
    { events: { $append: { date: "2026-12-24", label: "Noel" } } },
    { events: { $append: { date: "12-24", label: "Noel mỗi năm" } } },
    { events: { $append: { date: "L 01-15", label: "Rằm tháng Giêng" } } },
    { events: { $append: { date: "L 2027-03-10", label: "Giỗ Tổ" } } },
    { events: { $append: { date: "02-29", label: "02-29" } } },
  ]);
  // Days that never come, and a line with no date first: nothing saved, said why.
  for (const [line, why] of [["2026-02-30 x", "There is no 2026-02-30"], ["2027-02-29 x", "There is no 2027-02-29"], ["13-01 x", "There is no 13-01"], ["2026-13-01 x", "There is no 2026-13-01"], ["L 13-01 x", "There is no L 13-01"], ["L 01-31 x", "There is no L 01-31"], ["L 01-00 x", "There is no L 01-00"], ["L 1-99 x", "There is no L 1-99"]]) {
    assert.deepEqual(await run(line), { error: why }, line);
  }
  for (const line of ["hello", "", "Noel 12-24", "24/12 Noel"]) {
    assert.deepEqual(await run(line), { error: "Start with a date: 2026-12-24, 12-24 every year, or L 01-15 lunar" }, line);
  }
  assert.equal(rec.patches.length, 5);
  // A name is at most 60 characters.
  await run(`12-25 ${"x".repeat(80)}`);
  assert.equal(rec.patches.at(-1).events.$append.label.length, 60);
  // Counted in characters: an emoji at the 60th stays whole, no lone surrogate.
  await run(`12-25 ${"x".repeat(59)}😀yz`);
  const cut = rec.patches.at(-1).events.$append.label;
  assert.equal(cut, `${"x".repeat(59)}😀`);
  assert.doesNotMatch(cut, /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/);
  // The 30th of a lunar month is a date (a 29-day month shows it on the 29th).
  assert.deepEqual(await run("L 01-30 x"), { ok: { say: "Added x" } });
  // A save the host refused fails the command with its reason.
  host.config.patch = () => Promise.reject(Object.assign(new Error("The options were not saved"), { code: "NOT_SAVED" }));
  assert.deepEqual(await run("12-26 x"), { error: "The options were not saved" });
});

test("Calendar: Add a date says why in Vietnamese too", async () => {
  const { rec } = load({ locale: "vi-VN" });
  await assert.rejects(rec.commands.add({ text: "2026-02-30 x" }), { message: "Không có ngày 2026-02-30" });
  assert.deepEqual(plain(await rec.commands.add({ text: "L 01-01 Tết" })), { say: "Đã thêm Tết" });
});

test("Calendar: a week's number is that of its Thursday, whichever day the week starts on", () => {
  const page = load({});
  const week = (y, m, d) => page.run(`rowWeek(new Date(${y}, ${m - 1}, ${d}))`);
  // The week of Monday 9 November 2026 is week 46.
  assert.equal(week(2026, 11, 9), 46, "a row from Monday");
  // The row from Sunday 8 November holds Monday 9 to Saturday 14: week 46 too, not 45.
  assert.equal(week(2026, 11, 8), 46, "a row from Sunday");
  assert.equal(week(2026, 11, 7), 46, "a row from Saturday");
  // Over the new year: the row from Sunday 27 December 2026 is week 53, the next one week 1.
  assert.deepEqual([week(2026, 12, 27), week(2027, 1, 3)], [53, 1]);
});
