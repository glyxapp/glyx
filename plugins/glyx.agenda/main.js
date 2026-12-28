// Agenda: the user's meetings from calendar subscription links (iCalendar / ICS), such as Google
// Calendar's "secret address in iCal format" or Outlook's published ICS link. No sign-in: the
// link is the key, read like a feed, so it is a secret of the widget (Credential Manager, never
// glyx.yml): the page only holds its stand-in, which the host turns into the address as it
// fetches (and webcal:// into https://). Each calendar is a part of the source, loaded, cached and
// failing on its own; ics.js reads it and expands its recurring events over the next weeks, so
// what the host keeps is a short list of occurrences (instants), never the whole feed, and a
// change of the days shown, all-day events or colours is only drawn.
//
// The card: what is on now or next with a countdown and a Join button for Teams, Meet, Zoom or
// Webex, then the days ahead (Today, Tomorrow, weekdays). The tray, pills and the smallest sizes
// show the next meeting and when. A reminder comes some minutes before each meeting through the
// host's alarms, so it rings while the dashboard is hidden or this page is not running.

const DAY = 86400000;
const MIN = 60000;
/** How far ahead a load expands, from yesterday: more than the 30 days the option allows, so a
 * cache a few days old still covers the days shown (`valid`). */
const HORIZON = 45 * DAY;
/** Occurrences kept per calendar: a busy calendar's month and a half fits; the host keeps at most
 * 512 KB per entry. */
const MAX_EVENTS = 600;
/** Alarms set ahead for reminders, named r0..r11; the host allows 16 per widget. */
const SLOTS = 12;

const STR = {
  today: { en: "Today", vi: "Hôm nay" },
  tomorrow: { en: "Tomorrow", vi: "Ngày mai" },
  now: { en: "Now", vi: "Đang diễn ra" },
  next: { en: "Next", vi: "Sắp tới" },
  nowShort: { en: "now", vi: "đang" },
  nowEnds: { en: "now, ends {time}", vi: "đang diễn ra, đến {time}" },
  starting: { en: "starting now", vi: "bắt đầu ngay" },
  inMin: { en: "in {n} min", vi: "{n} phút nữa" },
  inHour: { en: "in {h} h", vi: "{h} giờ nữa" },
  inHourMin: { en: "in {h} h {m} min", vi: "{h} giờ {m} phút nữa" },
  minShort: { en: "{n}m", vi: "{n}ph" },
  hourShort: { en: "{n}h", vi: "{n}g" },
  dayShort: { en: "{n}d", vi: "{n}ng" },
  free: { en: "free", vi: "rảnh" },
  allDay: { en: "All day", vi: "Cả ngày" },
  dayOf: { en: "Day {i}/{n}", vi: "Ngày {i}/{n}" },
  untitled: { en: "(No title)", vi: "(Không có tiêu đề)" },
  nothing: { en: "No meetings in the next {n} days", vi: "Không có cuộc họp nào trong {n} ngày tới" },
  nothing1: { en: "No more meetings today", vi: "Hôm nay không còn cuộc họp nào" },
  join: { en: "Join {app}", vi: "Vào {app}" },
  joinMeeting: { en: "Join the meeting", vi: "Vào cuộc họp" },
  setup: {
    en: "Add a calendar link in the widget's settings: Google Calendar's secret address in iCal format, or Outlook's published ICS link.",
    vi: "Thêm liên kết lịch trong cài đặt widget: địa chỉ bí mật ở định dạng iCal của Google Calendar, hoặc liên kết ICS đã xuất bản của Outlook.",
  },
  setupShort: { en: "Add a calendar link in settings", vi: "Thêm liên kết lịch trong cài đặt" },
  failed1: { en: "{list}", vi: "{list}" },
  failed: { en: "{n} calendars failed: {list}", vi: "{n} lịch bị lỗi: {list}" },
  gone: {
    en: "The link no longer works (HTTP {status}): copy it again from the calendar's settings",
    vi: "Liên kết không còn dùng được (HTTP {status}): hãy chép lại từ cài đặt của lịch",
  },
  notIcs: {
    en: "This link is not an iCalendar (.ics) feed: use the iCal / ICS address, not the calendar's web page",
    vi: "Liên kết này không phải lịch iCalendar (.ics): hãy dùng địa chỉ iCal / ICS, không phải trang web của lịch",
  },
  tooLarge: {
    en: "This calendar is larger than 5 MB, more than the widget can read",
    vi: "Lịch này lớn hơn 5 MB, quá giới hạn widget đọc được",
  },
  remindBody: { en: "Starts at {time} (in {n} min)", vi: "Bắt đầu lúc {time} (còn {n} phút)" },
  remindNow: { en: "Starts at {time}", vi: "Bắt đầu lúc {time}" },
  calendarN: { en: "Calendar {n}", vi: "Lịch {n}" },
};
const T = host.strings(STR);
const el = host.el;

const APPS = { teams: "Teams", meet: "Meet", zoom: "Zoom", webex: "Webex" };

// --- calendars and loading ------------------------------------------------------------------

/**
 * The calendars of a config whose link is set on this PC: the link as the page gets it (the
 * stand-in of the row's secret, "__glyx_secret_calendars_0_url__", passed whole to fetch; the
 * page never reads it), its part key (a hash of that, short and saying nothing of the link), its
 * place, and its name and colour as set. A colour not set takes the theme's series colour of its
 * place.
 */
function calsOf(cfg) {
  const seen = new Set();
  const out = [];
  for (const [i, c] of (Array.isArray(cfg?.calendars) ? cfg.calendars : []).entries()) {
    const url = typeof c?.url === "string" ? c.url.trim() : "";
    if (!url || seen.has(url)) continue;
    seen.add(url);
    out.push({
      url,
      row: i,
      key: host.hash(url, 12),
      name: typeof c.name === "string" ? c.name.trim() : "",
      color: typeof c.color === "string" && /^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(c.color) ? c.color : `var(--series-${(out.length % 6) + 1})`,
    });
  }
  return out;
}

/** The viewer's zone, as ics.js works with it. */
let zoneCache = null;
function viewZone() {
  const name = icsIsZone(host.timeZone) ? host.timeZone : "UTC";
  if (zoneCache?.id !== name) zoneCache = icsIanaZone(name);
  return zoneCache;
}
/** "YYYY-MM-DD" of an instant in the viewer's zone. */
const dayKeyOf = (t) => icsDayKey(icsWall(t, viewZone()));
/** The instant the viewer's day `key` starts. */
const dayStart = (key) => icsInstant(Date.parse(`${key}T00:00:00Z`), viewZone());
/** The key `n` days after `key`. */
const addDays = (key, n) => icsDayKey(Date.parse(`${key}T00:00:00Z`) + n * DAY);

/**
 * Whose calendar a feed is, when it says: Google names a person's own calendar by their address
 * (X-WR-CALNAME), and the meetings that person declined are left out, as Google Calendar's own
 * agenda does. Other calendars (a shared one, Outlook's) do not say, and keep every meeting.
 */
const ownerOf = (cal) => (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cal.name || "") ? cal.name.toLowerCase() : null);

/** A calendar as named: as set, else as its feed names itself, else by its place. */
const calName = (c, data) => c.name || data?.[c.key]?.name || T("calendarN", { n: c.row + 1 });

/** A location that only names the meeting app, or is its link: the Join button says it. */
const appOnly = (where, join) => !where || (join && where.includes(join)) || /^https?:\/\/\S+$/i.test(where) ||
  /^(microsoft teams( meeting)?|teams|google meet|zoom( meeting)?|webex( meeting)?)$/i.test(where);

/**
 * One calendar's occurrences from yesterday to HORIZON, as kept: { id, t (title), w (where),
 * j (join link), k (its app), s, e (epoch ms), a (all day), sd, ed (its days, the end
 * exclusive) }. Declined meetings and the description are left out.
 */
function compact(list, owner) {
  const out = [];
  for (const o of list) {
    if (owner && o.attendees.some((a) => a.email === owner && a.partstat === "DECLINED")) continue;
    const join = icsJoinLink(o.conference, o.where, o.desc, o.url);
    const ev = { id: host.hash(`${o.uid}|${o.start}`, 9), t: o.title.slice(0, 200), s: o.start, e: o.end };
    if (!appOnly(o.where, join?.url)) ev.w = o.where.replace(/\s+/g, " ").slice(0, 160);
    if (join) Object.assign(ev, { j: join.url, k: join.kind });
    if (o.allDay) Object.assign(ev, { a: 1, sd: o.startDay, ed: o.endDay });
    out.push(ev);
    if (out.length >= MAX_EVENTS) break;
  }
  return out;
}

/** Loads one calendar: its feed, read and expanded for the weeks ahead. */
async function load({ part, fetch }) {
  let r;
  try {
    r = await fetch(part.url, { cacheTtl: "5m", headers: { Accept: "text/calendar, text/plain;q=0.9, */*;q=0.5" } });
  } catch (e) {
    if (e?.code === "TOO_LARGE") throw new Error(T("tooLarge"));
    throw e;
  }
  if ([401, 403, 404, 410].includes(r.status)) throw Object.assign(new Error(T("gone", { status: r.status })), { code: "HTTP_ERROR" });
  if (r.status >= 400) throw Object.assign(new Error(`HTTP ${r.status}`), { code: "HTTP_ERROR" });
  let cal;
  try {
    cal = icsParse(r.text);
  } catch {
    throw new Error(T("notIcs"));
  }
  const now = Date.now();
  const from = dayStart(addDays(dayKeyOf(now), -1));
  const to = from + HORIZON;
  const events = compact(icsExpand(cal, { from, to, zone: viewZone().id }), ownerOf(cal));
  return { name: cal.name.slice(0, 80), from, to, events };
}

// --- what is shown ------------------------------------------------------------------------------

/**
 * Every calendar's occurrences still to come or going on, oldest first, with their calendar's
 * name and colour: all-day ones while their last day has not ended (none with `allDay: false`),
 * the same meeting in two calendars once.
 */
function upcoming(data, cfg, now) {
  const today = dayKeyOf(now);
  const seen = new Set();
  const out = [];
  for (const cal of calsOf(cfg)) {
    for (const ev of data?.[cal.key]?.events || []) {
      if (ev.a ? cfg.allDay === false || ev.ed <= today : ev.e <= now) continue;
      const k = `${ev.t}|${ev.s}|${ev.e}`;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push({ ...ev, cal: cal.name || data[cal.key].name || "", color: cal.color });
    }
  }
  return out.sort((a, b) => a.s - b.s || (b.a ? 1 : 0) - (a.a ? 1 : 0) || a.e - b.e);
}

/** What the hero shows: the meeting on now (the one that ends first), else the next one with a
 * time in the days shown; all-day events never. */
function heroOf(list, now, lastDay) {
  const on = list.filter((e) => !e.a && e.s <= now && e.e > now).sort((a, b) => a.e - b.e)[0];
  if (on) return { ev: on, state: "now" };
  const next = list.find((e) => !e.a && e.s > now && dayKeyOf(e.s) <= lastDay);
  return next ? { ev: next, state: "next" } : null;
}

/** The days shown, from today, each with what falls on it; days with nothing are left out. A
 * multi-day all-day event is on each of its days, a meeting on the day it starts (and today
 * while it goes on). */
function daysOf(list, now, count, skip) {
  const today = dayKeyOf(now);
  const out = [];
  for (let i = 0; i < count; i++) {
    const key = addDays(today, i);
    const items = list.filter((e) => e !== skip && (e.a ? e.sd <= key && e.ed > key : dayKeyOf(e.s) === key || (i === 0 && e.s < now && e.e > now)));
    if (items.length) out.push({ key, items });
  }
  return out;
}

const timeFmt = () => new Intl.DateTimeFormat(host.locale, { hour: "numeric", minute: "2-digit", timeZone: viewZone().id });
const time = (t) => timeFmt().format(t);
const range = (e) => (e.a ? T("allDay") : `${time(e.s)}–${time(e.e)}`);

/** "Today", "Tomorrow", or the weekday and date, of a day key. */
function dayLabel(key, today) {
  if (key === today) return T("today");
  if (key === addDays(today, 1)) return T("tomorrow");
  return new Intl.DateTimeFormat(host.locale, { weekday: "long", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${key}T12:00:00Z`));
}
const weekdayShort = (key) => new Intl.DateTimeFormat(host.locale, { weekday: "short", timeZone: "UTC" }).format(new Date(`${key}T12:00:00Z`));

/** When a meeting is, said from now: "now, ends 10:30", "in 12 min", "in 2 h 5 min", "Tomorrow
 * 09:30", "Thu 14:00". */
function countdown(ev, now) {
  if (ev.s <= now) return T("nowEnds", { time: time(ev.e) });
  const mins = Math.ceil((ev.s - now) / MIN);
  if (mins <= 1) return T("starting");
  if (mins < 60) return T("inMin", { n: mins });
  const today = dayKeyOf(now);
  const day = dayKeyOf(ev.s);
  if (mins < 6 * 60 || day === today) {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m ? T("inHourMin", { h, m }) : T("inHour", { h });
  }
  const label = day === addDays(today, 1) ? T("tomorrow") : weekdayShort(day);
  return `${label} ${time(ev.s)}`;
}

/** Up to 4 characters for the tray: "now", "12m", "3h", "2d". */
function short(ev, now) {
  if (ev.s <= now) return T("nowShort");
  const mins = Math.ceil((ev.s - now) / MIN);
  if (mins < 60) return T("minShort", { n: mins });
  if (mins < 24 * 60) return T("hourShort", { n: Math.floor(mins / 60) });
  return T("dayShort", { n: Math.min(99, Math.round(mins / (24 * 60))) });
}

const titleOf = (ev) => ev.t || T("untitled");

/** The view of the data at `now`: what goes on, the hero, the days. */
function model(data, cfg, now) {
  const days = Math.max(1, Math.min(30, Math.round(Number(cfg.days) || 7)));
  const list = upcoming(data, cfg, now);
  const lastDay = addDays(dayKeyOf(now), days - 1);
  const hero = heroOf(list, now, lastDay);
  return { list, hero, days: daysOf(list, now, days, hero?.ev), count: days };
}

// --- drawing --------------------------------------------------------------------------------------

function joinButton(ev, big) {
  const b = el("button", big ? "btn primary h-join" : "jn", big ? T("join", { app: APPS[ev.k] || "" }).trim() : APPS[ev.k] || T("joinMeeting"));
  b.type = "button";
  b.title = T("joinMeeting");
  b.addEventListener("click", (e) => {
    e.stopPropagation();
    host.openUrl(ev.j).catch(() => {});
  });
  return b;
}

function drawHero(m, now) {
  const hero = document.getElementById("hero");
  const h = m.hero;
  hero.classList.toggle("on", h?.state === "now");
  hero.classList.toggle("none", !h);
  if (!h) {
    hero.replaceChildren(el("div", "h-empty", m.count === 1 ? T("nothing1") : T("nothing", { n: m.count })));
    return;
  }
  const ev = h.ev;
  const kick = el("div", "h-kick", el("i", "cdot"), el("span", "", T(h.state === "now" ? "now" : "next")), ev.cal && calsCount > 1 ? el("span", "h-cal", ev.cal) : null);
  kick.style.setProperty("--c", ev.color);
  // Where, how far it has gone, then the countdown's row, which the Join button ends: on a line
  // of its own when the card is tall, at the row's end when it is short (index.html .h-break).
  const parts = [kick, el("div", "h-title", titleOf(ev))];
  if (ev.w) parts.push(el("div", "h-where", ev.w));
  if (h.state === "now") {
    const fill = el("i");
    fill.style.width = `${Math.max(2, Math.min(100, ((now - ev.s) / Math.max(1, ev.e - ev.s)) * 100)).toFixed(1)}%`;
    fill.dataset.anim = "hbar";
    parts.push(el("div", "h-bar", fill));
  }
  parts.push(el("div", "h-row", el("span", `h-count${h.state === "next" && countdown(ev, now).includes(time(ev.s)) ? " abs" : ""}`, countdown(ev, now)), el("span", "h-time", range(ev)), ev.j ? el("i", "h-break") : null, ev.j ? joinButton(ev, true) : null));
  hero.title = `${titleOf(ev)} · ${range(ev)}${ev.w ? ` · ${ev.w}` : ""}`;
  hero.replaceChildren(...parts);
}

function row(ev, key, now) {
  let tm;
  if (ev.a) {
    const n = Math.round((Date.parse(`${ev.ed}T00:00:00Z`) - Date.parse(`${ev.sd}T00:00:00Z`)) / DAY);
    const i = Math.round((Date.parse(`${key}T00:00:00Z`) - Date.parse(`${ev.sd}T00:00:00Z`)) / DAY) + 1;
    tm = el("span", "tm", T("allDay"), n > 1 ? el("small", "", T("dayOf", { i, n })) : null);
  } else {
    tm = el("span", "tm", time(ev.s), el("small", "", time(ev.e)));
  }
  const dot = el("i", "cd");
  const li = el("li", `ev${!ev.a && ev.s <= now ? " now" : ""}${ev.a ? " allday" : ""}`, tm, dot, el("span", "tt", el("b", "", titleOf(ev)), ev.w ? el("span", "", ev.w) : null), ev.j ? joinButton(ev, false) : null);
  li.style.setProperty("--c", ev.color);
  li.dataset.item = ev.id;
  if (ev.j) li.dataset.url = ev.j;
  li.title = `${titleOf(ev)} · ${range(ev)}${ev.cal ? ` · ${ev.cal}` : ""}${ev.w ? `\n${ev.w}` : ""}`;
  return li;
}

function drawDays(m, now) {
  const today = dayKeyOf(now);
  const items = [];
  for (const d of m.days) {
    items.push(el("li", "head", dayLabel(d.key, today)));
    for (const ev of d.items) items.push(row(ev, d.key, now));
  }
  document.getElementById("days").replaceChildren(...items);
}

/** The calendars under the list when there are several: a dot and a name each. */
function drawFoot(cfg, data) {
  const cals = calsOf(cfg);
  const foot = document.getElementById("foot");
  foot.hidden = cals.length < 2;
  foot.replaceChildren(...cals.map((c) => {
    const s = el("span", "", el("i", "cd"), calName(c, data));
    s.style.setProperty("--c", c.color);
    return s;
  }));
}

/** Calendars that failed, named, in the notice; or what to set when there are none. */
function drawNotice(cfg, status, data) {
  const notice = document.getElementById("notice");
  const cals = calsOf(cfg);
  notice.classList.toggle("fail", !!cals.length);
  if (!cals.length) {
    notice.hidden = false;
    notice.textContent = T("setup");
    return;
  }
  const failed = cals
    .filter((c) => status.parts?.[c.key]?.error && status.parts[c.key].error.code !== "PARTIAL")
    .map((c) => `${calName(c, data)}: ${status.parts[c.key].error.message}`);
  // With nothing loaded the card's own error line already says why; the notice names the
  // calendars that failed beside those that show.
  const some = cals.some((c) => data?.[c.key]);
  notice.hidden = !failed.length || !some;
  notice.textContent = failed.length ? T(failed.length === 1 ? "failed1" : "failed", { n: failed.length, list: failed.join("; ") }) : "";
}

let calsCount = 0;
/** The meeting the Join action in the title row opens: the one on now, or the next within 15
 * minutes, when it has a link. */
let joinable = null;
function drawJoinAction(m, now) {
  const ev = m.hero?.ev;
  joinable = ev?.j && (m.hero.state === "now" || ev.s - now <= 15 * MIN) ? ev : null;
  host.actions.update("join", { hidden: !joinable, text: joinable ? T("join", { app: APPS[joinable.k] || "" }).trim() : undefined });
}

function draw(data, cfg, status, now) {
  calsCount = calsOf(cfg).length;
  drawNotice(cfg, status, data);
  document.body.classList.toggle("unset", !calsCount);
  const m = model(data, cfg, now);
  drawJoinAction(m, now);
  if (!calsCount || !data) {
    document.getElementById("hero").replaceChildren();
    document.getElementById("days").replaceChildren();
    document.getElementById("foot").hidden = true;
    return;
  }
  drawHero(m, now);
  drawDays(m, now);
  drawFoot(cfg, data);
  host.animateChanges();
}

/** The tray's and pills' line: the meeting on now or next, and when. */
function glanceOf(data, cfg, now, status) {
  // Small sizes have no room for the notice: what to set, or why nothing loaded, is the glance.
  if (!calsOf(cfg).length) return { emoji: "📅", text: "⚙", sub: T("setupShort"), level: "warn", stage: "none" };
  if (!data || !Object.keys(data).length) return status?.error ? { emoji: "📅", text: "!", sub: status.error.message, level: "error", stage: "none" } : null;
  const m = model(data, cfg, now);
  const h = m.hero;
  if (!h) return { emoji: "📅", text: T("free"), sub: m.count === 1 ? T("nothing1") : T("nothing", { n: m.count }), level: "ok" };
  const ev = h.ev;
  const when = countdown(ev, now);
  const soon = h.state === "next" && ev.s - now <= 5 * MIN;
  const g = {
    emoji: "📅",
    text: short(ev, now),
    sub: `${titleOf(ev)}\n${h.state === "now" ? when : `${range(ev)} · ${when}`}`,
    level: soon ? "warn" : "ok",
    // For the smart pill: about to start comes first, then the next hour's, then the one going on.
    stage: soon ? "alert" : h.state === "now" || ev.s - now <= 60 * MIN ? "soon" : "idle",
    tooltip: `${titleOf(ev)}\n${range(ev)} · ${when}`,
  };
  if (h.state === "now") g.progress = Math.round(Math.max(0, Math.min(1, (now - ev.s) / Math.max(1, ev.e - ev.s))) * 100);
  return g;
}

// --- reminders --------------------------------------------------------------------------------

/**
 * The reminders ahead, as the host's alarms: the next SLOTS meetings (not all-day events) whose
 * reminder time is still to come, in slots r0..r11 by time, so a reminder that rang frees its
 * slot for the next at the following sync. Each notification is written when it is set, so it
 * says "in 10 min" of the time it rings. `alarmSet`: what this page last asked for per slot, so
 * nothing is asked again at every tick; the first sync of a page sets every slot.
 */
let alarms = host.supports?.("alarm") ?? false;
let alarmSet = [];
function remindersOf(data, cfg, now) {
  const mins = Math.max(0, Math.min(1440, Math.round(Number(cfg.remind) || 0)));
  if (!mins || !data) return [];
  return upcoming(data, cfg, now)
    .filter((e) => !e.a && e.s - mins * MIN > now)
    .slice(0, SLOTS)
    .map((e) => ({ at: e.s - mins * MIN, id: e.id, title: titleOf(e), body: `${T("remindBody", { time: range(e), n: mins })}${e.w ? `\n${e.w}` : ""}` }));
}
function syncAlarms(data, cfg) {
  if (!alarms || host.mode === "panel" || !data) return;
  const want = remindersOf(data, cfg, Date.now());
  for (let i = 0; i < SLOTS; i++) {
    const r = want[i];
    const key = r ? JSON.stringify(r) : "";
    if (alarmSet[i] === key) continue;
    alarmSet[i] = key;
    (r ? host.alarm.set(`r${i}`, r.at, { title: r.title, body: r.body }) : host.alarm.cancel(`r${i}`)).catch(() => (alarms = false));
  }
}

/** Without the host's alarms (an older Glyx): the page says a reminder whose time came in the
 * last minute, once; one missed while it was not running is not said late. */
const told = new Set();
function remindByTick(data, cfg) {
  if (alarms || !data) return;
  const now = Date.now();
  const mins = Math.round(Number(cfg.remind) || 0);
  if (!mins) return;
  for (const e of upcoming(data, cfg, now)) {
    if (e.a || told.has(e.id)) continue;
    const at = e.s - mins * MIN;
    if (at <= now && at > now - MIN) {
      told.add(e.id);
      host.notify(titleOf(e), T("remindNow", { time: range(e) })).catch(() => {});
    }
  }
}

host.actions.on("join", () => {
  if (joinable?.j) host.openUrl(joinable.j).catch(() => {});
});

host.widget({
  // Each calendar is a part, keyed by a hash of its link's stand-in. The viewer's zone is the
  // key: floating times and all-day days are read in it. A link changed in Settings loads again
  // (the SDK sees the secrets' fingerprint change).
  source: {
    key: () => host.timeZone,
    // Never shared with another Agenda: a row's stand-in is the same in every widget, its link is not.
    shared: false,
    each: (cfg) => calsOf(cfg).map((c) => ({ key: c.key, url: c.url })),
    load,
    keep: "3d",
    // A load expands 45 days from yesterday; data that no longer covers a month ahead is loaded again.
    valid: (d, { now }) => !!d && Array.isArray(d.events) && d.to - +now > 31 * DAY,
  },
  // The countdown and the day move on each minute.
  tick: "minute",
  onData({ data, config, complete, mode }) {
    if (complete && mode !== "panel") syncAlarms(data, config);
  },
  onTick({ data, config, runner }) {
    if (!runner) return;
    syncAlarms(data, config);
    remindByTick(data, config);
  },
  onAlarm({ data, config, runner }) {
    // The reminder rang (the host showed it): its slot goes to the next meeting.
    if (runner) syncAlarms(data, config);
  },
  render({ data, config, status, now, first }) {
    if (first) syncAlarms(data, config);
    draw(data, config, status, +now);
  },
  glance: ({ data, config, now, status }) => glanceOf(data, config, +now, status),
});
