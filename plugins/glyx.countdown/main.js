// Countdown: how long until the dates the user lists, the nearest large, the rest under it.
// A date is written as one line (manifest.config.events): once, every year, every lunar year
// (Lunar from /_sdk/lunar.js), every month, every lunar month, some days of the week, or every
// day, with or without a time of day. Reminders are the host's alarms, set ahead for the next
// occurrence of each date that asks for one, so they come while the dashboard is hidden too.
let cfg = { events: [], upcoming: 4, remindAt: "08:00" };

const STR = {
  today: { en: "Today", vi: "Hôm nay" },
  now: { en: "Now", vi: "Bây giờ" },
  day: { en: "day", vi: "ngày" },
  days: { en: "days", vi: "ngày" },
  hour: { en: "h", vi: "giờ" },
  min: { en: "min", vi: "phút" },
  sec: { en: "s", vi: "giây" },
  inDays: { en: "in {n} days", vi: "còn {n} ngày" },
  tomorrow: { en: "tomorrow", vi: "ngày mai" },
  inHm: { en: "in {h}h {m}m", vi: "còn {h} giờ {m} phút" },
  inM: { en: "in {m} min", vi: "còn {m} phút" },
  al: { en: "{d} lunar", vi: "{d} ÂL" },
  everyYear: { en: "every year", vi: "hằng năm" },
  everyLunarYear: { en: "every lunar year", vi: "hằng năm âm lịch" },
  everyMonth: { en: "every month", vi: "hằng tháng" },
  everyLunarMonth: { en: "every lunar month", vi: "mỗi tháng âm lịch" },
  everyWeek: { en: "every week", vi: "hằng tuần" },
  everyDay: { en: "every day", vi: "hằng ngày" },
  remindIn: { en: "In {n} days · {when}", vi: "Còn {n} ngày · {when}" },
  remindTomorrow: { en: "Tomorrow · {when}", vi: "Ngày mai · {when}" },
  remindToday: { en: "Today · {when}", vi: "Hôm nay · {when}" },
  empty: { en: "Add the dates to count down to in the widget's settings", vi: "Thêm các mốc cần đếm ngược trong cài đặt của widget" },
  bad: { en: "Not a date: {date}", vi: "Không hiểu mốc: {date}" },
  nowShort: { en: "Now", vi: "Nay" },
  newYear: { en: "New Year", vi: "Năm mới" },
  tet: { en: "Lunar New Year (Tết)", vi: "Tết Nguyên Đán" },
};
const T = host.strings(STR);
const el = host.el;

const DAY = 86400000;
/** The host allows 16 alarms per widget; the nearest 14 reminders are set ahead. */
const SLOTS = 14;
/** How far ahead a reminder is set, ms: within what the host keeps (366 days). */
const AHEAD = 365 * 86400000;

// ---- Reading a date line ----

const TIME = String.raw`(?:\s+(\d{1,2}):(\d{2}))?`;
const ONCE = new RegExp(String.raw`^(\d{4})-(\d{1,2})-(\d{1,2})${TIME}$`);
const YEARLY = new RegExp(String.raw`^(\d{1,2})-(\d{1,2})${TIME}$`);
const MONTHLY = new RegExp(String.raw`^\*-(\d{1,2})${TIME}$`);
// "L 03-10" every lunar year, "L 2027-03-10" once, "L *-15" every lunar month; "âm" for "L".
const LUNAR = new RegExp(String.raw`^(?:L|âm)\s*(?:(\d{4})-)?(\d{1,2}|\*)-(\d{1,2})${TIME}$`, "i");
const DAILY = /^(\d{1,2}):(\d{2})$/;
// mon…sun as JS numbers them (0 is Sunday), and the Vietnamese T2…T7, CN.
const WEEKDAY = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6, cn: 0, t2: 1, t3: 2, t4: 3, t5: 4, t6: 5, t7: 6 };
const WD = "sun|mon|tue|wed|thu|fri|sat|cn|t[2-7]";
const WEEKLY = new RegExp(String.raw`^(${WD})(?:\s*-\s*(${WD}))?${TIME}$`, "i");

/** A time of day as minutes, or null for none; undefined when it is not one (25:00). */
function minutesOf(h, m) {
  if (h == null) return null;
  return +h < 24 && +m < 60 ? +h * 60 + +m : undefined;
}

/**
 * What a date line means: `{ kind, …, at }` with `at` the minutes into the day, or null for the
 * whole day. Kinds: once, yearly, lunar (a month every lunar year, or once with `year`),
 * lunarMonthly, monthly, weekly (`days`, a set of weekday numbers), daily. null when it is none.
 */
function parse(text) {
  const s = String(text ?? "").trim().replace(/\s+/g, " ");
  let m, p;
  if ((m = ONCE.exec(s))) p = { kind: "once", year: +m[1], month: +m[2], day: +m[3], at: minutesOf(m[4], m[5]) };
  else if ((m = YEARLY.exec(s))) p = { kind: "yearly", month: +m[1], day: +m[2], at: minutesOf(m[3], m[4]) };
  else if ((m = MONTHLY.exec(s))) p = { kind: "monthly", day: +m[1], at: minutesOf(m[2], m[3]) };
  else if ((m = LUNAR.exec(s))) {
    const at = minutesOf(m[4], m[5]);
    p = m[2] === "*" ? (m[1] ? null : { kind: "lunarMonthly", day: +m[3], at }) : { kind: "lunar", year: m[1] ? +m[1] : null, month: +m[2], day: +m[3], at };
  } else if ((m = DAILY.exec(s))) p = { kind: "daily", at: minutesOf(m[1], m[2]) };
  else if ((m = WEEKLY.exec(s))) {
    const a = WEEKDAY[m[1].toLowerCase()];
    const b = m[2] == null ? a : WEEKDAY[m[2].toLowerCase()];
    const days = new Set();
    // "fri-mon" wraps over the weekend.
    for (let d = a; ; d = (d + 1) % 7) {
      days.add(d);
      if (d === b) break;
    }
    p = { kind: "weekly", days, at: minutesOf(m[3], m[4]) };
  }
  if (!p || p.at === undefined) return null;
  if ("month" in p && (p.month < 1 || p.month > 12)) return null;
  if ("day" in p && (p.day < 1 || p.day > (p.kind.startsWith("lunar") ? 30 : 31))) return null;
  return p;
}

// ---- Days a date falls on ----

const lunarOf = (d) => Lunar.fromSolar(d.getDate(), d.getMonth() + 1, d.getFullYear());

/** The solar day of lunar `day`/`month` in lunar `year`; the 30th of a 29-day month is the 29th. */
function lunarDate(day, month, year) {
  let s = Lunar.toSolar(day, month, year);
  if (s && day === 30 && Lunar.fromSolar(s.day, s.month, s.year).day !== 30) s = Lunar.toSolar(29, month, year);
  return s && new Date(s.year, s.month - 1, s.day);
}

const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const lastOfMonth = (d) => new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();

/** Whether day `d` (local midnight) is one a repeating date of the kinds scanned day by day falls on. */
function fallsOn(p, d) {
  switch (p.kind) {
    case "daily":
      return true;
    case "weekly":
      return p.days.has(d.getDay());
    case "monthly":
      // The 31st of a 30-day month is its last day, as payday is.
      return d.getDate() === Math.min(p.day, lastOfMonth(d));
    case "lunarMonthly": {
      const l = lunarOf(d);
      return l.day === p.day || (p.day === 30 && l.day === 29 && lunarOf(addDays(d, 1)).day === 1);
    }
  }
  return false;
}

/** Every day in [from, to) the date falls on, in order (local midnights). */
function daysIn(p, from, to) {
  const years = [];
  for (let y = from.getFullYear() - 1; y <= to.getFullYear(); y++) years.push(y);
  // A day its month lacks that year (29 February in a common year) is skipped.
  const real = (d, day) => d.getDate() === day;
  let out;
  if (p.kind === "once") out = [new Date(p.year, p.month - 1, p.day)].filter((d) => real(d, p.day));
  else if (p.kind === "yearly") out = years.map((y) => new Date(y, p.month - 1, p.day)).filter((d) => real(d, p.day));
  else if (p.kind === "lunar") out = (p.year ? [p.year] : years).map((y) => lunarDate(p.day, p.month, y));
  else {
    out = [];
    for (let d = from; d < to; d = addDays(d, 1)) if (fallsOn(p, d)) out.push(d);
  }
  return out.filter((d) => d && !isNaN(d) && d >= from && d < to).sort((a, b) => a - b);
}

// Day-by-day kinds come again within 31 days; the others are worked out per year.
const scanned = (p) => !["once", "yearly", "lunar"].includes(p.kind);
/** The wall time of an occurrence: its day at its time, or at midnight for a whole day. */
const timeOf = (p, day) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, p.at ?? 0);

/**
 * The next occurrence on or after `now` (a wall-clock Date): a whole day counts until it ends,
 * a time until it comes. `{ day, at }` (`at` the wall time), or null when it never comes again.
 */
function next(p, now) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const spans = scanned(p) ? [[today, addDays(today, 64)]] : [[today, addDays(today, 2 * 366)], [addDays(today, 2 * 366), addDays(today, 9 * 366)]];
  for (const [from, to] of spans) {
    for (const day of daysIn(p, from, to)) {
      const at = timeOf(p, day);
      if (p.at == null ? day >= today : at > now) return { day, at };
    }
  }
  return null;
}

/** The occurrence before the next one, for how much of the wait has gone; null when none. */
function previous(p, now, upcoming) {
  if (p.kind === "once" || (p.kind === "lunar" && p.year)) return null;
  const end = upcoming.day;
  const back = scanned(p) ? 64 : 9 * 366;
  const days = daysIn(p, addDays(end, -back), end);
  const day = days[days.length - 1];
  return day ? { day, at: timeOf(p, day) } : null;
}

// ---- Time ----

/** Now on the wall clock of the user's time zone (host.timeZone), as a local Date. */
function wallNow(now = new Date()) {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone: host.timeZone, year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric", hourCycle: "h23" });
  const v = Object.fromEntries(f.formatToParts(now).map((x) => [x.type, Number(x.value)]));
  return new Date(v.year, v.month - 1, v.day, v.hour, v.minute, v.second);
}
/** The instant of a wall time, from now's: what an alarm is set to. */
const instantOf = (wall, nowWall, now = Date.now()) => now + (wall - nowWall);

/**
 * The name of a date left without one: the two the widget starts with (the manifest's default,
 * which named them in Vietnamese in an English Glyx too) in the UI's language, any other as typed.
 */
function unnamed(p, date) {
  const first = p.month === 1 && p.day === 1;
  return first && p.kind === "yearly" ? T("newYear") : first && p.kind === "lunar" && p.year == null ? T("tet") : date;
}

/** The dates, each with its next occurrence, nearest first; ones that never come again left out. */
function occurrences(now) {
  return (cfg.events || [])
    .map((e, i) => {
      const p = parse(e.date);
      const o = p && next(p, now);
      return o && { i, p, label: String(e.label || unnamed(p, e.date)).trim(), remind: e.remind, ...o };
    })
    .filter(Boolean)
    .sort((a, b) => a.at - b.at || a.i - b.i);
}

/** Days from today to the occurrence's day. */
const daysTo = (o, now) => Math.round((o.day - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / DAY);

/**
 * How long until an occurrence as the hero shows it: `{ today }` on a whole day's own day, else
 * `{ parts: [[number, unit]…] }`: days (and hours under a week for a timed one), hours and
 * minutes under a day, minutes and seconds under an hour.
 */
function left(o, now) {
  if (o.p.at == null) {
    const n = daysTo(o, now);
    return n === 0 ? { today: true } : { parts: [[n, T(n === 1 ? "day" : "days")]] };
  }
  const s = Math.max(0, Math.floor((o.at - now) / 1000));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (s === 0) return { today: true };
  if (d >= 7) return { parts: [[d, T("days")]] };
  if (d >= 1) return { parts: [[d, T(d === 1 ? "day" : "days")], [h, T("hour")]] };
  if (h >= 1) return { parts: [[h, T("hour")], [m, T("min")]] };
  return { parts: [[m, T("min")], [s % 60, T("sec")]] };
}

/** The short form beside a row: "today", "tomorrow", "in 12 days", "in 3h 20m". */
function short(o, now) {
  if (o.p.at != null && o.at - now < DAY) {
    const mins = Math.max(0, Math.ceil((o.at - now) / 60000));
    if (!mins) return T("today");
    return mins < 60 ? T("inM", { m: mins }) : T("inHm", { h: Math.floor(mins / 60), m: mins % 60 });
  }
  const n = daysTo(o, now);
  return n === 0 ? T("today") : n === 1 ? T("tomorrow") : T("inDays", { n });
}

const formats = new Map();
const fmt = (opts, d) => {
  const id = `${host.locale} ${JSON.stringify(opts)}`;
  let f = formats.get(id);
  if (!f) formats.set(id, (f = new Intl.DateTimeFormat(host.locale, opts)));
  return f.format(d);
};
const hhmm = (min) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

/** "Thứ Năm, 12/2/2027 · 6/1 ÂL · 08:00", the date of an occurrence as its line under the name says it. */
function whenText(o, { year = true } = {}) {
  const d = o.day;
  const date = host.t({
    en: fmt({ weekday: "short", day: "numeric", month: "short", ...(year ? { year: "numeric" } : {}) }, d),
    vi: `${fmt({ weekday: "long" }, d)}, ${d.getDate()}/${d.getMonth() + 1}${year ? `/${d.getFullYear()}` : ""}`,
  });
  const parts = [date];
  if (o.p.kind.startsWith("lunar")) {
    const l = lunarOf(d);
    parts.push(T("al", { d: `${l.day}/${l.month}${l.leap ? "N" : ""}` }));
  }
  if (o.p.at != null) parts.push(hhmm(o.p.at));
  return parts.join(" · ");
}

const REPEAT = { yearly: "everyYear", lunar: "everyLunarYear", monthly: "everyMonth", lunarMonthly: "everyLunarMonth", weekly: "everyWeek", daily: "everyDay" };
const repeatText = (p) => (p.kind === "lunar" && p.year ? "" : REPEAT[p.kind] ? T(REPEAT[p.kind]) : "");

// ---- Reminders ----

/** "HH:MM" as minutes, or 08:00. */
function remindMinutes() {
  const m = DAILY.exec(String(cfg.remindAt || "").trim());
  const v = m && minutesOf(m[1], m[2]);
  return v == null ? 8 * 60 : v;
}

/**
 * The reminders to set ahead: each date with a `remind` (days before; 0 on the day) for its next
 * occurrence, and for the one after it when the next one's reminder has already passed. A whole
 * day is reminded at `remindAt`. Nearest first, at most SLOTS. `at` is a wall time.
 */
function reminders(now) {
  const out = [];
  const at = remindMinutes();
  for (const o of occurrences(now)) {
    const n = Number(o.remind);
    if (o.remind === "" || o.remind == null || !Number.isFinite(n) || n < 0) continue;
    let cur = o;
    for (let tries = 0; cur && tries < 2; tries++) {
      const base = cur.p.at == null ? new Date(cur.day.getFullYear(), cur.day.getMonth(), cur.day.getDate(), 0, at) : cur.at;
      const when = new Date(base.getFullYear(), base.getMonth(), base.getDate() - Math.round(n), base.getHours(), base.getMinutes());
      if (when > now) {
        const w = whenText(cur);
        const body = n === 0 ? T("remindToday", { when: w }) : n === 1 ? T("remindTomorrow", { when: w }) : T("remindIn", { n: Math.round(n), when: w });
        out.push({ at: when, title: o.label, body });
        break;
      }
      // Its reminder has gone by: the next occurrence's.
      const after = next(cur.p, new Date(cur.at.getTime() + (cur.p.at == null ? DAY : 60000)));
      cur = after && { ...cur, ...after };
    }
  }
  // One over a year ahead waits (the host keeps no alarm further than that, and refused it):
  // it is set once it is nearer.
  return out.filter((r) => r.at - now <= AHEAD).sort((a, b) => a.at - b.at).slice(0, SLOTS);
}

const alarmSet = [];
let alarms = !!host.alarm && (!host.supports || host.supports("alarm"));
function syncAlarms() {
  if (!alarms || host.mode === "panel") return;
  const nowWall = wallNow();
  const want = reminders(nowWall);
  for (let i = 0; i < SLOTS; i++) {
    const r = want[i];
    const at = r && instantOf(r.at, nowWall);
    // Keyed by the wall time: the instant worked out from it moves by milliseconds each minute.
    const key = r ? `${+r.at} ${r.title} ${r.body}` : "";
    if (alarmSet[i] === key) continue;
    alarmSet[i] = key;
    // One refused is tried again at the next look (its slot forgotten): a refusal used to end
    // every reminder until the page was loaded again, the ones that repeat with it.
    (r ? host.alarm.set(`r${i}`, at, { title: r.title, body: r.body }) : host.alarm.cancel(`r${i}`)).catch(() => alarmSet[i] === key && (alarmSet[i] = null));
  }
}

// ---- Drawing ----

function heroOf(o, now) {
  const box = document.getElementById("hero");
  const l = left(o, now);
  const num = document.getElementById("num");
  num.replaceChildren(
    ...(l.today
      ? [el("span", "hero-num today", o.p.at == null ? T("today") : T("now"))]
      : l.parts.map(([n, unit]) => el("span", "pair", el("span", "hero-num", String(n)), el("span", "unit", unit)))),
  );
  document.getElementById("name").textContent = o.label;
  const rep = repeatText(o.p);
  document.getElementById("when").textContent = whenText(o) + (rep ? ` · ${rep}` : "");
  box.classList.toggle("is-today", !!l.today);

  // How much of the wait since the last time has gone.
  const prev = previous(o.p, now, o);
  const bar = document.getElementById("bar");
  bar.hidden = !prev;
  if (prev) {
    const done = Math.min(1, Math.max(0, (now - prev.at) / (o.at - prev.at || 1)));
    bar.firstElementChild.style.width = `${(l.today ? 1 : done) * 100}%`;
  }
  box.title = `${o.label}\n${whenText(o)}`;
}

function draw(now = wallNow()) {
  const list = occurrences(now);
  const bad = (cfg.events || []).filter((e) => !parse(e.date)).map((e) => String(e.date || ""));
  document.getElementById("hero").hidden = !list.length;
  const empty = document.getElementById("empty");
  empty.hidden = !!list.length;
  empty.textContent = bad.length ? T("bad", { date: bad[0] }) : T("empty");
  if (list.length) heroOf(list[0], now);
  const rows = list.slice(1, 1 + Math.max(0, cfg.upcoming ?? 4));
  document.getElementById("rows").replaceChildren(
    ...rows.map((o) => {
      const li = el("li", daysTo(o, now) === 0 ? "now" : "");
      li.append(el("span", "n", o.label), el("small", "", whenText(o, { year: o.day.getFullYear() !== now.getFullYear() })), el("b", "", short(o, now)));
      li.title = `${o.label}\n${whenText(o)}`;
      return li;
    }),
  );
  document.getElementById("foot").textContent = bad.length && list.length ? T("bad", { date: bad[0] }) : "";
  syncAlarms();
}

/** The tray's and pills' line: the nearest date's name and how long until it. */
function glanceOf(now) {
  const o = occurrences(now)[0];
  if (!o) return null;
  const l = left(o, now);
  let text;
  if (l.today) text = T("nowShort");
  else if (o.p.at == null || o.at - now >= DAY) text = String(daysTo(o, now));
  else {
    const mins = Math.ceil((o.at - now) / 60000);
    text = mins < 60 ? `${mins}${host.t({ en: "m", vi: "p" })}` : `${Math.floor(mins / 60)}h`;
  }
  return {
    emoji: l.today ? "🎉" : "⏳",
    text,
    sub: `${o.label}\n${short(o, now)}`,
    tooltip: `${o.label}: ${short(o, now)} · ${whenText(o)}`,
  };
}

/** Seconds while the nearest timed date is under an hour away (its minutes and seconds show). */
function tickOf() {
  const now = wallNow();
  const o = occurrences(now)[0];
  return o && o.p.at != null && o.at - now < 3600000 ? "second" : "minute";
}

host.setHeader?.({ refresh: false });
host.widget({
  // Nothing to load: the clock. The host ticks a widget in the tray or a pill while hidden too.
  source: { from: "clock" },
  tick: ({ config }) => {
    cfg = Object.assign(cfg, config);
    return tickOf();
  },
  render({ config }) {
    cfg = Object.assign(cfg, config);
    draw();
  },
  // A reminder rang, or time went on while the card is not drawn (Glyx in the tray): the slots
  // move on to the next ones. They were set only as the card drew, so Tuesday's 17:30 was never
  // set after Monday's rang unseen.
  onAlarm({ config, runner }) {
    cfg = Object.assign(cfg, config);
    if (runner) syncAlarms();
  },
  onTick({ config, runner }) {
    cfg = Object.assign(cfg, config);
    if (runner) syncAlarms();
  },
  glance({ config }) {
    cfg = Object.assign(cfg, config);
    return glanceOf(wallNow());
  },
});
