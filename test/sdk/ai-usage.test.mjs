// node --test test/sdk/ai-usage.test.mjs
// sdk/ai-usage.js, the card Claude usage and ChatGPT usage share (GlyxAiUsage): its days in the
// user's time zone across a change of summer time, the reset labels and countdowns, the day keys
// of the states, the 7 days of the tokens chart, and ‹ › paging back through the weeks kept. The
// file runs in a bare VM with a fixed clock, a stand-in host and, for the card, a few stand-in
// elements; the process runs in New York's time zone, as the host's is, so the local midnights of
// the charts fall where the user's do.
import test from "node:test";
// Loose asserts: values made inside the VM have its prototypes, which strict ones compare.
import assert from "node:assert";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { hostHelpers } from "../support/host-helpers.mjs";

process.env.TZ = "America/New_York";
const ZONE = "America/New_York";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const FILE = read("sdk/ai-usage.js");

/** Tuesday 3 November 2026, 10:07 in New York: two days after summer time ended there. */
const NOW = Date.parse("2026-11-03T15:07:00Z");
const now = NOW / 1000;
const HOUR = 3600, DAY = 86400, WEEK = 7 * DAY;

/** Just enough of an element for the card: attributes (data-* into dataset), children, a class list. */
class El {
  constructor(tag) {
    this.tag = tag;
    this.attrs = {};
    this.children = [];
    this.style = {};
    this.dataset = {};
    this.hidden = false;
  }
  setAttribute(k, v) {
    this.attrs[k] = String(v);
    if (k.startsWith("data-")) this.dataset[k.slice(5).replace(/-(\w)/g, (_, c) => c.toUpperCase())] = String(v);
  }
  append(...n) {
    this.children.push(...n);
  }
  replaceChildren(...n) {
    this.children = [...n];
  }
  get childNodes() {
    return this.children;
  }
  get className() {
    return this.attrs.class ?? "";
  }
  set className(v) {
    this.attrs.class = v;
  }
  get title() {
    return this.attrs.title ?? "";
  }
  set title(v) {
    this.attrs.title = v;
  }
  set innerHTML(v) {
    this.children = [new El("svg")];
  }
  get firstChild() {
    return this.children[0] ?? null;
  }
  get classList() {
    return { contains: (c) => (this.attrs.class || "").split(" ").includes(c) };
  }
  // Only the buttons the card's listeners look for.
  closest(sel) {
    if (sel.includes("data-pnav")) return this.attrs["data-pnav"] != null && (!sel.includes('"-1"') || this.attrs["data-dir"] === "-1") ? this : null;
    if (sel.includes("data-nav")) return this.attrs["data-nav"] != null && (!sel.includes('"-1"') || this.attrs["data-nav"] === "-1") ? this : null;
    if (sel.includes("data-chart")) return this.attrs["data-chart"] != null ? this : null;
    return null;
  }
}

/** The file in a VM whose clock stands at NOW, with the elements and the host a card needs. */
function load() {
  const at = (...a) => (a.length ? a : [NOW]);
  class FixedDate extends Date {
    constructor(...a) {
      super(...at(...a));
    }
    static now() {
      return NOW;
    }
  }
  const ids = Object.fromEntries(["glance", "quota", "burn", "today", "panel"].map((k) => [k, new El("div")]));
  const listeners = { click: [], dblclick: [] };
  let def = null;
  const win = {
    Date: FixedDate,
    Element: El,
    setTimeout: () => 0,
    clearTimeout() {},
    document: {
      createElement: (t) => new El(t),
      createElementNS: (ns, t) => new El(t),
      getElementById: (k) => ids[k],
      addEventListener: (ev, f) => listeners[ev].push(f),
    },
    host: {
      locale: "en", timeZone: ZONE, t: (s) => s.en,
      widget: (d) => ((def = d), { invalidate() {} }),
      onRefresh() {}, setPresence() {}, notify: () => Promise.resolve(),
      config: { patch: () => Promise.resolve() }, setStatus() {},
    },
  };
  vm.createContext(hostHelpers(win));
  vm.runInContext(FILE, win);
  const g = win.GlyxAiUsage;
  const T = win.host.strings(g.STR);
  return { g, T, ids, listeners, def: () => def };
}

/** The text of an element and everything in it. */
const text = (n) => (n == null ? "" : typeof n !== "object" ? String(n) : n.children.map(text).join(""));
/** The first element under `n` that `pred` takes. */
function find(n, pred) {
  if (!n || typeof n !== "object") return null;
  if (pred(n)) return n;
  for (const c of n.children) {
    const r = find(c, pred);
    if (r) return r;
  }
  return null;
}
/** "Oct 28 – Nov 3" with plain spaces, whichever spaces ICU puts around the dash. */
const plain = (s) => s.replace(/\s/g, " ");

test("both widgets' strings hold every key the shared card and their own code ask for, in English and Vietnamese", () => {
  const { g } = load();
  for (const [k, v] of Object.entries(g.STR)) assert.ok(v.en && v.vi, k);
  for (const id of ["glyx.claude-usage", "glyx.chatgpt-usage"]) {
    const page = read(`plugins/${id}/main.js`);
    const table = page.match(/^const STR = \{[\s\S]*?\r?\n\};/m)[0];
    const str = vm.runInNewContext(`(${table.slice("const STR = ".length, -1)})`, { GlyxAiUsage: g });
    for (const [k, v] of Object.entries(str)) assert.ok(v.en && v.vi, `${id}: ${k}`);
    const asked = [...`${FILE}\n${page}`.matchAll(/\bT\("(\w+)"/g)].map((m) => m[1]);
    // And the ones it makes from a name: the windows, the charts, the hints of the week chart.
    asked.push("long5h", "long7d", "chart_week", "chart_days", "chart_tokens", "weekChartLeftHint", "pastWeekHint", "pastWeekLeftHint", "noDayBefore", "noWeekBefore", "pnUsedRow", "pnLeftRow");
    assert.deepEqual(asked.filter((k) => !str[k]), [], id);
    // The page loads the shared card between the SDK (and its charts, for the panel) and its own
    // script, the panel's styles after its own, and has the panel's section; ⤢ in the title bar opens it.
    const html = read(`plugins/${id}/index.html`);
    assert.match(html, /<script src="\/_sdk\/glyx-sdk\.js"><\/script>\r?\n<script src="\/_sdk\/glyx-charts\.js"><\/script>\r?\n<script src="\/_sdk\/ai-usage\.js"><\/script>\r?\n<script src="main\.js"><\/script>/, id);
    assert.match(html, /<\/style>\r?\n<link rel="stylesheet" href="\/_sdk\/ai-usage\.css">/, id);
    assert.match(html, /<section id="panel"><\/section>/, id);
    assert.deepEqual(JSON.parse(read(`plugins/${id}/manifest.json`)).actions.detail, { kind: "button", label: { en: "Details", vi: "Chi tiết" }, icon: "⤢", panel: "detail" }, id);
  }
});

test("days in the user's time zone across the end of summer time: day keys, the offset, and a 25-hour day in the charts", () => {
  const { g } = load();
  const t = (iso) => Date.parse(iso);
  // Midnight in New York is 04:00 UTC in summer time and 05:00 after it.
  assert.equal(g.dayOf(t("2026-11-01T03:59:00Z")), "2026-10-31");
  assert.equal(g.dayOf(t("2026-11-01T04:00:00Z")), "2026-11-01");
  assert.equal(g.dayOf(t("2026-11-02T04:30:00Z")), "2026-11-01");
  assert.equal(g.dayOf(t("2026-11-02T05:00:00Z")), "2026-11-02");
  // UTC minus local, in minutes, as the host takes it for "today".
  assert.equal(g.tzOffset(t("2026-10-31T12:00:00Z")), 240);
  assert.equal(g.tzOffset(t("2026-11-01T05:59:00Z")), 240);
  assert.equal(g.tzOffset(t("2026-11-01T06:00:00Z")), 300);
  assert.equal(g.tzOffset(), 300);
  // A week from Thursday noon: the local midnights cut it into a half day, 24 h days, the 25 h
  // Sunday, and what is left of the last day.
  const start = t("2026-10-29T16:00:00Z") / 1000;
  const { days, bounds } = g.dayParts(start, start + WEEK);
  assert.deepEqual(days.map((d) => g.dayOf(d * 1000)), ["2026-10-30", "2026-10-31", "2026-11-01", "2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05"]);
  assert.deepEqual(bounds.slice(1).map((b, i) => (b - bounds[i]) / HOUR), [12, 24, 24, 25, 24, 24, 24, 11]);
  // And the 23-hour day when summer time starts, on 8 March 2026.
  const spring = g.dayParts(t("2026-03-05T17:00:00Z") / 1000, t("2026-03-12T16:00:00Z") / 1000);
  assert.deepEqual(spring.bounds.slice(1).map((b, i) => (b - spring.bounds[i]) / HOUR), [12, 24, 24, 23, 24, 24, 24, 12]);
});

test("each day's tokens are kept under the day it is in the user's time zone, the long Sunday too", async () => {
  const { g } = load();
  const midnight = (iso) => Date.parse(iso) / 1000;
  const p = {
    days: [
      { start: midnight("2026-10-31T04:00:00Z"), freshTokens: 10, inputTokens: 6, outputTokens: 3, cacheWriteTokens: 1 },
      { start: midnight("2026-11-01T04:00:00Z"), freshTokens: 25, inputTokens: 20, outputTokens: 5, cacheWriteTokens: 0 },
      { start: midnight("2026-11-02T05:00:00Z"), freshTokens: 7, inputTokens: 7, outputTokens: 0, cacheWriteTokens: 0 },
      // No tokens: not kept.
      { start: midnight("2026-11-03T05:00:00Z"), freshTokens: 0 },
    ],
  };
  const kept = { value: { "2026-11-02": { f: 9, i: 9, o: 0, w: 0 } }, patch: async (x) => (kept.value = { ...kept.value, ...x }) };
  await g.recordDays(p, kept);
  // A day read lower than kept (a log gone) keeps what was kept.
  assert.deepEqual(JSON.parse(JSON.stringify(kept.value)), {
    "2026-10-31": { f: 10, i: 6, o: 3, w: 1 },
    "2026-11-01": { f: 25, i: 20, o: 5, w: 0 },
    "2026-11-02": { f: 9, i: 9, o: 0, w: 0 },
  });
});

test("reset labels and countdowns: a time today, a weekday and time later, the minutes left", () => {
  const { g, T } = load();
  // 11:07 today; Monday 9 November, 09:00; Saturday 31 October, 09:00 in summer time.
  assert.equal(g.resetLabel(now + HOUR), "11:07");
  assert.equal(g.resetLabel(Date.parse("2026-11-09T14:00:00Z") / 1000), "Mon 09:00");
  assert.equal(g.resetLabel(Date.parse("2026-10-31T13:00:00Z") / 1000), "Sat 09:00");
  // 23:59 tonight is still today; 00:00 is tomorrow's.
  assert.equal(g.resetLabel(Date.parse("2026-11-04T04:59:00Z") / 1000), "23:59");
  assert.equal(g.resetLabel(Date.parse("2026-11-04T05:00:00Z") / 1000), "Wed 00:00");
  assert.equal(g.resetLabel(null), "");
  assert.equal(g.countdown(T, now + 42 * 60), "in 42m");
  assert.equal(g.countdown(T, now + 72 * 60), "in 1h 12m");
  assert.equal(g.countdown(T, now + 4 * DAY + 4 * HOUR + 20 * 60), "in 4d 4h");
  assert.equal(g.countdown(T, now + 59 * 60 + 40), "in 1h 0m");
  assert.equal(g.countdown(T, now + 29), "in 0m");
  // Past its reset, never a negative countdown.
  assert.equal(g.countdown(T, now - 600), "in 0m");
  assert.equal(g.ago(T, now - 30), "now");
  assert.equal(g.ago(T, now - 600), "10m ago");
  assert.equal(g.ago(T, now - 3 * HOUR), "3h ago");
  assert.equal(g.ago(T, now - 2 * DAY), "2d ago");
  // The words are the widget's: another translator, another language.
  const vi = hostHelpers({ host: { t: (s) => s.vi } }).host.strings(g.STR);
  assert.equal(g.countdown(vi, now + 72 * 60), "sau 1 giờ 12 phút");
});

test("addDays steps a day key by calendar days, across months, years, leap days and summer time", () => {
  const { g } = load();
  assert.equal(g.addDays("2026-10-31", 1), "2026-11-01");
  assert.equal(g.addDays("2026-11-01", 1), "2026-11-02");
  assert.equal(g.addDays("2026-03-08", 1), "2026-03-09");
  assert.equal(g.addDays("2026-11-03", -7), "2026-10-27");
  assert.equal(g.addDays("2026-03-01", -1), "2026-02-28");
  assert.equal(g.addDays("2024-03-01", -1), "2024-02-29");
  assert.equal(g.addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(g.addDays("2026-11-03", 0), "2026-11-03");
});

test("tokenDays: the last 7 days or a week before, each from the reading or the days kept, noon on its own day across summer time", () => {
  const { g } = load();
  const live = { start: Date.parse("2026-10-31T04:00:00Z") / 1000, freshTokens: 31, inputTokens: 31, outputTokens: 0, cacheWriteTokens: 0 };
  const kept = { "2026-11-02": { f: 2, i: 1, o: 1, w: 0 }, "2026-10-28": { f: 28, i: 28, o: 0, w: 0 }, "2026-10-21": { f: 21 } };
  const noonDay = (d) => g.dayOf((d.start + 43200) * 1000);
  const t = g.tokenDays({ days: [live] }, kept, 0);
  assert.deepEqual(t.days.map(noonDay), ["2026-10-28", "2026-10-29", "2026-10-30", "2026-10-31", "2026-11-01", "2026-11-02", "2026-11-03"]);
  assert.deepEqual(t.days.map((d) => d.freshTokens), [28, 0, 0, 31, 0, 2, 0]);
  // The day of the reading is the reading's own, not one made from the state.
  assert.equal(t.days[3], live);
  assert.deepEqual([t.days[5].inputTokens, t.days[5].outputTokens, t.days[5].cacheWriteTokens], [1, 1, 0]);
  assert.equal(plain(t.range), "Oct 28 – Nov 3");
  assert.equal(t.more, true);
  // A week back: the 7 days before those, only the kept ones; nothing kept before them.
  const b = g.tokenDays({ days: [live] }, kept, 1);
  assert.deepEqual(b.days.map(noonDay), ["2026-10-21", "2026-10-22", "2026-10-23", "2026-10-24", "2026-10-25", "2026-10-26", "2026-10-27"]);
  assert.deepEqual(b.days.map((d) => d.freshTokens), [21, 0, 0, 0, 0, 0, 0]);
  // Its days are in summer time while now is not: each starts at its own midnight (04:00 UTC),
  // and the label ends on the 27th, not on the 28th at 01:00.
  assert.equal(b.days[0].start, Date.parse("2026-10-21T04:00:00Z") / 1000);
  assert.equal(b.days[6].start, Date.parse("2026-10-27T04:00:00Z") / 1000);
  assert.equal(plain(b.range), "Oct 21 – 27");
  // The week of the change: Sunday 1 November has 25 hours, and the week still ends on the 3rd.
  assert.equal(t.days[5].start, Date.parse("2026-11-02T05:00:00Z") / 1000);
  assert.equal(b.more, false);
  // A reading's day before the 7 counts as an earlier day too.
  assert.equal(g.tokenDays({ days: [{ ...live, start: Date.parse("2026-10-20T04:00:00Z") / 1000 }] }, {}, 1).more, true);
});

test("one line tall the glance carries the card's way out (glanceAction): beside the bars, under the number when mini, and with no percentage", () => {
  const { g, T, ids, def } = load();
  const way = (p, snap) => (snap.account === "out" ? { tag: "button", attrs: { class: "g-act" }, children: ["Sign in"], classList: { contains: () => false } } : null);
  g.card({
    T: (key, vars) => (g.STR[key] ? T(key, vars) : key), id: "claude", name: "Claude", show: "used", icon: "<svg ></svg>",
    args: () => ({}), fault: () => null, plain: () => ({ value: "" }), glanceWhy: () => "No quota yet",
    glanceAction: (p, snap) => way(p, snap),
  });
  const draw = (windows, account) => def().render({
    data: { account, providers: [{ id: "claude", available: true, windows, days: [] }] }, config: {}, status: {},
    state: { history: { value: {} }, weeks: { value: {} }, days: { value: {} } },
  });
  const acts = () => ids.glance.children.map((part) => (find(part, (n) => n.attrs?.class === "g-act") ? part.attrs.class.split(" ")[0] : null)).filter(Boolean);
  const w7 = [{ kind: "7d", usedPct: 0, resetsAt: now + DAY, source: "estimate", asOf: now }];
  draw(w7, "out");
  assert.deepEqual(acts(), ["g-one", "g-strip"], "the mini glance and the strip each have it; the rings of a taller mini card do not");
  draw(w7, "in");
  assert.deepEqual(acts(), [], "none when there is nothing to do");
  draw([], "out");
  assert.deepEqual(acts(), ["g-msg"]);
  assert.match(text(ids.glance), /No quota yet.*Sign in/);
});

test("‹ › pages the week chart back through the weeks kept and the tokens chart by 7 days; greyed at either end; a double click on › is now", () => {
  const { g, T, ids, listeners, def } = load();
  g.card({
    T: (key, vars) => (g.STR[key] ? T(key, vars) : key), id: "claude", name: "Claude", show: "used", icon: "<svg ></svg>",
    args: () => ({}), fault: () => null, plain: () => ({ value: "" }), glanceWhy: () => "",
  });
  const r7 = now + 2 * DAY + HOUR;
  const p = { id: "claude", available: true, windows: [{ kind: "7d", usedPct: 40, resetsAt: r7, source: "server", asOf: now }], days: [] };
  const weeks = { [r7 - WEEK]: { pts: [[60, 5], [WEEK / 60 - 60, 77]] }, [r7 - 2 * WEEK]: { pts: [[60, 10], [WEEK / 60 - 60, 99]] } };
  const days = { "2026-10-25": { f: 1500, i: 1500, o: 0, w: 0 } };
  const draw = (config, st = { weeks, days }) => def().render({
    data: { providers: [p] }, config, status: {},
    state: { history: { value: {} }, weeks: { value: st.weeks }, days: { value: st.days, devices: st.devices } },
  });
  const btn = (nav) => find(ids.burn, (n) => n.attrs["data-nav"] === nav);
  const off = (nav) => btn(nav).classList.contains("off");
  const legend = () => plain(text(find(ids.burn, (n) => n.attrs.class === "lg")));
  const click = (nav, ev = "click") => listeners[ev].forEach((f) => f({ target: btn(nav) }));

  draw({});
  // Now: the week going on, an earlier one to go to, nothing later.
  assert.equal(legend(), "even pace");
  assert.deepEqual([off("1"), off("-1")], [false, true]);
  click("1");
  assert.equal(legend(), "Oct 22 – 29");
  assert.deepEqual([off("1"), off("-1")], [false, false]);
  click("1");
  assert.equal(legend(), "Oct 15 – 22");
  // The last week kept: ‹ is greyed, says why, and does nothing.
  assert.deepEqual([off("1"), off("-1")], [true, false]);
  assert.equal(btn("1").attrs.title, T("noWeekBefore"));
  click("1");
  assert.equal(legend(), "Oct 15 – 22");
  click("-1");
  assert.equal(legend(), "Oct 22 – 29");
  click("1");
  // A double click on › goes back to now.
  click("-1", "dblclick");
  assert.equal(legend(), "even pace");
  assert.deepEqual([off("1"), off("-1")], [false, true]);
  // Two weeks back, then one of them gone from the state: the chart stops at the oldest left.
  click("1");
  click("1");
  draw({}, { weeks: { [r7 - WEEK]: weeks[r7 - WEEK] }, days });
  assert.equal(legend(), "Oct 22 – 29");
  assert.deepEqual([off("1"), off("-1")], [true, false]);
  // Another chart starts from now: the tokens of the last 7 days, then the 7 before them.
  draw({ chart: "tokens" });
  assert.equal(legend(), "0 · 7 days");
  assert.deepEqual([off("1"), off("-1")], [false, true]);
  click("1");
  // The range and the week's total (the range's end: see tokenDays' test).
  assert.match(legend(), /^Oct 21 – \d+ · 2K$/);
  assert.deepEqual([off("1"), off("-1")], [true, false]);
  assert.equal(btn("1").attrs.title, T("noDayBefore"));
  // The user's other computers keep their own days, which this one gets to read: what they
  // counted in the same 7 days is said beside this computer's total; one that counted nothing
  // then, and this computer itself, are not.
  const mine = { id: "d1", name: "OFFICE", me: true, value: days, at: null };
  const home = { id: "d2", name: "HOME", me: false, value: { "2026-10-24": { f: 3000 }, "2026-10-26": { f: 1000 }, "2026-11-20": { f: 9 } }, at: 5 };
  const idle = { id: "d3", name: "OLD", me: false, value: { "2026-01-01": { f: 7 } }, at: 1 };
  draw({ chart: "tokens" }, { weeks, days, devices: [mine, home, idle] });
  assert.match(legend(), /^Oct 21 – \d+ · 2K\+ 4K on HOME$/);
  draw({ chart: "tokens" }, { weeks, days, devices: [mine, home, { ...idle, value: { "2026-10-25": { f: 1000 } } }] });
  assert.match(legend(), /· 2K\+ 5K on 2 other computers$/);
  assert.equal(find(ids.burn, (n) => n.attrs.class === "lg-more").attrs.title, "HOME: 4K\nOLD: 1K");
});

test("panelDays: 35 days from the reading or the days kept, the larger count of a day winning; cache reads only where the reading has them", () => {
  const { g } = load();
  const at = (key) => g.dayOf(Date.parse(`${key}T16:00:00Z`)) === key && Date.parse(`${key}T00:00:00Z`) / 1000;
  const live = (key, f, r) => ({ start: Date.parse(`${key}T05:00:00Z`) / 1000, freshTokens: f, inputTokens: f, outputTokens: 0, cacheWriteTokens: 0, cacheReadTokens: r });
  assert.ok(at("2026-11-03"));
  // The reading: today, and Sunday 1 November, whose log went (the state counted more of it).
  const p = { days: [live("2026-11-03", 100, 500), live("2026-11-01", 10, 70), live("2026-10-30", 5, 9)] };
  const kept = { "2026-11-01": { f: 40, i: 30, o: 10, w: 0 }, "2026-10-30": { f: 5, i: 5, o: 0, w: 0 }, "2026-09-01": { f: 7, i: 7, o: 0, w: 0 } };
  const t = g.panelDays(p, kept, 0);
  assert.equal(t.days.length, g.PANEL_DAYS);
  assert.deepEqual([t.days[0].key, t.days.at(-1).key], ["2026-09-30", "2026-11-03"]);
  const by = Object.fromEntries(t.days.map((d) => [d.key, d]));
  assert.deepEqual([by["2026-11-03"].freshTokens, by["2026-11-03"].cacheReadTokens], [100, 500]);
  // The kept count is larger: it is taken, with its split, and its cache reads are not known.
  assert.deepEqual([by["2026-11-01"].freshTokens, by["2026-11-01"].inputTokens, by["2026-11-01"].outputTokens, by["2026-11-01"].cacheReadTokens], [40, 30, 10, null]);
  // As large: the reading's, with its cache reads. A day with no tokens has none to read.
  assert.deepEqual([by["2026-10-30"].cacheReadTokens, by["2026-10-29"].freshTokens, by["2026-10-29"].cacheReadTokens], [9, 0, 0]);
  assert.equal(t.more, true);
  assert.equal(plain(t.range), "Sep 30 – Nov 3");
  // The split: cache reads not known for one day with tokens, so not summed at all.
  assert.deepEqual(JSON.parse(JSON.stringify(g.splitOf(t.days))), { fresh: 145, input: 135, output: 10, cacheWrite: 0, cacheRead: null });
  assert.equal(g.splitOf(t.days.filter((d) => d.key !== "2026-11-01")).cacheRead, 509);
  // 35 days before: only what was kept, nothing earlier.
  const b = g.panelDays(p, kept, 1);
  assert.deepEqual([b.days[0].key, b.days.at(-1).key, b.more], ["2026-08-26", "2026-09-29", false]);
  assert.equal(b.days.find((d) => d.key === "2026-09-01").freshTokens, 7);
  // What the other computers counted on the same days, those that counted any.
  const others = [{ name: "HOME", value: { "2026-11-03": { f: 50 }, "2026-08-01": { f: 9 } } }, { name: "OLD", value: { "2026-08-01": { f: 3 } } }];
  assert.deepEqual(JSON.parse(JSON.stringify(g.computersOf(others, t.days))), [["HOME", 50]]);
});

test("weekList: this computer's weeks and the ones only another computer kept, newest first, never the week going on", () => {
  const { g } = load();
  const r = now + 2 * DAY;
  const w = { kind: "7d", resetsAt: r };
  const e = (n) => ({ pts: [[60, n]] });
  const mine = { [r - WEEK]: e(50), [r]: e(10) };
  // HOME read the same week a few seconds apart (the API's reset moves), and one more.
  const home = { name: "HOME", value: { [r - WEEK + 20]: e(51), [r - 3 * WEEK]: e(70) } };
  const list = g.weekList(mine, [home], w);
  assert.deepEqual(list.map((x) => [x.reset, x.from]), [[r - WEEK, null], [r - 3 * WEEK, "HOME"]]);
});

test("the panel: the quota at full size with reset times, the week, 35 days of tokens and their split, the other computers and the past weeks; the card is not drawn", () => {
  const { g, T, ids, listeners, def } = load();
  g.card({
    T: (key, vars) => (g.STR[key] ? T(key, vars) : key), id: "claude", name: "Claude", show: "used", icon: "<svg ></svg>",
    args: () => ({}), fault: () => null, plain: () => ({ value: "" }), glanceWhy: () => "",
  });
  const r7 = now + 2 * DAY + HOUR;
  const day = (key, f, r) => ({ start: Date.parse(`${key}T05:00:00Z`) / 1000, freshTokens: f, inputTokens: f - 300, outputTokens: 200, cacheWriteTokens: 100, cacheReadTokens: r });
  const p = {
    id: "claude", available: true, plan: "Max",
    windows: [{ kind: "5h", usedPct: 42, resetsAt: now + 6120, source: "server", asOf: now - 30 }, { kind: "7d", usedPct: 63, resetsAt: r7, source: "server", asOf: now - 30 }],
    days: [day("2026-11-02", 2000, 9000), day("2026-11-03", 1000, 4000)],
  };
  const weeks = { [r7 - WEEK]: { pts: [[60, 5], [WEEK / 60 - 60, 77]] } };
  const days = { "2026-10-01": { f: 3000, i: 3000, o: 0, w: 0 }, "2026-09-10": { f: 800, i: 800, o: 0, w: 0 } };
  const home = { id: "d2", name: "HOME", me: false, value: { "2026-11-02": { f: 500 } }, at: 5 };
  const homeWeeks = { id: "d2", name: "HOME", me: false, value: { [r7 - 4 * WEEK]: { pts: [[60, 96]] } }, at: 5 };
  const draw = (config = {}) => def().render({
    mode: "panel", data: { providers: [p] }, config, status: {},
    state: { history: { value: {} }, weeks: { value: weeks, devices: [homeWeeks] }, days: { value: days, devices: [{ id: "d1", name: "ME", me: true, value: days }, home] } },
  });
  draw();
  assert.equal(text(ids.quota), "", "the card's blocks stay empty in the panel");
  const all = plain(text(ids.panel));
  // Each window: its number, when it resets as a time and a countdown, how much has passed, the pace and what is left.
  assert.match(all, /5-hour\s*used42%.*Resets11:49 · in 1h 42m.*Window passed66%.*Paceon pace.*Left58%/);
  assert.match(all, /Weekly\s*used63%.*ResetsThu 11:07 · in 2d 1h/);
  // The week and the days charts, with ‹ › to the week kept.
  assert.match(all, /Weekly quota.*even pace.*Used per day/);
  // Tokens: 35 days, their total, the split; 1 October comes from the days kept, which hold no
  // cache reads, so their sum is not known rather than short.
  assert.match(all, /Tokens per day.*Sep 30 – Nov 3 · 6K in 35 days/);
  assert.match(all, /Input5K90% of the total.*Output4007% of the total.*Cache write2003% of the total.*Cache read–Not known for days whose logs are gone/);
  // The other computer on the same days, beside this one; the weeks, the other's own one named.
  assert.match(all, /ComputersSep 30 – Nov 3This computer6KHOME500/);
  assert.match(all, /Past weeksOct 22 – 29.*77% used.*Oct 1 – 8 · from HOME.*96% used/);
  // ‹ on the tokens: the 35 days before, from the days kept only (no cache reads known for them).
  const btn = (key, dir) => find(ids.panel, (n) => n.attrs["data-pnav"] === key && n.attrs["data-dir"] === dir);
  assert.equal(btn("tokens", "-1").classList.contains("off"), true);
  listeners.click.forEach((f) => f({ target: btn("tokens", "1") }));
  const back = plain(text(ids.panel));
  assert.match(back, /Tokens per day.*Aug 26 – Sep 29 · 800 in 35 days/);
  // Nothing kept before these: ‹ is greyed and says why.
  assert.equal(btn("tokens", "1").classList.contains("off"), true);
  assert.equal(btn("tokens", "1").attrs.title, T("noDayBefore"));
  // A double click on › is now again.
  listeners.dblclick.forEach((f) => f({ target: btn("tokens", "-1") }));
  assert.match(plain(text(ids.panel)), /Sep 30 – Nov 3 · 6K in 35 days/);
  // ‹ on the week: the week kept, ended at 77%.
  listeners.click.forEach((f) => f({ target: btn("week", "1") }));
  assert.match(plain(text(ids.panel)), /Weekly quota.*Oct 22 – 29/);
  // A kind too small to round to 1% is not 0% of the total.
  p.days[1] = { ...day("2026-11-03", 1000, 4000), inputTokens: 699 + 900000, outputTokens: 1, freshTokens: 900800 };
  draw();
  assert.match(plain(text(ids.panel)), /Output201<1% of the total.*Cache write200<1% of the total/);
  // Left, as the option says: the numbers and the other row turn.
  draw({ show: "left" });
  assert.match(plain(text(ids.panel)), /5-hour\s*left58%.*Used42%/);
});

test("a quota alert is told once per window, though its reset time moves by a second between readings", () => {
  const { g } = load();
  const reading = (usedPct, resetsAt) => ({ windows: [{ kind: "7d", usedPct, resetsAt, source: "server", asOf: now }] });
  const r7 = now + 3 * DAY;
  let a = g.alertsAfter(null, reading(85, r7), [80, 95]);
  assert.deepEqual(a.told.map(([w, hit]) => [w.kind, hit]), [["7d", 80]]);
  // The same window, its reset a second later, then a minute earlier: nothing more to tell.
  for (const moved of [r7 + 1, r7 - 60, r7 + 59]) {
    const b = g.alertsAfter(a.next, reading(86, moved), [80, 95]);
    assert.deepEqual(b.told, [], String(moved - r7));
    assert.equal(b.changed, false);
  }
  // The next threshold of the same window is told; the window after its reset starts over.
  a = g.alertsAfter(a.next, reading(96, r7 + 1), [80, 95]);
  assert.deepEqual(a.told.map(([, hit]) => hit), [95]);
  const next = g.alertsAfter(a.next, reading(81, r7 + WEEK), [80, 95]);
  assert.deepEqual(next.told.map(([, hit]) => hit), [80]);
});
