let cfg = { firstDay: "monday", weekNumbers: false, events: [], upcoming: 3 };
// Months (or weeks, or days) away from today that the title row's arrows have moved.
let shift = 0;
// Set once the options are read: a tick before that has nothing to draw.
let started = false;
// host.widget's handle, which draws again when the arrows moved.
let widget = null;

const STR = {
  today: { en: "Today", vi: "Hôm nay" },
  todayLow: { en: "today", vi: "hôm nay" },
  tomorrow: { en: "tomorrow", vi: "ngày mai" },
  yesterday: { en: "yesterday", vi: "hôm qua" },
  ago: { en: "{n} days ago", vi: "{n} ngày trước" },
  in: { en: "in {n} days", vi: "còn {n} ngày" },
  days: { en: "{n} days", vi: "{n} ngày" },
  week: { en: "Week {n}", vi: "Tuần {n}" },
  wk: { en: "Wk", vi: "Tuần" },
  // After the month's name in the title: "October 2026", "Tháng 10 năm 2026".
  ofYear: { en: " {y}", vi: " năm {y}" },
  year: { en: "{y}", vi: "Năm {y}" },
  yearDay: { en: "Day {n} · {left} days left", vi: "Ngày {n} · còn {left} ngày" },
  leftWeek: { en: "{n} days left in the week", vi: "còn {n} ngày trong tuần" },
  leftMonth: { en: "{n} days left in the month", vi: "còn {n} ngày trong tháng" },
  leftYear: { en: "{n} days left in the year", vi: "còn {n} ngày trong năm" },
  backToday: { en: "Back to today", vi: "Về hôm nay" },
  now: { en: "Now", vi: "Bây giờ" },
  // The lunar calendar (âm lịch). Can chi and solar term names stay Vietnamese in both.
  lunar: { en: "Lunar", vi: "Âm lịch" },
  goodHours: { en: "Good hours", vi: "Giờ hoàng đạo" },
  al: { en: "{d} lunar", vi: "{d} ÂL" },
  // A 3×2 at a larger text size has room for "23/11 ÂL" but not "23/11 lunar"; its tooltip says it.
  alTile: { en: "{d}", vi: "{d} ÂL" },
  alLong: { en: "{d} lunar", vi: "{d} âm lịch" },
  alYear: { en: "{d} lunar, year of {y}", vi: "{d} âm lịch, năm {y}" },
  lmonth: { en: "of month {m}", vi: "tháng {m}" },
  lleap: { en: "of leap month {m}", vi: "tháng {m} nhuận" },
  lyear: { en: "Year of {y}", vi: "Năm {y}" },
  lday: { en: "Day", vi: "Ngày" },
  lmon: { en: "Month", vi: "Tháng" },
  // "Solar term" takes two lines beside its name on the 12×8 sheet.
  term: { en: "Term", vi: "Tiết" },
  newMoon: { en: "1st of lunar month {m}", vi: "Mùng 1 tháng {m}" },
  fullMoon: { en: "15th of lunar month {m}", vi: "Rằm tháng {m}" },
  leap: { en: "{m} (leap)", vi: "{m} nhuận" },
  // After a leap month's number: "23/9 leap", or "23/9N" as Vietnamese calendars print it. A
  // day cell has room for "23/9L" only; its tooltip has the long form.
  leapMark: { en: " leap", vi: "N" },
  leapCell: { en: "L", vi: "N" },
  // "Add date" from the palette or another package.
  addHow: { en: "Start with a date: 2026-12-24, 12-24 every year, or L 01-15 lunar", vi: "Bắt đầu bằng một ngày: 2026-12-24, 12-24 hằng năm, hoặc L 01-15 âm lịch" },
  noSuchDate: { en: "There is no {date}", vi: "Không có ngày {date}" },
  dateAdded: { en: "Added {label}", vi: "Đã thêm {label}" },
};
const T = host.strings(STR);
const el = host.el;

const DAY = 86400000;
const key = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** A zodiac animal's picture (zodiac/, Fluent Emoji) as decoration: screen readers keep the can
 *  chi it stands beside. */
function animal(name) {
  const img = el("img", "zod");
  img.setAttribute("src", `zodiac/${name}.svg`);
  img.setAttribute("alt", "");
  img.setAttribute("aria-hidden", "true");
  img.setAttribute("draggable", "false");
  return img;
}

function isoWeek(d) {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
  return Math.ceil(((t - Date.UTC(t.getUTCFullYear(), 0, 1)) / DAY + 1) / 7);
}

/**
 * The week's number for the row of seven days that starts on `d`: that of its Thursday, as ISO
 * numbers a week. By the row's first day, a week that starts on Sunday had the number of the
 * week before all the way down the month.
 */
const rowWeek = (d) => isoWeek(new Date(d.getFullYear(), d.getMonth(), d.getDate() + ((4 - d.getDay() + 7) % 7)));

const SOLAR_FULL = /^(\d{4})-(\d{1,2})-(\d{1,2})$/;
const SOLAR_YEARLY = /^(\d{1,2})-(\d{1,2})$/;
// "L 01-01" is Tết every year, "L 2027-03-10" a single lunar date; "âm" works in place of "L".
const LUNAR = /^(?:L|âm)\s*(?:(\d{4})-)?(\d{1,2})-(\d{1,2})$/i;

function lunarDate(day, month, year) {
  let s = Lunar.toSolar(day, month, year);
  // The 30th of a 29-day month falls on the 29th, as anniversaries do.
  if (s && day === 30 && Lunar.fromSolar(s.day, s.month, s.year).day !== 30) s = Lunar.toSolar(29, month, year);
  return s && new Date(s.year, s.month - 1, s.day);
}

/** Every day in [from, to) that a configured date falls on. */
function datesIn(e, from, to) {
  const text = String(e.date || "").trim();
  const years = [];
  for (let y = from.getFullYear() - 1; y <= to.getFullYear(); y++) years.push(y);
  let m;
  let out = [];
  // A day its month lacks that year (29 Feb in a common year) is skipped, not moved to the 1st.
  const real = (d, day) => d.getDate() === day;
  if ((m = SOLAR_FULL.exec(text))) out = [new Date(+m[1], m[2] - 1, +m[3])].filter((d) => real(d, +m[3]));
  else if ((m = SOLAR_YEARLY.exec(text))) out = years.map((y) => new Date(y, m[1] - 1, +m[2])).filter((d) => real(d, +m[2]));
  else if ((m = LUNAR.exec(text))) out = (m[1] ? [+m[1]] : years).map((y) => lunarDate(+m[3], +m[2], y));
  return out.filter((d) => d && !isNaN(d) && d >= from && d < to).sort((a, b) => a - b);
}

/** Next occurrence of each configured date on or after `from`. */
function occurrences(from) {
  const ahead = (n) => new Date(from.getFullYear() + n, from.getMonth(), from.getDate());
  // Two years finds every date but 29 Feb, which can be 8 years away (2096, then 2104): only a
  // date with nothing in two years is looked for that far, so the usual case stays cheap.
  const next = (e) => datesIn(e, from, ahead(2))[0] || datesIn(e, ahead(2), ahead(9))[0];
  return (cfg.events || [])
    .map((e) => ({ date: next(e), label: e.label || e.date, lunar: LUNAR.test(String(e.date || "").trim()) }))
    .filter((o) => o.date)
    .sort((a, b) => a.date - b.date);
}

// A date and its name in one line, as "Add date" takes it: "2026-12-24 Noel", "12-24 Noel" every
// year, "L 01-15 Rằm" every lunar year ("âm" for "L", a lunar year too).
const ADD_LINE = /^((?:L|âm)\s*(?:\d{4}-)?\d{1,2}-\d{1,2}|\d{4}-\d{1,2}-\d{1,2}|\d{1,2}-\d{1,2})(?:\s+([\s\S]*))?$/i;

/**
 * `{ date, label }` for your dates (cfg.events) from such a line, the date written as the screen
 * writes it ("2026-12-24", "12-24", "L 01-15"), the name at most 60 characters, else the date.
 * Throws an Error in the user's language when it does not start with a date, or with one that
 * never comes (30 February, a 13th month).
 */
function eventOf(line) {
  const m = ADD_LINE.exec(String(line ?? "").trim());
  if (!m) throw new Error(T("addHow"));
  const pad = (n) => String(+n).padStart(2, "0");
  let x, date, month;
  if ((x = SOLAR_FULL.exec(m[1]))) (date = `${x[1]}-${pad(x[2])}-${pad(x[3])}`), (month = +x[2]);
  else if ((x = SOLAR_YEARLY.exec(m[1]))) (date = `${pad(x[1])}-${pad(x[2])}`), (month = +x[1]);
  else (x = LUNAR.exec(m[1])), (date = `L ${x[1] ? `${x[1]}-` : ""}${pad(x[2])}-${pad(x[3])}`), (month = +x[2]);
  // Around its own year, or 2024 for one every year, so 29 February counts.
  const y = Number(/(\d{4})-/.exec(date)?.[1] || 2024);
  // A lunar day is 1-30 (Lunar.toSolar does not check it; the 30th of a 29-day month moves to the
  // 29th, as the screen does).
  const lunarDayOff = date.startsWith("L ") && (+x[3] < 1 || +x[3] > 30);
  if (month < 1 || month > 12 || lunarDayOff || !datesIn({ date }, new Date(y - 1, 0, 1), new Date(y + 2, 0, 1)).length) throw new Error(T("noSuchDate", { date: m[1] }));
  // Cut by code points, so an emoji at the 60th is not split into a lone surrogate (which the
  // host's JSON parser refuses).
  return { date, label: Array.from(String(m[2] || "").trim()).slice(0, 60).join("") || date };
}

// "Add date" (manifest.contributes.commands), from the palette or another package
// (host.commands.run, Notes' line): saved as the screen saves one, to this card's options or the
// Lịch âm app's own (glyx.yml apps:), which the host checks as a quick option's list op.
host.commands?.on("add", async ({ text }) => {
  const e = eventOf(text);
  await host.config.patch({ events: { $append: e } });
  return { say: T("dateAdded", { label: e.label }) };
});

/** Every configured date that falls in [from, to), with the names on each day. */
function marked(from, to) {
  const days = new Map();
  for (const e of cfg.events || []) {
    for (const d of datesIn(e, from, to)) days.set(key(d), [...(days.get(key(d)) || []), e.label || e.date]);
  }
  return days;
}

/**
 * Now in the user's time zone (host.timeZone): today as a local Date at midnight, which the day
 * arithmetic here works in, and the hours into the day.
 */
function zoned(now = new Date()) {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone: host.timeZone, year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", hourCycle: "h23" });
  const p = Object.fromEntries(f.formatToParts(now).map((x) => [x.type, Number(x.value)]));
  return { today: new Date(p.year, p.month - 1, p.day), hours: p.hour + p.minute / 60 };
}

const lunarOf = (d) => Lunar.fromSolar(d.getDate(), d.getMonth() + 1, d.getFullYear());
/** "20/9", with a mark for a leap month; `cell` for the short one a day cell has room for. */
const lunarText = (l, cell) => `${l.day}/${l.month}${l.leap ? T(cell ? "leapCell" : "leapMark") : ""}`;
/**
 * A date in the app's language (host.locale), not the system's. No timeZone: the dates here are
 * calendar days at local midnight (zoned() picks today in host.timeZone).
 */
// One formatter per language and options: making one costs about 0.1 ms, and a month draws 42
// full dates (the screen's cells, the card's tooltips).
const formats = new Map();
const fmt = (o, d) => {
  const id = `${host.locale} ${JSON.stringify(o)}`;
  let f = formats.get(id);
  if (!f) formats.set(id, (f = new Intl.DateTimeFormat(host.locale, o)));
  return f.format(d);
};
const fullDate = (d) => fmt({ dateStyle: "full" }, d);
const weekText = (n) => T("week", { n });
/** "Oct 26", or "26/10" as Vietnamese calendars print it. */
const dayMonth = (d) => host.t({ en: fmt({ day: "numeric", month: "short" }, d), vi: `${d.getDate()}/${d.getMonth() + 1}` });
/** "Sat, Jan 30", or "T7 30/1". */
const shortDate = (d) => host.t({ en: fmt({ weekday: "short", day: "numeric", month: "short" }, d), vi: `${fmt({ weekday: "narrow" }, d)} ${d.getDate()}/${d.getMonth() + 1}` });
/** The month on a tile: "Oct", or "Thg 10" (Intl's "Tháng 10" is too wide for it). */
const monthShort = (d) => host.t({ en: fmt({ month: "short" }, d).replace(/\.$/, ""), vi: `Thg ${d.getMonth() + 1}` });

function inDays(d, today) {
  const n = Math.round((d - today) / DAY);
  if (n === 0) return T("todayLow");
  if (n === 1) return T("tomorrow");
  if (n === -1) return T("yesterday");
  return n < 0 ? T("ago", { n: -n }) : T("in", { n });
}
/** "62 days" for a countdown pill: inDays without the "in" (or "còn"). */
const countdown = (d, today) => {
  const n = Math.round((d - today) / DAY);
  return n > 1 ? T("days", { n }) : inDays(d, today);
};

/** Day `n` of the year's `total`, the days left after today. */
function yearDay(d) {
  const n = Math.round((d - new Date(d.getFullYear(), 0, 1)) / DAY) + 1;
  const total = Math.round((new Date(d.getFullYear() + 1, 0, 1) - new Date(d.getFullYear(), 0, 1)) / DAY);
  return { n, total, left: total - n };
}

/** The lunar dates the almanac marks next: the 1st (mùng 1) and 15th (rằm) of the lunar month,
 *  and the next solar term, in date order. */
function almanac(today) {
  const out = [];
  let term = Lunar.describe(lunarOf(today)).term;
  for (let i = 1; i <= 46 && out.length < 3; i++) {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + i);
    const l = lunarOf(d);
    const names = Lunar.describe(l);
    // Vietnamese names the first and last month Giêng and Chạp.
    const name = host.t({ en: String(l.month), vi: l.month === 1 ? "Giêng" : l.month === 12 ? "Chạp" : String(l.month) });
    const m = l.leap ? T("leap", { m: name }) : name;
    if (l.day === 1 && !out.some((o) => o.kind === "new")) out.push({ kind: "new", date: d, label: T("newMoon", { m }) });
    if (l.day === 15 && !out.some((o) => o.kind === "full")) out.push({ kind: "full", date: d, label: T("fullMoon", { m }) });
    if (names.term !== term && !out.some((o) => o.kind === "term")) out.push({ kind: "term", date: d, label: names.term });
    term = names.term;
  }
  return out.sort((a, b) => a.date - b.date);
}

/** The two-hour period (Tý 23–1, Sửu 1–3, ...) `hours` into the day falls in, as the hour it starts at. */
const hourNow = (hours) => (Math.floor(((Math.floor(hours) + 1) % 24) / 2) * 2 + 23) % 24;
/** The day and two-hour period last drawn, so a tick redraws only when one of them moves on. */
let drawn = "";

function render() {
  const { today, hours } = zoned();
  drawn = `${key(today)} ${hourNow(hours)}`;
  const first = cfg.firstDay === "sunday" ? 0 : 1;
  const week = host.variant === "week";
  const lunar = !!cfg.lunar;
  labels();
  nav();
  // With lunar dates on, the month's 6×16 column gives the almanac's marks the room of the bars.
  document.body.classList.toggle("lunar", lunar);
  if (host.variant === "day") {
    sheet(new Date(today.getFullYear(), today.getMonth(), today.getDate() + shift), today, hours);
  } else {
    monthGrid(today, hours, first, week, lunar);
    // Wide and tall sizes show today's sheet beside the month (index.html).
    if (host.variant === "month") sheet(today, today, hours);
  }
  // A card short of room gives up the good hours before your own dates in the month (the point of
  // its 6×16 column), the other way round on the day sheet, which is about the day.
  document.getElementById("upcoming").dataset.keep = host.variant === "month" ? "5" : "1";
  upcoming(today);
  marks(today);
  progress(today, first);
  // The day sheet is about the lunar date, so its small sizes show it even with lunar dates off.
  mini(today, first, lunar || host.variant === "day");
}

/** The page's fixed words in the app's language. */
function labels() {
  document.getElementById("llbl").textContent = T("lunar");
  document.getElementById("hlbl").textContent = T("goodHours");
}

/**
 * Whether the title row's arrows move anything at this size: the month's grid, the week or the
 * day's sheet. One line tall or mini wide the widget is today's tile, and the month short (6×4)
 * is today's sheet.
 */
function movable() {
  const { w, h } = host.size;
  if (h === "line" || w === "mini") return false;
  return !(host.variant === "month" && h === "short");
}

/** The pager of this variant (manifest.actions: month, week, day) and Today, once moved. */
function nav() {
  if (host.mode === "panel") return;
  const on = movable();
  // Every pager, not only this variant's: the shell keeps an action's state across a reload, so
  // one shown before the variant changed would stay with nothing to move.
  for (const id of ["month", "week", "day"]) host.actions.update(id, { hidden: !on || id !== (host.variant || "month") });
  // The shell does not translate an action's label, so the button's text is set here.
  host.actions.update("today", { hidden: !on || shift === 0, text: T("today") });
}

/** The one-line summary: the tray and pills. */
function glance(today) {
  const next = occurrences(today)[0];
  const day = shortDate(today);
  return {
    emoji: "📅",
    text: String(today.getDate()),
    sub: [day, cfg.lunar ? T("al", { d: lunarText(lunarOf(today)) }) : "", next ? `${next.label} ${inDays(next.date, today)}` : ""].filter(Boolean).join(" · "),
  };
}

function monthGrid(today, hours, first, week, lunar) {
  const back = (d) => (d.getDay() - first + 7) % 7;

  let start;
  let rows;
  let month;
  if (week) {
    start = new Date(today.getFullYear(), today.getMonth(), today.getDate() - back(today) + shift * 7);
    rows = 1;
    month = start.getMonth();
    const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6);
    document.getElementById("title").replaceChildren(`${dayMonth(start)} – ${dayMonth(end)}`, el("span", "", ` · ${weekText(rowWeek(start))}`));
  } else {
    const shown = new Date(today.getFullYear(), today.getMonth() + shift, 1);
    month = shown.getMonth();
    start = new Date(shown.getFullYear(), month, 1 - back(shown));
    const days = new Date(shown.getFullYear(), month + 1, 0).getDate();
    rows = Math.ceil((back(shown) + days) / 7);
    const name = fmt({ month: "long" }, shown);
    document.getElementById("title").replaceChildren(
      name.charAt(0).toUpperCase() + name.slice(1),
      (() => {
        const span = el("span", "", T("ofYear", { y: shown.getFullYear() }));
        if (lunar) {
          const names = Lunar.describe(lunarOf(shown));
          span.append(` · ${names.year} `, animal(names.animal.year));
        }
        return span;
      })(),
    );
  }

  const grid = document.getElementById("grid");
  const weeks = !!cfg.weekNumbers;
  grid.style.setProperty("--cols", weeks ? 8 : 7);
  grid.classList.toggle("lunar", lunar);
  const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + rows * 7);
  const events = marked(start, end);
  const cells = [];
  // Vietnamese calendars name the days T2…T7, CN, in the week's cards too ("Th 2" is Intl's short).
  const names = new Intl.DateTimeFormat(host.locale, { weekday: week ? host.t({ en: "short", vi: "narrow" }) : "narrow" });
  // The week names the day in each cell; the month has a row of names on top.
  if (!week) {
    if (weeks) cells.push(el("div", "hd", T("wk")));
    for (let i = 0; i < 7; i++) {
      const wd = (first + i) % 7;
      cells.push(el("div", wd === 0 || wd === 6 ? "hd we" : "hd", names.format(new Date(2024, 0, 7 + wd))));
    }
  }
  for (let r = 0; r < rows; r++) {
    if (weeks) cells.push(el("div", "wk", String(rowWeek(new Date(start.getFullYear(), start.getMonth(), start.getDate() + r * 7)))));
    for (let c = 0; c < 7; c++) {
      const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + r * 7 + c);
      const on = events.get(key(d));
      const cls = ["d"];
      if (!week && d.getMonth() !== month) cls.push("out");
      if (d.getDay() === 0 || d.getDay() === 6) cls.push("we");
      if (+d === +today) cls.push("today");
      if (week && d < today) cls.push("past");
      if (on) cls.push("ev");
      const cell = el("div", cls.join(" "));
      cell.append(el("i", "", names.format(d)), el("span", "n", String(d.getDate())));
      cell.title = fullDate(d);
      if (lunar) {
        const l = lunarOf(d);
        // The first of a lunar month shows the month too; the 1st and 15th stand out.
        const small = el("small", l.day === 1 || l.day === 15 ? "lm" : "", l.day === 1 ? lunarText(l, true) : String(l.day));
        cell.append(small);
        cell.title += ` · ${T("alLong", { d: lunarText(l) })}`;
      } else if (week && (c === 0 || d.getDate() === 1)) {
        // Without lunar days the week's first card and a month's 1st name the month.
        cell.append(el("small", "mo", monthShort(d)));
      }
      // Today's card in the week fills a thin bar as the day goes by.
      if (week && +d === +today) {
        const bar = el("b", "tbar");
        bar.style.setProperty("--p", `${Math.round((hours / 24) * 100)}%`);
        cell.append(bar);
      }
      // The week names the dates on the day; the month marks it.
      if (on) {
        cell.append(el("span", "en", on.join(", ")));
        cell.title += `\n${on.join("\n")}`;
      }
      cells.push(cell);
    }
  }
  grid.replaceChildren(...cells);
}

/** One day as a tear-off calendar sheet: the page with its month band and the solar date large,
 *  the lunar date and its names beside it, the good hours under it. */
function sheet(d, today, hours) {
  const l = lunarOf(d);
  const names = Lunar.describe(l);
  const hh = (h) => String(h).padStart(2, "0");
  const page = document.getElementById("sheet");
  const other = +d !== +today;
  page.classList.toggle("we", d.getDay() === 0 || d.getDay() === 6);
  page.classList.toggle("other", other);
  document.getElementById("sol").title = other ? T("backToday") : "";
  document.getElementById("sband").textContent = fmt({ month: "long" }, d);
  document.getElementById("syr").textContent = ` ${d.getFullYear()}`;
  document.getElementById("sday").textContent = String(d.getDate());
  document.getElementById("swd").textContent = fmt({ weekday: "long" }, d);
  // The day's band is narrow, so the year goes under the weekday.
  document.getElementById("srel").textContent = other ? inDays(d, today) : `${weekText(isoWeek(d))}${host.variant === "day" ? ` · ${d.getFullYear()}` : ""}`;
  document.getElementById("lday").textContent = String(l.day);
  document.getElementById("lmo").textContent = T(l.leap ? "lleap" : "lmonth", { m: l.month });
  document.getElementById("lmonth").replaceChildren(T("lyear", { y: names.year }), " ", animal(names.animal.year));
  document.getElementById("lnames").replaceChildren(
    ...[[T("lday"), names.day, names.animal.day], [T("lmon"), names.month, names.animal.month], [T("term"), names.term]].map(([k, v, a]) => {
      const li = el("li");
      const b = el("b");
      b.append(...(a ? [animal(a), " "] : []), v);
      li.append(el("span", "", k), b);
      return li;
    }),
  );
  // The next date beside the page, where the card has no room for the list (6×4): its name on
  // a line of its own, so it is not cut, and the countdown under it.
  const next = (cfg.upcoming ?? 3) > 0 && occurrences(d)[0];
  page.classList.toggle("hasnext", !!next);
  const line = document.getElementById("lnext");
  line.replaceChildren(...(next ? [el("span", "", next.label), el("b", "", inDays(next.date, d))] : []));
  line.title = next ? `${next.label} · ${fullDate(next.date)}` : "";
  const now = other ? -1 : hourNow(hours);
  document.getElementById("hs").replaceChildren(
    ...names.goodHours.map((h) => {
      const chip = el("span", h.from === now ? "sk-deco now" : "sk-deco");
      chip.append(animal(h.animal), el("b", "", h.name), el("small", "", `${hh(h.from)}–${hh(h.to)}`));
      if (h.from === now) chip.title = T("now");
      return chip;
    }),
  );
}

/** The widget one line tall or mini wide: a date tile, the weekday and what is next, and from
 *  half wide this week as a strip. */
function mini(today, first, lunar) {
  const l = lunarOf(today);
  const next = (cfg.upcoming ?? 3) > 0 && occurrences(today)[0];
  const yd = yearDay(today);
  document.getElementById("mtile").classList.toggle("we", today.getDay() === 0 || today.getDay() === 6);
  document.getElementById("mmon").textContent = monthShort(today);
  document.getElementById("myr").textContent = ` ${today.getFullYear()}`;
  document.getElementById("mday").textContent = String(today.getDate());
  document.getElementById("mwd").textContent = fmt({ weekday: "long" }, today);
  document.getElementById("mwds").textContent = host.t({ en: fmt({ weekday: "short" }, today), vi: fmt({ weekday: "narrow" }, today) });
  document.getElementById("mwk").textContent = weekText(isoWeek(today));
  // The second line: the lunar date, then the next date with its countdown in a pill that never
  // shrinks (the name is cut instead), or with no date to come where the year stands.
  const sub = [];
  if (lunar) sub.push(el("em", "", T("al", { d: lunarText(l) })));
  // With lunar dates on and none of your own, the almanac's next mark (rằm, mùng 1, a solar term).
  const mark = !next && lunar && almanac(today)[0];
  if (next || mark) {
    const o = next || mark;
    sub.push(el("span", "nm", o.label), el("b", "cd", countdown(o.date, today)));
  } else {
    const bar = el("span", "yb");
    bar.append(el("i"));
    bar.firstChild.style.width = `${Math.round((yd.n / yd.total) * 100)}%`;
    sub.push(el("span", "nm", T("yearDay", yd)), bar);
  }
  document.getElementById("msub").replaceChildren(...sub.flatMap((s, i) => (i && s.className !== "cd" && s.className !== "yb" ? [el("span", "sep", "·"), s] : [s])));
  // The 3×2 has room only for a leap month's short mark, and at a larger text size not for
  // "lunar" either (index.html picks the span).
  const lun = lunar ? el("em") : null;
  lun?.append(
    el("span", "lg", T("al", { d: lunarText(l) })),
    el("span", "sh", T("al", { d: lunarText(l, true) })),
    el("span", "xs", T("alTile", { d: lunarText(l, true) })),
  );
  document.getElementById("mlun").replaceChildren(lun || weekText(isoWeek(today)));
  document.getElementById("mini").title = [fullDate(today), lunar ? T("alYear", { d: lunarText(l), y: Lunar.describe(l).year }) : "", next ? `${next.label} ${inDays(next.date, today)}` : ""]
    .filter(Boolean)
    .join("\n");

  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate() - ((today.getDay() - first + 7) % 7));
  const events = marked(start, new Date(start.getFullYear(), start.getMonth(), start.getDate() + 7));
  const names = new Intl.DateTimeFormat(host.locale, { weekday: "narrow" });
  document.getElementById("strip").replaceChildren(
    ...Array.from({ length: 7 }, (_, i) => {
      const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
      const on = events.get(key(d));
      const cls = ["sd"];
      if (d.getDay() === 0 || d.getDay() === 6) cls.push("we");
      if (+d === +today) cls.push("today");
      if (on) cls.push("ev");
      const cell = el("span", cls.join(" "));
      cell.append(el("i", "", names.format(d)), el("b", "", String(d.getDate())));
      if (lunar) cell.append(el("small", "", lunarText(lunarOf(d), true)));
      cell.title = [fullDate(d), lunar ? T("alLong", { d: lunarText(lunarOf(d)) }) : "", ...(on || [])].filter(Boolean).join("\n");
      return cell;
    }),
  );
}

function upcoming(today) {
  const list = occurrences(today).slice(0, cfg.upcoming ?? 3);
  document.getElementById("upcoming").replaceChildren(
    ...list.map((o) => {
      const li = el("li", +o.date === +today ? "now" : "");
      const when = shortDate(o.date) + (o.lunar ? ` · ${T("al", { d: lunarText(lunarOf(o.date)) })}` : "");
      li.append(el("span", "", o.label), el("small", "", when), el("b", "", countdown(o.date, today)));
      li.title = `${o.label} · ${fullDate(o.date)}`;
      return li;
    }),
  );
  // With no dates to come the week shows where the week, month and year stand instead (index.html).
  document.body.classList.toggle("noup", !list.length);
}

/** The almanac's next marks under the sheet (6×16, 6×8 day): mùng 1, rằm and the solar term. */
function marks(today) {
  document.getElementById("marks").replaceChildren(
    ...almanac(today).map((o) => {
      const li = el("li", o.kind);
      li.append(el("span", "", o.label), el("small", "", shortDate(o.date)), el("b", "", countdown(o.date, today)));
      li.title = `${o.label} · ${fullDate(o.date)} · ${T("alLong", { d: lunarText(lunarOf(o.date)) })}`;
      return li;
    }),
  );
}

/** Where today stands in its week, month and year, as bars. */
function progress(today, first) {
  const yd = yearDay(today);
  const dim = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate();
  const wd = ((today.getDay() - first + 7) % 7) + 1;
  const month = fmt({ month: "long" }, today);
  const rows = [
    [weekText(isoWeek(today)), wd, 7, T("leftWeek", { n: 7 - wd })],
    [month.charAt(0).toUpperCase() + month.slice(1), today.getDate(), dim, T("leftMonth", { n: dim - today.getDate() })],
    [T("year", { y: today.getFullYear() }), yd.n, yd.total, T("leftYear", { n: yd.left })],
  ];
  document.getElementById("prog").replaceChildren(
    ...rows.map(([name, n, of, left]) => {
      const li = el("li");
      const bar = el("span", "bar");
      bar.append(el("i"));
      bar.firstChild.style.width = `${Math.round((n / of) * 100)}%`;
      li.append(el("span", "pn", name), bar, el("b", "", `${n}/${of}`));
      li.title = left;
      return li;
    }),
  );
}

const move = (step) => {
  shift += step;
  widget.invalidate();
};
// The card's arrows and Today move nothing in a screen (screen.js has its own).
const onCard = () => host.mode !== "panel";
// Each variant has its own pager, so its menu entry is named for what it moves.
for (const id of ["month", "week", "day"]) {
  host.actions.on(id, (dir) => onCard() && id === (host.variant || "month") && movable() && move(dir === "prev" ? -1 : 1));
}
host.actions.on("today", () => onCard() && move(-shift));
// Another day's page goes back to today when clicked.
document.getElementById("sol").addEventListener("click", () => {
  if (onCard() && host.variant === "day" && shift) move(-shift);
});
// Where the arrows move nothing (the tile, the month's 6×4 sheet) the widget is back on today.
// Not in a screen: move() would invalidate, which keys the clock source and its claims again.
host.onSize(() => {
  if (!started || !onCard()) return;
  if (shift && !movable()) move(-shift);
  else nav();
});

// A minute went by (also drawn at once when the dashboard shows again, after the PC slept, say):
// today's bar in the week moves on, and a new day or two-hour period (the good hour marked as
// now) redraws the widget.
function tick() {
  const { today, hours } = zoned();
  for (const bar of document.querySelectorAll(".tbar")) bar.style.setProperty("--p", `${Math.round((hours / 24) * 100)}%`);
  if (`${key(today)} ${hourNow(hours)}` !== drawn) render();
}

host.setHeader({ refresh: false });
widget = host.widget({
  // Nothing to load: the date. While the dashboard is hidden (in the tray, say) the host ticks a
  // widget in the tray or a pill each minute, so they show today's date after midnight too.
  source: { from: "clock" },
  tick: "minute",
  render({ config, changed }) {
    cfg = Object.assign(cfg, config);
    started = true;
    // A screen (the Lịch âm app, or an old panel overlay) is drawn by screen.js; the card's code,
    // its almanac and invalidate() stay out of it.
    if (host.mode === "panel") return LunarScreen.render(changed);
    if (changed.every((c) => c === "now")) tick();
    else render();
  },
  glance({ config }) {
    cfg = Object.assign(cfg, config);
    return glance(zoned().today);
  },
});
