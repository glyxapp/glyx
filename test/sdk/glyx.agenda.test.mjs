// node --test test/sdk/glyx.agenda.test.mjs
// The Agenda (plugins/glyx.agenda): its iCalendar reader (ics.js) on Google Calendar and Outlook
// feeds as they publish them (test/sdk/fixtures/glyx.agenda/*.ics: a weekly meeting with an exception and a
// moved instance, a cancelled instance, an all-day event over several days, a meeting in a zone
// that changes to winter time, Windows zone names, a feed's own VTIMEZONE), its rules one by one
// against RFC 5545's examples, and the page: loading, the days, the countdown, the glance and
// the reminders it gives the host's alarms. The page runs in a bare VM with a host that records
// what it is asked, and elements that keep their children and text.
import test from "node:test";
// Loose asserts: values made inside the VM have its prototypes, which strict ones compare.
import assert from "node:assert";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { hostHelpers } from "../support/host-helpers.mjs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const GOOGLE = read("./fixtures/glyx.agenda/google.ics");
const OUTLOOK = read("./fixtures/glyx.agenda/outlook.ics");
const ICS = "../../plugins/glyx.agenda/ics.js";
const MAIN = "../../plugins/glyx.agenda/main.js";
// The links are secrets of their rows: the page gets their stand-ins, by row, and passes them
// whole to fetch, which the host turns into the address (docs/settings.md §6).
const GOOGLE_URL = "__glyx_secret_calendars_0_url__";
const OUTLOOK_URL = "__glyx_secret_calendars_1_url__";

/** An element that keeps what is put in it, so a test can read the text drawn. */
function node(tag = "div") {
  const n = {
    tagName: tag, dataset: {}, children: [], hidden: false, title: "", type: "", _text: "", className: "",
    style: { setProperty(k, v) { this[k] = v; }, removeProperty() {} },
    classList: { toggle() {}, add() {}, remove() {}, contains: () => false },
    addEventListener(type, cb) { (n.on ||= {})[type] = cb; },
    append(...c) { n.children.push(...c.map((x) => (typeof x === "string" ? text(x) : x))); },
    replaceChildren(...c) { n.children = []; n._text = ""; n.append(...c); },
    setAttribute() {}, removeAttribute() {}, toggleAttribute() {}, hasAttribute: () => false,
    querySelector: () => null, querySelectorAll: () => [], getBoundingClientRect: () => ({ width: 0, height: 0, top: 0, bottom: 0 }),
    matches: () => false, closest: () => null, focus() {}, remove() {},
    get textContent() { return n._text + n.children.map((c) => c.textContent).join(""); },
    set textContent(v) { n.children = []; n._text = String(v); },
  };
  return n;
}
const text = (s) => ({ textContent: s, children: [] });
/** Every element under `n` (itself included) whose class list has `cls`. */
const find = (n, cls) => [...(n.className?.split(" ").includes(cls) ? [n] : []), ...(n.children || []).flatMap((c) => find(c, cls))];

/** ics.js alone. */
function ics() {
  const ctx = vm.createContext({ Intl, console });
  vm.runInContext(read(ICS), ctx);
  return (name) => vm.runInContext(name, ctx);
}

/** The page at `now` (epoch ms), with its widget definition and what it asked of the host. */
function load({ now, timeZone = "Asia/Ho_Chi_Minh", locale = "en-GB", alarm = true } = {}) {
  const els = {};
  const calls = { alarms: [], cancels: [], notify: [], actions: {}, opened: [] };
  let def;
  class FixedDate extends Date {
    constructor(...a) { if (a.length) super(...a); else super(now); }
    static now() { return now; }
  }
  const win = {
    URL, Intl, console, Date: FixedDate,
    document: {
      getElementById: (id) => (els[id] ||= node()), createElement: node, createElementNS: node,
      body: node("body"), documentElement: node("html"),
    },
    host: {
      widget: (d) => ((def = d), { state: {} }),
      actions: { on: (id, cb) => (calls.actions[id] = { ...calls.actions[id], on: cb }), update: (id, p) => (calls.actions[id] = { ...calls.actions[id], ...p }) },
      t: (s) => (typeof s === "string" ? s : s[locale.slice(0, 2)] ?? s.en), locale, timeZone, size: {}, mode: "card",
      supports: (f) => f === "alarm" && alarm,
      alarm: {
        set: (name, at, n) => (calls.alarms.push({ name, at: +at, ...n }), Promise.resolve()),
        cancel: (name) => (calls.cancels.push(name), Promise.resolve(false)),
      },
      notify: (title, body) => (calls.notify.push({ title, body }), Promise.resolve()),
      openUrl: (u) => (calls.opened.push(u), Promise.resolve()),
      hash: (s, bytes = 8) => createHash("sha256").update(String(s)).digest().subarray(0, bytes).toString("base64url"),
      animateChanges() {}, setStatus() {},
    },
  };
  win.window = win;
  vm.createContext(hostHelpers(win));
  vm.runInContext(read(ICS), win);
  vm.runInContext(read(MAIN), win);
  const run = (code) => vm.runInContext(code, win);
  return { def, els, calls, run, win };
}

/** A fetch that answers every URL with `body` (or a function of the URL). */
const answer = (body, status = 200) => async (url) => ({ status, url, headers: {}, text: typeof body === "function" ? body(url) : body });

/** Loads the calendars of `cfg` through the page's source, as the host would, into `data`. */
async function loadAll(page, cfg, fetchOf) {
  const data = {};
  for (const part of page.def.source.each(cfg)) data[part.key] = await page.def.source.load({ part, fetch: fetchOf(part), config: cfg });
  return data;
}

const Z = (s) => Date.parse(s);
const iso = (t) => new Date(t).toISOString().replace(".000", "");
// Monday 9 November 2026, 08:00 in Hà Nội.
const NOW = Z("2026-11-09T01:00:00Z");

// --- lines, values ---------------------------------------------------------------------------------

test("ICS: lines unfold, parameters keep quoted ; : and , text unescapes, CRLF and a BOM are fine", () => {
  const $ = ics();
  assert.deepEqual($("icsUnfold")(String.fromCharCode(0xfeff) + "BEGIN:VCALENDAR\r\nSUMMARY:Long\r\n  title\r\n\t goes on\r\n\r\nEND:VCALENDAR"), ["BEGIN:VCALENDAR", "SUMMARY:Long title goes on", "END:VCALENDAR"]);
  const l = $("icsLine")('DTSTART;TZID="(UTC+07:00) Bangkok, Hanoi; Jakarta";VALUE=DATE-TIME:20261109T120000');
  assert.equal(l.name, "DTSTART");
  assert.equal(l.params.TZID, "(UTC+07:00) Bangkok, Hanoi; Jakarta");
  assert.equal(l.params.VALUE, "DATE-TIME");
  assert.equal(l.value, "20261109T120000");
  assert.equal($("icsLine")("description:a:b").name, "DESCRIPTION");
  assert.equal($("icsLine")("description:a:b").value, "a:b");
  assert.equal($("icsLine")("no colon here"), null);
  assert.equal($("icsText")("Room 4\\, floor 2\\; east\\nback\\\\slash\\N"), "Room 4, floor 2; east\nback\\slash\n");
});

test("ICS: dates, date-times (UTC or not) and durations", () => {
  const $ = ics();
  assert.deepEqual({ ...$("icsDate")("20261109") }, { wall: Z("2026-11-09T00:00:00Z"), date: true, utc: false });
  assert.deepEqual({ ...$("icsDate")("20261109T093000Z") }, { wall: Z("2026-11-09T09:30:00Z"), date: false, utc: true });
  assert.deepEqual({ ...$("icsDate")("20261109T0930") }, { wall: Z("2026-11-09T09:30:00Z"), date: false, utc: false });
  assert.equal($("icsDate")("2026-11-09"), null);
  assert.equal($("icsDate")(""), null);
  assert.deepEqual({ ...$("icsDuration")("PT1H30M") }, { wall: 0, exact: 5400000 });
  assert.deepEqual({ ...$("icsDuration")("P1W2DT3S") }, { wall: 9 * 86400000, exact: 3000 });
  assert.deepEqual({ ...$("icsDuration")("-PT15M") }, { wall: 0, exact: -900000 });
  assert.equal($("icsDuration")("P"), null);
  assert.equal($("icsDuration")("1H"), null);
});

test("ICS: a wall clock skipped as the clocks go forward lands an hour later; one that comes twice is the first", () => {
  const $ = ics();
  const berlin = $("icsIanaZone")("Europe/Berlin");
  const at = (s) => iso($("icsInstant")(Z(s), berlin));
  assert.equal(at("2026-03-29T02:30:00Z"), "2026-03-29T01:30:00Z"); // 03:30 CEST
  assert.equal(at("2026-10-25T02:30:00Z"), "2026-10-25T00:30:00Z"); // the first 02:30, still CEST
  assert.equal(at("2026-07-01T10:00:00Z"), "2026-07-01T08:00:00Z");
  assert.equal(at("2026-12-01T10:00:00Z"), "2026-12-01T09:00:00Z");
  assert.equal(iso($("icsWall")(Z("2026-12-01T09:00:00Z"), berlin)), "2026-12-01T10:00:00Z");
});

// --- rules ----------------------------------------------------------------------------------------

/** A rule's occurrences from DTSTART (a wall clock), as "YYYY-MM-DD" (with the time when not 09:00). */
function walls($, start, rule, from = "1990-01-01", to = "2040-01-01") {
  const out = $("icsRuleWalls")(Z(`${start}Z`), $("icsRule")(rule), Z(`${from}T00:00:00Z`), Z(`${to}T00:00:00Z`), null);
  return [...out].map((w) => iso(w).replace("T09:00:00Z", "").replace("Z", ""));
}

test("RRULE: RFC 5545's examples of daily, weekly (WKST), monthly and yearly rules", () => {
  const $ = ics();
  // Every other day, 5 times.
  assert.deepEqual(walls($, "1997-09-02T09:00:00", "FREQ=DAILY;INTERVAL=2;COUNT=5"), ["1997-09-02", "1997-09-04", "1997-09-06", "1997-09-08", "1997-09-10"]);
  // The week starts on Monday or on Sunday: different days for the same rule.
  assert.deepEqual(walls($, "1997-08-05T09:00:00", "FREQ=WEEKLY;INTERVAL=2;COUNT=4;BYDAY=TU,SU;WKST=MO"), ["1997-08-05", "1997-08-10", "1997-08-19", "1997-08-24"]);
  assert.deepEqual(walls($, "1997-08-05T09:00:00", "FREQ=WEEKLY;INTERVAL=2;COUNT=4;BYDAY=TU,SU;WKST=SU"), ["1997-08-05", "1997-08-17", "1997-08-19", "1997-08-31"]);
  // Weekly on Tuesday and Thursday until a date (UNTIL a date counts all of its day).
  assert.deepEqual(walls($, "1997-09-02T09:00:00", "FREQ=WEEKLY;UNTIL=19970911;WKST=SU;BYDAY=TU,TH"), ["1997-09-02", "1997-09-04", "1997-09-09", "1997-09-11"]);
  // The first Friday of the month, 4 times; the last day; the 2nd and 15th.
  assert.deepEqual(walls($, "1997-09-05T09:00:00", "FREQ=MONTHLY;COUNT=4;BYDAY=1FR"), ["1997-09-05", "1997-10-03", "1997-11-07", "1997-12-05"]);
  assert.deepEqual(walls($, "1997-09-30T09:00:00", "FREQ=MONTHLY;COUNT=4;BYMONTHDAY=-1"), ["1997-09-30", "1997-10-31", "1997-11-30", "1997-12-31"]);
  assert.deepEqual(walls($, "1997-09-02T09:00:00", "FREQ=MONTHLY;COUNT=4;BYMONTHDAY=2,15"), ["1997-09-02", "1997-09-15", "1997-10-02", "1997-10-15"]);
  // Every other month on the first and last Sunday.
  assert.deepEqual(walls($, "1997-09-07T09:00:00", "FREQ=MONTHLY;INTERVAL=2;COUNT=6;BYDAY=1SU,-1SU"), ["1997-09-07", "1997-09-28", "1997-11-02", "1997-11-30", "1998-01-04", "1998-01-25"]);
  // The second-to-last Monday.
  assert.deepEqual(walls($, "1997-09-22T09:00:00", "FREQ=MONTHLY;COUNT=3;BYDAY=-2MO"), ["1997-09-22", "1997-10-20", "1997-11-17"]);
  // Friday the 13th (BYDAY and BYMONTHDAY together), after a start that is not one.
  assert.deepEqual(walls($, "1997-09-02T09:00:00", "FREQ=MONTHLY;BYDAY=FR;BYMONTHDAY=13;COUNT=4").slice(1), ["1998-02-13", "1998-03-13", "1998-11-13"]);
  // The last weekday of the month (Outlook's "last weekday": BYSETPOS).
  assert.deepEqual(walls($, "1997-09-30T09:00:00", "FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1;COUNT=3"), ["1997-09-30", "1997-10-31", "1997-11-28"]);
  // Yearly in June and July; the 20th Monday; US daylight saving's start.
  assert.deepEqual(walls($, "1997-06-10T09:00:00", "FREQ=YEARLY;COUNT=4;BYMONTH=6,7"), ["1997-06-10", "1997-07-10", "1998-06-10", "1998-07-10"]);
  assert.deepEqual(walls($, "1997-05-19T09:00:00", "FREQ=YEARLY;BYDAY=20MO;COUNT=3"), ["1997-05-19", "1998-05-18", "1999-05-17"]);
  assert.deepEqual(walls($, "2007-03-11T02:00:00", "FREQ=YEARLY;BYMONTH=3;BYDAY=2SU;COUNT=3"), ["2007-03-11T02:00:00", "2008-03-09T02:00:00", "2009-03-08T02:00:00"]);
  // Monthly on the 31st skips the months without one; yearly on 29 February, the leap years.
  assert.deepEqual(walls($, "2026-01-31T09:00:00", "FREQ=MONTHLY;COUNT=4"), ["2026-01-31", "2026-03-31", "2026-05-31", "2026-07-31"]);
  assert.deepEqual(walls($, "2024-02-29T09:00:00", "FREQ=YEARLY;COUNT=3"), ["2024-02-29", "2028-02-29", "2032-02-29"]);
  // Every day in January (DAILY with BYMONTH), across three years.
  assert.equal(walls($, "1998-01-01T09:00:00", "FREQ=DAILY;UNTIL=20000131T140000Z;BYMONTH=1").length, 93);
});

test("RRULE: a rule without COUNT jumps to the window and gives the same days as walking; a broken one is its start", () => {
  const $ = ics();
  const daily = walls($, "2015-03-02T09:00:00", "FREQ=DAILY;INTERVAL=3", "2026-11-01", "2026-11-12");
  assert.deepEqual(daily, ["2026-11-02", "2026-11-05", "2026-11-08", "2026-11-11"]);
  // The same days as walking every period (a COUNT large enough forces the walk).
  assert.deepEqual(walls($, "2015-03-02T09:00:00", "FREQ=DAILY;INTERVAL=3;COUNT=100000", "2026-11-01", "2026-11-12"), daily);
  assert.deepEqual(walls($, "2019-01-07T09:00:00", "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH", "2026-11-01", "2026-11-20"), walls($, "2019-01-07T09:00:00", "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH;COUNT=100000", "2026-11-01", "2026-11-20"));
  assert.deepEqual(walls($, "2001-01-31T09:00:00", "FREQ=MONTHLY;INTERVAL=5;BYMONTHDAY=-1", "2026-01-01", "2027-06-01"), walls($, "2001-01-31T09:00:00", "FREQ=MONTHLY;INTERVAL=5;BYMONTHDAY=-1;COUNT=100000", "2026-01-01", "2027-06-01"));
  // COUNT counts from the start, not from the window.
  assert.deepEqual(walls($, "2026-11-02T09:00:00", "FREQ=DAILY;COUNT=5", "2026-11-05", "2026-12-01"), ["2026-11-05", "2026-11-06"]);
  assert.equal($("icsRule")("INTERVAL=2"), null);
  assert.deepEqual(walls($, "2026-11-02T09:00:00", "FREQ=HOURLY;COUNT=5"), ["2026-11-02"]);
  // At most 2000 come back however wide the window.
  assert.equal(walls($, "2020-01-01T09:00:00", "FREQ=DAILY").length, 2000);
});

// --- Google Calendar ------------------------------------------------------------------------------

/** A feed's occurrences in November 2026, seen from Hà Nội, as [start, title]. */
function november(text, zone = "Asia/Ho_Chi_Minh") {
  const $ = ics();
  const list = $("icsExpand")($("icsParse")(text), { from: Z("2026-11-01T00:00:00Z"), to: Z("2026-12-01T00:00:00Z"), zone });
  return { $, list: [...list], at: (title) => [...list].filter((o) => o.title === title).map((o) => iso(o.start)) };
}

test("Google: a weekly standup with an exception, a moved instance and a cancelled one", () => {
  const { at, list } = november(GOOGLE);
  const standups = at("Standup");
  // Mon, Wed, Fri at 09:30 in Hà Nội (02:30 UTC); Wed the 11th is an EXDATE, Mon the 16th was cancelled.
  assert.deepEqual(standups.slice(0, 6), ["2026-11-02T02:30:00Z", "2026-11-04T02:30:00Z", "2026-11-06T02:30:00Z", "2026-11-09T02:30:00Z", "2026-11-18T02:30:00Z", "2026-11-20T02:30:00Z"]);
  assert.ok(!standups.includes("2026-11-11T02:30:00Z"));
  assert.ok(!standups.includes("2026-11-13T02:30:00Z"));
  assert.ok(!standups.includes("2026-11-16T02:30:00Z"));
  // Friday's moved to 14:00, with its own title; one copy only.
  assert.deepEqual(at("Standup (after the release)"), ["2026-11-13T07:00:00Z"]);
  const s = list.find((o) => o.title === "Standup");
  assert.equal(s.end - s.start, 15 * 60000);
  // The VALARM inside the event has a DESCRIPTION too; the event's own is kept.
  assert.ok(s.desc.startsWith("Daily sync for the app team, keep it short."));
  assert.deepEqual([...s.attendees].map((a) => a.partstat), ["ACCEPTED", "ACCEPTED"]);
});

test("Google: an all-day event over three days, a yearly birthday, a cancelled event", () => {
  const { at, list, $ } = november(GOOGLE);
  const offsite = list.find((o) => o.title === "Team offsite");
  assert.equal(offsite.allDay, true);
  assert.equal(offsite.startDay, "2026-11-12");
  assert.equal(offsite.endDay, "2026-11-15");
  // Its days start at midnight in Hà Nội.
  assert.equal(iso(offsite.start), "2026-11-11T17:00:00Z");
  assert.equal(offsite.where, "Đà Lạt, Lâm Đồng, Việt Nam");
  assert.equal(offsite.transparent, true);
  assert.deepEqual(at("Old design review"), []);
  const aug = $("icsExpand")($("icsParse")(GOOGLE), { from: Z("2026-08-01T00:00:00Z"), to: Z("2026-09-01T00:00:00Z"), zone: "Asia/Ho_Chi_Minh" });
  const bday = [...aug].find((o) => o.title === "Mai's birthday");
  assert.equal(bday.startDay, "2026-08-11");
  assert.equal(bday.endDay, "2026-08-12");
});

test("Google: a weekly meeting in Berlin keeps 10:00 as Europe goes to winter time (25 October)", () => {
  const $ = ics();
  const list = [...$("icsExpand")($("icsParse")(GOOGLE), { from: Z("2026-09-01T00:00:00Z"), to: Z("2026-12-31T00:00:00Z"), zone: "Asia/Ho_Chi_Minh" })];
  const at = list.filter((o) => o.title === "Partner review (Berlin)").map((o) => iso(o.start));
  // COUNT=8 from Thursday 1 October: 08:00 UTC in summer time, 09:00 UTC after.
  assert.deepEqual(at, [
    "2026-10-01T08:00:00Z", "2026-10-08T08:00:00Z", "2026-10-15T08:00:00Z", "2026-10-22T08:00:00Z",
    "2026-10-29T09:00:00Z", "2026-11-05T09:00:00Z", "2026-11-12T09:00:00Z", "2026-11-19T09:00:00Z",
  ]);
  // The last Friday of each month at 16:00 in Hà Nội.
  assert.deepEqual(list.filter((o) => o.title === "Monthly demo").map((o) => iso(o.start)), ["2026-09-25T09:00:00Z", "2026-10-30T09:00:00Z", "2026-11-27T09:00:00Z", "2026-12-25T09:00:00Z"]);
});

test("Google: Meet from X-GOOGLE-CONFERENCE, Zoom from an HTML description and from the location", () => {
  const { list, $ } = november(GOOGLE);
  const join = (title) => {
    const o = list.find((x) => x.title === title);
    const j = $("icsJoinLink")(o.conference, o.where, o.desc, o.url);
    return j && { ...j };
  };
  assert.deepEqual(join("Standup"), { kind: "meet", url: "https://meet.google.com/abc-defg-hij" });
  assert.deepEqual(join("Partner review (Berlin)"), { kind: "zoom", url: "https://us02web.zoom.us/j/81234567890?pwd=QWxhZGRpbjpvcGVuIHNlc2FtZQ&from=addon" });
  assert.deepEqual(join("1:1 with Lan"), { kind: "zoom", url: "https://us02web.zoom.us/j/89876543210?pwd=b3BlbiBzZXNhbWU" });
  assert.equal(join("Monthly demo"), null);
});

// --- Outlook -------------------------------------------------------------------------------------

test("Outlook: a Windows zone name, UNTIL in UTC, an EXDATE and a moved instance of a Teams meeting", () => {
  const { at, list, $ } = november(OUTLOOK);
  // Tuesdays 10:00 in "SE Asia Standard Time" (UTC+7); the 17th is excepted, the 10th moved to 15:00.
  assert.deepEqual(at("Sprint sync"), ["2026-11-03T03:00:00Z", "2026-11-24T03:00:00Z"]);
  assert.deepEqual(at("Sprint sync (moved)"), ["2026-11-10T08:00:00Z"]);
  const dec = $("icsExpand")($("icsParse")(OUTLOOK), { from: Z("2026-12-01T00:00:00Z"), to: Z("2027-02-01T00:00:00Z"), zone: "Asia/Ho_Chi_Minh" });
  // UNTIL=20261231T030000Z: the last is Tuesday 29 December.
  assert.deepEqual([...dec].filter((o) => o.title === "Sprint sync").map((o) => iso(o.start)).at(-1), "2026-12-29T03:00:00Z");
  const sync = list.find((o) => o.title === "Sprint sync");
  const j = $("icsJoinLink")(sync.conference, sync.where, sync.desc, sync.url);
  // The join link of the invitation, folded over several lines, not the help or options links.
  assert.equal(j.kind, "teams");
  assert.ok(j.url.startsWith("https://teams.microsoft.com/l/meetup-join/19%3ameeting_NjQ1ZTJmZDAtYWI0Ni00ZDA2LTk3YjMtMzBhZjI0NmQ1YjBi%40thread.v2/0?context="));
  assert.ok(j.url.endsWith("%7d"));
});

test("Outlook: Pacific time across the US change (1 November), a feed's own VTIMEZONE across Europe's", () => {
  const $ = ics();
  const list = [...$("icsExpand")($("icsParse")(OUTLOOK), { from: Z("2026-10-01T00:00:00Z"), to: Z("2026-12-01T00:00:00Z"), zone: "Asia/Ho_Chi_Minh" })];
  const at = (t) => list.filter((o) => o.title === t).map((o) => iso(o.start));
  assert.deepEqual(at("Design sync (Seattle)"), ["2026-10-19T15:00:00Z", "2026-10-26T15:00:00Z", "2026-11-02T16:00:00Z", "2026-11-09T16:00:00Z", "2026-11-16T16:00:00Z", "2026-11-23T16:00:00Z"]);
  // "Customized Time Zone" is no zone name: its STANDARD and DAYLIGHT rules say +2 then +1.
  assert.deepEqual(at("Planning (Amsterdam)"), ["2026-10-20T07:00:00Z", "2026-10-27T08:00:00Z", "2026-11-03T08:00:00Z"]);
  // A quoted Exchange name with no VTIMEZONE: its "(UTC+07:00)".
  assert.deepEqual(at("Lunch with Minh"), ["2026-11-09T05:00:00Z"]);
  // The last weekday of the month.
  assert.deepEqual(at("Month-end report"), ["2026-10-30T10:00:00Z", "2026-11-30T10:00:00Z"]);
  // Cancelled ("Canceled: …", STATUS:CANCELLED) is not shown.
  assert.deepEqual(at("Canceled: Vendor call"), []);
  const holiday = list.find((o) => o.title === "Public holiday");
  assert.deepEqual([holiday.allDay, holiday.startDay, holiday.endDay], [true, "2026-11-24", "2026-11-26"]);
  const seattle = list.find((o) => o.title === "Design sync (Seattle)");
  assert.equal({ ...$("icsJoinLink")(seattle.where) }.kind, "webex");
});

test("Zones: IANA, Windows, a name ending in an IANA one, a VTIMEZONE, a fixed offset, else floating", () => {
  const $ = ics();
  const cal = $("icsParse")(OUTLOOK);
  const off = (tzid, at = "2026-07-01T00:00:00Z") => $("icsZone")(cal, tzid)?.off(Z(at)) / 3600000;
  assert.equal(off("Europe/London"), 1);
  assert.equal(off("W. Europe Standard Time"), 2);
  assert.equal(off("Tokyo Standard Time"), 9);
  assert.equal(off("India Standard Time"), 5.5);
  assert.equal(off("/mozilla.org/20050126_1/America/New_York"), -4);
  assert.equal(off("Customized Time Zone"), 2);
  assert.equal(off("Customized Time Zone", "2026-12-01T00:00:00Z"), 1);
  assert.equal(off("GMT+0530"), 5.5);
  assert.equal(off("UTC"), 0);
  assert.equal($("icsZone")(cal, "Somewhere Standard Time"), null);
});

test("Floating times follow X-WR-TIMEZONE, else the viewer's zone; DURATION and a missing end", () => {
  const $ = ics();
  const feed = (head) => `BEGIN:VCALENDAR\n${head}BEGIN:VEVENT\nUID:a\nDTSTART:20261110T090000\nDURATION:PT45M\nSUMMARY:Floating\nEND:VEVENT\nBEGIN:VEVENT\nUID:b\nDTSTART;VALUE=DATE:20261111\nSUMMARY:One day\nEND:VEVENT\nBEGIN:VEVENT\nUID:c\nDTSTART:20261112T090000Z\nSUMMARY:No end\nEND:VEVENT\nEND:VCALENDAR`;
  const range = { from: Z("2026-11-01T00:00:00Z"), to: Z("2026-12-01T00:00:00Z") };
  const tokyo = [...$("icsExpand")($("icsParse")(feed("X-WR-TIMEZONE:Asia/Tokyo\n")), { ...range, zone: "Asia/Ho_Chi_Minh" })];
  assert.equal(iso(tokyo[0].start), "2026-11-10T00:00:00Z");
  assert.equal(tokyo[0].end - tokyo[0].start, 45 * 60000);
  const local = [...$("icsExpand")($("icsParse")(feed("")), { ...range, zone: "Asia/Ho_Chi_Minh" })];
  assert.equal(iso(local[0].start), "2026-11-10T02:00:00Z");
  assert.deepEqual([local[1].startDay, local[1].endDay], ["2026-11-11", "2026-11-12"]);
  assert.equal(local[2].end, local[2].start);
});

test("Overrides on their own, malformed feeds, and a large one", () => {
  const $ = ics();
  const range = { from: Z("2026-11-01T00:00:00Z"), to: Z("2026-12-01T00:00:00Z"), zone: "UTC" };
  // An invitation to one instance of someone else's series: the override alone.
  const orphan = `BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:x\nRECURRENCE-ID:20261110T090000Z\nDTSTART:20261110T100000Z\nDTEND:20261110T110000Z\nSUMMARY:One instance\nEND:VEVENT\nEND:VCALENDAR`;
  assert.deepEqual([...$("icsExpand")($("icsParse")(orphan), range)].map((o) => [o.title, iso(o.start)]), [["One instance", "2026-11-10T10:00:00Z"]]);
  // A timed daily series whose Tuesday is overridden by a RECURRENCE-ID given as a date: the
  // override replaces that day's instance, rather than showing beside it.
  const dated = `BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:d\nDTSTART:20261109T090000Z\nDTEND:20261109T093000Z\nRRULE:FREQ=DAILY;COUNT=3\nSUMMARY:Daily\nEND:VEVENT\nBEGIN:VEVENT\nUID:d\nRECURRENCE-ID;VALUE=DATE:20261110\nDTSTART:20261110T150000Z\nDTEND:20261110T153000Z\nSUMMARY:Moved\nEND:VEVENT\nEND:VCALENDAR`;
  assert.deepEqual([...$("icsExpand")($("icsParse")(dated), range)].map((o) => [o.title, iso(o.start)]), [
    ["Daily", "2026-11-09T09:00:00Z"],
    ["Moved", "2026-11-10T15:00:00Z"],
    ["Daily", "2026-11-11T09:00:00Z"],
  ]);
  // Not a calendar: a web page.
  assert.throws(() => $("icsParse")("<!doctype html><html>Google Calendar</html>"), (e) => e.code === "NOT_ICS");
  assert.throws(() => $("icsParse")(""), (e) => e.code === "NOT_ICS");
  // An event with no start, a line with no colon, junk dates, an END missing: the rest still reads.
  const bad = `BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:1\nSUMMARY:No start\nEND:VEVENT\nBEGIN:VEVENT\nUID:2\nthis line is junk\nDTSTART:2026-11-10\nEND:VEVENT\nBEGIN:VEVENT\nUID:3\nDTSTART:20261110T090000Z\nRRULE:FREQ=SOMETIMES\nSUMMARY:Kept\nEND:VEVENT\nBEGIN:VEVENT\nUID:4\nDTSTART:20261111T090000Z\nSUMMARY:No end tag\nEND:VCALENDAR`;
  assert.deepEqual([...$("icsExpand")($("icsParse")(bad), range)].map((o) => o.title), ["Kept"]);
  assert.deepEqual([...$("icsExpand")($("icsParse")("BEGIN:VCALENDAR\nEND:VCALENDAR"), range)], []);
  // Two copies of one event: the higher SEQUENCE wins.
  const twice = `BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:s\nSEQUENCE:1\nDTSTART:20261110T090000Z\nSUMMARY:Old\nEND:VEVENT\nBEGIN:VEVENT\nUID:s\nSEQUENCE:2\nDTSTART:20261110T100000Z\nSUMMARY:New\nEND:VEVENT\nEND:VCALENDAR`;
  assert.deepEqual([...$("icsExpand")($("icsParse")(twice), range)].map((o) => o.title), ["New"]);
  // Ten years of a team's calendar: 5000 events, read and expanded in well under a second.
  const big = ["BEGIN:VCALENDAR"];
  for (let i = 0; i < 5000; i++) {
    const d = new Date(Z("2017-01-02T02:00:00Z") + i * 17 * 3600000).toISOString().replace(/[-:]/g, "").slice(0, 15);
    big.push("BEGIN:VEVENT", `UID:e${i}`, `DTSTART:${d}Z`, "DURATION:PT30M", `SUMMARY:Event ${i}`, i % 50 ? "" : "RRULE:FREQ=WEEKLY;BYDAY=MO,WE", "END:VEVENT");
  }
  big.push("END:VCALENDAR");
  const t0 = performance.now();
  const out = $("icsExpand")($("icsParse")(big.join("\r\n")), range);
  assert.ok(performance.now() - t0 < 1500, `took ${performance.now() - t0} ms`);
  assert.ok(out.length > 100);
});

test("Join links: Teams, Meet, Zoom, Webex, none; entities and brackets taken off", () => {
  const $ = ics();
  const j = (...t) => { const r = $("icsJoinLink")(...t); return r && { ...r }; };
  assert.deepEqual(j("Join: https://teams.microsoft.com/meet/2345678901234?p=AbCdEf."), { kind: "teams", url: "https://teams.microsoft.com/meet/2345678901234?p=AbCdEf" });
  assert.deepEqual(j("(https://meet.google.com/xyz-abcd-efg)"), { kind: "meet", url: "https://meet.google.com/xyz-abcd-efg" });
  assert.deepEqual(j("https://zoom.us/j/123456789?pwd=a&amp;b=1"), { kind: "zoom", url: "https://zoom.us/j/123456789?pwd=a&b=1" });
  assert.deepEqual(j("<https://acme.webex.com/acme/j.php?MTID=m0123>"), { kind: "webex", url: "https://acme.webex.com/acme/j.php?MTID=m0123" });
  // A Teams options link alone is no way in; a later text with a link is looked at.
  assert.equal(j("https://teams.microsoft.com/meetingOptions/?organizerId=1"), null);
  assert.deepEqual(j("", null, "Room 3", "https://meet.google.com/aaa-bbbb-ccc"), { kind: "meet", url: "https://meet.google.com/aaa-bbbb-ccc" });
  assert.equal(j("https://example.com/agenda", "Room 3"), null);
});

// --- the page ------------------------------------------------------------------------------------

const CFG = {
  calendars: [
    { url: GOOGLE_URL, name: "Work" },
    { url: OUTLOOK_URL, name: "Client", color: "#e0a82e" },
    // A row whose link is not set on this PC (glyx.yml copied from another): no stand-in.
    { name: "Elsewhere" },
  ],
  days: 7, allDay: true, remind: 10,
};
const feeds = (part) => answer(part.url === GOOGLE_URL ? GOOGLE : OUTLOOK);

test("Page: calendars whose link is set, their stand-ins as they are, a colour each, short keys", async () => {
  const page = load({ now: NOW });
  const cals = [...page.run("calsOf")(CFG)];
  assert.deepEqual(cals.map((c) => [c.url, c.row]), [[GOOGLE_URL, 0], [OUTLOOK_URL, 1]]);
  assert.deepEqual(cals.map((c) => c.color), ["var(--series-1)", "#e0a82e"]);
  assert.ok(cals.every((c) => /^[\w-]{16}$/.test(c.key) && !c.key.includes("secret")));
  assert.deepEqual([...page.run("calsOf")({})], []);
  assert.deepEqual([...page.run("calsOf")({ calendars: [{ url: "__glyx_secret_calendars_0_url__", color: "red" }] })].map((c) => c.color), ["var(--series-1)"]);
  // What fetch is asked for: the stand-in, whole.
  const asked = [];
  await loadAll(page, CFG, (part) => async (url) => (asked.push(url), feeds(part)(url)));
  assert.deepEqual(asked, [GOOGLE_URL, OUTLOOK_URL]);
  // A calendar's name: as set, else the feed's, else its place.
  const name = page.run("calName");
  assert.equal(name({ name: "Work", row: 0, key: "k" }, {}), "Work");
  assert.equal(name({ name: "", row: 0, key: "k" }, { k: { name: "Holidays in Vietnam" } }), "Holidays in Vietnam");
  assert.equal(name({ name: "", row: 2, key: "k" }, {}), "Calendar 3");
  // Each widget keeps its own: a row's stand-in is the same in every Agenda.
  assert.equal(page.def.source.shared, false);
});

test("Page: a load keeps the weeks ahead, small: declined meetings, descriptions and app-only places left out", async () => {
  const page = load({ now: NOW });
  const data = await loadAll(page, CFG, feeds);
  const [g, o] = page.def.source.each(CFG).map((p) => data[p.key]);
  assert.equal(g.name, "son.le@example.com");
  assert.equal(g.from, Z("2026-11-07T17:00:00Z"));
  assert.equal(g.to - g.from, 45 * 86400000);
  const titles = g.events.map((e) => e.t);
  // Declined by the calendar's owner (Google names a person's own calendar by their address).
  assert.ok(!titles.includes("Vendor pitch"));
  assert.ok(titles.includes("Standup"));
  // A calendar that does not say whose it is (named "Team") keeps every meeting.
  const team = await page.def.source.load({ part: { key: "t", url: GOOGLE_URL }, fetch: answer(GOOGLE.replace("X-WR-CALNAME:son.le@example.com", "X-WR-CALNAME:Team")) });
  assert.ok(team.events.some((e) => e.t === "Vendor pitch"));
  const standup = g.events.find((e) => e.t === "Standup");
  assert.deepEqual(Object.keys(standup).sort(), ["e", "id", "j", "k", "s", "t"]);
  assert.equal(standup.k, "meet");
  const sync = o.events.find((e) => e.t === "Sprint sync");
  // "Microsoft Teams Meeting" only names the app: the button says it.
  assert.equal(sync.w, undefined);
  assert.equal(sync.k, "teams");
  const lunch = o.events.find((e) => e.t === "Lunch with Minh");
  assert.equal(lunch.w, "Phở 10, Lý Quốc Sư");
  const offsite = g.events.find((e) => e.t === "Team offsite");
  assert.deepEqual([offsite.a, offsite.sd, offsite.ed], [1, "2026-11-12", "2026-11-15"]);
  assert.ok(JSON.stringify(data).length < 20000);
  // Still good for a month: valid() keeps it.
  assert.equal(page.def.source.valid(g, { now: new Date(NOW + 10 * 86400000) }), true);
  assert.equal(page.def.source.valid(g, { now: new Date(NOW + 20 * 86400000) }), false);
});

test("Page: a broken link, a web page, a feed too large say what to do", async () => {
  const page = load({ now: NOW });
  const part = page.def.source.each(CFG)[0];
  await assert.rejects(page.def.source.load({ part, fetch: answer("Not Found", 404) }), /no longer works \(HTTP 404\)/);
  await assert.rejects(page.def.source.load({ part, fetch: answer("oops", 500) }), /HTTP 500/);
  await assert.rejects(page.def.source.load({ part, fetch: answer("<!doctype html><title>Calendar</title>") }), /not an iCalendar/);
  await assert.rejects(page.def.source.load({ part, fetch: async () => { throw Object.assign(new Error("response is larger than 5 MB"), { code: "TOO_LARGE" }); } }), /larger than 5 MB/);
  const vi = load({ now: NOW, locale: "vi-VN" });
  await assert.rejects(vi.def.source.load({ part: vi.def.source.each(CFG)[0], fetch: answer("Not Found", 404) }), /Liên kết không còn dùng được/);
});

test("Page: the days ahead from Monday morning, the next meeting first, then each day", async () => {
  const page = load({ now: NOW });
  const data = await loadAll(page, CFG, feeds);
  const m = page.run("model")(data, CFG, NOW);
  assert.equal(m.hero.state, "next");
  assert.equal(m.hero.ev.t, "Standup");
  assert.equal(page.run("countdown")(m.hero.ev, NOW), "in 1 h 30 min");
  const days = [...m.days].map((d) => [d.key, [...d.items].map((e) => e.t)]);
  assert.deepEqual(days, [
    ["2026-11-09", ["Lunch with Minh", "Design sync (Seattle)"]],
    ["2026-11-10", ["1:1 with Lan", "Sprint sync (moved)"]],
    ["2026-11-12", ["Team offsite", "Partner review (Berlin)"]],
    ["2026-11-13", ["Team offsite", "Standup (after the release)"]],
    ["2026-11-14", ["Team offsite"]],
  ]);
  // Without all-day events, and over one day.
  assert.deepEqual([...page.run("model")(data, { ...CFG, allDay: false }, NOW).days].map((d) => d.key), ["2026-11-09", "2026-11-10", "2026-11-12", "2026-11-13"]);
  assert.deepEqual([...page.run("model")(data, { ...CFG, days: 1 }, NOW).days].map((d) => d.key), ["2026-11-09"]);
});

test("Page: what it draws: the hero, day titles, a multi-day event's days, the calendars", async () => {
  const page = load({ now: NOW });
  const data = await loadAll(page, CFG, feeds);
  page.def.render({ data, config: CFG, status: { parts: {} }, now: new Date(NOW), first: true, changed: ["init"] });
  const hero = page.els.hero;
  assert.equal(find(hero, "h-title")[0].textContent, "Standup");
  assert.equal(find(hero, "h-count")[0].textContent, "in 1 h 30 min");
  assert.equal(find(hero, "h-time")[0].textContent, "9:30–9:45");
  assert.equal(find(hero, "h-cal")[0].textContent, "Work");
  assert.equal(find(hero, "h-join")[0].textContent, "Join Meet");
  find(hero, "h-join")[0].on.click({ stopPropagation() {} });
  assert.deepEqual(page.calls.opened, ["https://meet.google.com/abc-defg-hij"]);
  const heads = find(page.els.days, "head").map((h) => h.textContent);
  assert.deepEqual(heads.slice(0, 4), ["Today", "Tomorrow", "Thursday 12 Nov", "Friday 13 Nov"]);
  const offsite = find(page.els.days, "ev").filter((r) => r.textContent.includes("Team offsite")).map((r) => find(r, "tm")[0].textContent);
  assert.deepEqual(offsite, ["All dayDay 1/3", "All dayDay 2/3", "All dayDay 3/3"]);
  const lunch = find(page.els.days, "ev").find((r) => r.textContent.includes("Lunch"));
  assert.equal(find(lunch, "tm")[0].textContent, "12:0013:00");
  assert.equal(lunch.style["--c"], "#e0a82e");
  assert.equal(page.els.foot.hidden, false);
  assert.equal(page.els.foot.textContent, "WorkClient");
  assert.equal(page.els.notice.hidden, true);
  // Too early for the title row's Join.
  assert.equal(page.calls.actions.join.hidden, true);
});

test("Page: during a meeting, the hero says it is on, how long is left, and Join shows in the title row", async () => {
  const at = Z("2026-11-09T02:35:00Z");
  const page = load({ now: at });
  const data = await loadAll(page, CFG, feeds);
  page.def.render({ data, config: CFG, status: { parts: {} }, now: new Date(at), first: true, changed: ["init"] });
  assert.equal(find(page.els.hero, "h-count")[0].textContent, "now, ends 9:45");
  assert.equal(find(page.els.hero, "h-bar")[0].children[0].style.width, "33.3%");
  assert.equal(page.calls.actions.join.hidden, false);
  assert.equal(page.calls.actions.join.text, "Join Meet");
  page.calls.actions.join.on();
  assert.deepEqual(page.calls.opened, ["https://meet.google.com/abc-defg-hij"]);
  const g = page.def.glance({ data, config: CFG, now: new Date(at) });
  assert.equal(g.text, "now");
  assert.equal(g.sub, "Standup\nnow, ends 9:45");
  assert.equal(g.progress, 33);
});

test("Page: countdowns and the tray's four characters", () => {
  const { run } = load({ now: NOW });
  const ev = (mins, len = 30) => ({ s: NOW + mins * 60000, e: NOW + (mins + len) * 60000 });
  const cd = (mins) => run("countdown")(ev(mins), NOW);
  assert.equal(cd(0.5), "starting now");
  assert.equal(cd(12), "in 12 min");
  assert.equal(cd(60), "in 1 h");
  assert.equal(cd(125), "in 2 h 5 min");
  // Later today (Hà Nội): still in hours. Tomorrow and later: the day and time.
  assert.equal(cd(14 * 60), "in 14 h");
  assert.equal(cd(25 * 60 + 30), "Tomorrow 9:30");
  assert.equal(cd(3 * 24 * 60), "Thu 8:00");
  assert.equal(cd(-5), "now, ends 8:25");
  assert.deepEqual([-5, 12, 125, 3 * 24 * 60].map((m) => run("short")(ev(m), NOW)), ["now", "12m", "2h", "3d"]);
  const vi = load({ now: NOW, locale: "vi-VN" });
  assert.equal(vi.run("countdown")(ev(12), NOW), "12 phút nữa");
  assert.equal(vi.run("countdown")(ev(125), NOW), "2 giờ 5 phút nữa");
  assert.equal(vi.run("short")(ev(12), NOW), "12ph");
  assert.ok(["now", "12m", "2h", "3d", "đang", "12ph", "2g", "3ng", "free", "rảnh", "99d", "99ng"].every((s) => [...s].length <= 4));
});

test("Page: the glance: next meeting, soon in amber, nothing ahead, nothing to show", async () => {
  const page = load({ now: NOW });
  const data = await loadAll(page, CFG, feeds);
  const g = page.def.glance({ data, config: CFG, now: new Date(NOW) });
  assert.deepEqual({ ...g }, { emoji: "📅", text: "1h", sub: "Standup\n9:30–9:45 · in 1 h 30 min", level: "ok", stage: "idle", tooltip: "Standup\n9:30–9:45 · in 1 h 30 min" });
  const soon = page.def.glance({ data, config: CFG, now: new Date(Z("2026-11-09T02:26:00Z")) });
  assert.equal(soon.level, "warn");
  assert.equal(soon.stage, "alert");
  assert.equal(soon.text, "4m");
  // Saturday: nothing with a time in one day.
  const sat = page.def.glance({ data, config: { ...CFG, days: 1 }, now: new Date(Z("2026-11-14T03:00:00Z")) });
  assert.equal(sat.text, "free");
  assert.equal(sat.sub, "No more meetings today");
  assert.equal(page.def.glance({ data: null, config: CFG, now: new Date(NOW) }), null);
  // Small sizes show what to set, or why nothing loaded, instead of the notice.
  assert.deepEqual({ ...page.def.glance({ data: null, config: {}, now: new Date(NOW) }) }, { emoji: "📅", text: "⚙", sub: "Add a calendar link in settings", level: "warn", stage: "none" });
  const failed = page.def.glance({ data: {}, config: CFG, now: new Date(NOW), status: { error: { code: "HTTP_ERROR", message: "HTTP 500" } } });
  assert.deepEqual([failed.text, failed.sub, failed.level, failed.stage], ["!", "HTTP 500", "error", "none"]);
});

test("Page: no calendars: a notice says what to set; failed calendars are named", async () => {
  const page = load({ now: NOW });
  page.def.render({ data: null, config: {}, status: { parts: {} }, now: new Date(NOW), first: true, changed: ["init"] });
  assert.equal(page.els.notice.hidden, false);
  assert.match(page.els.notice.textContent, /Secret address|secret address/);
  const data = await loadAll(page, CFG, feeds);
  const [g, o] = page.def.source.each(CFG);
  const status = { parts: { [g.key]: { error: null }, [o.key]: { error: { code: "HTTP_ERROR", message: "HTTP 500" } } } };
  page.def.render({ data, config: CFG, status, now: new Date(NOW), first: false, changed: ["status"] });
  assert.equal(page.els.notice.hidden, false);
  assert.equal(page.els.notice.textContent, "Client: HTTP 500");
  // Every calendar failed and nothing is kept: the card's own error line says it, not the notice too.
  page.def.render({ data: {}, config: CFG, status: { parts: { [g.key]: status.parts[o.key], [o.key]: status.parts[o.key] } }, now: new Date(NOW), first: false, changed: ["status"] });
  assert.equal(page.els.notice.hidden, true);
});

test("Reminders: the next twelve meetings' alarms, in slots by time, set once, moved when the data changes", async () => {
  const page = load({ now: NOW });
  const data = await loadAll(page, CFG, feeds);
  page.def.onData({ data, config: CFG, complete: true, mode: "card", runner: true });
  const set = page.calls.alarms;
  assert.equal(set.length, 12);
  assert.deepEqual(set.map((a) => a.name), Array.from({ length: 12 }, (_, i) => `r${i}`));
  assert.deepEqual({ ...set[0] }, { name: "r0", at: Z("2026-11-09T02:20:00Z"), title: "Standup", body: "Starts at 9:30–9:45 (in 10 min)" });
  assert.equal(set[1].title, "Lunch with Minh");
  assert.equal(set[1].body, "Starts at 12:00–13:00 (in 10 min)\nPhở 10, Lý Quốc Sư");
  // No all-day events, in time order.
  assert.ok(set.every((a) => a.title !== "Team offsite"));
  assert.ok(set.every((a, i) => i === 0 || a.at >= set[i - 1].at));
  // Nothing changed: nothing asked again at the next tick.
  page.def.onTick({ data, config: CFG, runner: true });
  assert.equal(page.calls.alarms.length, 12);
  // Off: every slot cancelled.
  page.def.onTick({ data, config: { ...CFG, remind: 0 }, runner: true });
  assert.deepEqual(page.calls.cancels, Array.from({ length: 12 }, (_, i) => `r${i}`));
  // A panel never sets them.
  const panel = load({ now: NOW });
  panel.win.host.mode = "panel";
  panel.def.onTick({ data, config: CFG, runner: true });
  assert.equal(panel.calls.alarms.length, 0);
});

test("Reminders: a reminder already past is not set; few meetings leave the other slots cancelled", async () => {
  const page = load({ now: Z("2026-11-09T02:25:00Z") });
  const data = await loadAll(page, CFG, feeds);
  const list = [...page.run("remindersOf")(data, CFG, Z("2026-11-09T02:25:00Z"))];
  // Standup at 09:30 reminded at 09:20: gone; the next is lunch.
  assert.equal(list[0].title, "Lunch with Minh");
  const one = { calendars: [{ url: "__glyx_secret_calendars_0_url__" }], remind: 5 };
  const feed = "BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:1\nDTSTART:20261109T040000Z\nDTEND:20261109T050000Z\nSUMMARY:Only one\nEND:VEVENT\nEND:VCALENDAR";
  const d1 = await loadAll(page, one, () => answer(feed));
  page.def.onTick({ data: d1, config: one, runner: true });
  assert.deepEqual(page.calls.alarms.map((a) => [a.name, iso(a.at), a.title]), [["r0", "2026-11-09T03:55:00Z", "Only one"]]);
  assert.deepEqual(page.calls.cancels, Array.from({ length: 11 }, (_, i) => `r${i + 1}`));
});

test("Reminders without the host's alarms: said by the page in their minute, once", async () => {
  const at = Z("2026-11-09T02:20:30Z");
  const page = load({ now: at, alarm: false });
  const data = await loadAll(page, CFG, feeds);
  page.def.onTick({ data, config: CFG, runner: true });
  page.def.onTick({ data, config: CFG, runner: true });
  assert.deepEqual(page.calls.notify, [{ title: "Standup", body: "Starts at 9:30–9:45" }]);
  assert.equal(page.calls.alarms.length, 0);
  // Not the runner: nothing.
  const other = load({ now: at, alarm: false });
  other.def.onTick({ data, config: CFG, runner: false });
  assert.equal(other.calls.notify.length, 0);
});
