// iCalendar (RFC 5545) for the Agenda: a calendar's subscription link (Google Calendar's secret
// address, Outlook's published ICS link, any .ics feed) read into the events of a window of days.
//
// A plain script, like the other modules of the built-in widgets: it defines `icsParse`,
// `icsExpand`, `icsJoinLink` and the time helpers they share, and main.js uses them. Nothing here
// touches the page or the host, so test/sdk/glyx.agenda.test.mjs runs it as it is.
//
// Times. A date-time is worked with as its wall clock in its own zone ("wall": the clock's
// fields as if they were UTC, Date.UTC(y, m, d, h, mi, s)), because a rule repeats on the wall
// clock: a weekly 09:00 in Berlin stays 09:00 across the change to summer time. Each occurrence
// is then turned into an instant (epoch ms) by its zone. Zones are IANA names, the Windows names
// Outlook writes (mapped below), a feed's own VTIMEZONE rules for any other name, UTC (a "Z"),
// or floating (no zone: the calendar's X-WR-TIMEZONE, else the viewer's).

const ICS_DAY = 86400000;

// --- lines -----------------------------------------------------------------------------------

/** The content lines of a calendar: folded lines (a line starting with a space or a tab
 * continues the one before) joined again, blank ones dropped. */
function icsUnfold(text) {
  return String(text || "")
    .replace(/^﻿/, "")
    .replace(/\r\n?/g, "\n")
    .replace(/\n[ \t]/g, "")
    .split("\n")
    .filter((l) => l.trim());
}

/** One content line: NAME;PARAM=a,"b;c":value. Names and parameter names upper case; a quoted
 * parameter value may hold ; : and , (Outlook quotes TZIDs such as "(UTC+07:00) Bangkok"). */
function icsLine(line) {
  let i = 0;
  let quoted = false;
  const parts = [];
  let start = 0;
  for (; i < line.length; i++) {
    const c = line[i];
    if (c === '"') quoted = !quoted;
    else if (!quoted && (c === ";" || c === ":")) {
      parts.push(line.slice(start, i));
      start = i + 1;
      if (c === ":") break;
    }
  }
  if (i >= line.length) return null;
  const value = line.slice(i + 1);
  const name = parts[0].trim().toUpperCase();
  const params = {};
  for (const p of parts.slice(1)) {
    const eq = p.indexOf("=");
    if (eq < 0) continue;
    const v = p.slice(eq + 1).trim();
    params[p.slice(0, eq).trim().toUpperCase()] = v.startsWith('"') && v.endsWith('"') && v.length > 1 ? v.slice(1, -1) : v;
  }
  return { name, params, value };
}

/** A TEXT value as written: \n a new line, \, \; \\ themselves. */
function icsText(v) {
  return String(v || "").replace(/\\([nN,;\\])/g, (_, c) => (c === "n" || c === "N" ? "\n" : c));
}

// --- dates and durations -----------------------------------------------------------------------

/** A DATE or DATE-TIME value: its wall clock, whether it is a date, and whether it is UTC. */
function icsDate(v) {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/i.exec(String(v || "").trim());
  if (!m) return null;
  const wall = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
  return Number.isFinite(wall) ? { wall, date: m[4] == null, utc: !!m[7] } : null;
}

/** A DURATION: its days and weeks as wall time (a day is a calendar day, 23 hours when the clocks
 * go forward), its hours, minutes and seconds as exact time. */
function icsDuration(v) {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/i.exec(String(v || "").trim());
  if (!m || m[0].length < 2) return null;
  const sign = m[1] === "-" ? -1 : 1;
  return {
    wall: sign * ((+(m[2] || 0)) * 7 + (+(m[3] || 0))) * ICS_DAY,
    exact: sign * ((+(m[4] || 0)) * 3600 + (+(m[5] || 0)) * 60 + (+(m[6] || 0))) * 1000,
  };
}

/** "YYYY-MM-DD" of a wall clock (or of a day number times a day). */
function icsDayKey(wall) {
  const d = new Date(wall);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}

// --- zones --------------------------------------------------------------------------------------

// The Windows names of time zones that Outlook and Exchange write as TZIDs, to their IANA zone
// (the "001" territory of CLDR's windowsZones.xml). A name not here falls to the feed's own
// VTIMEZONE, which Outlook always sends along.
const ICS_WINDOWS_ZONES = {
  "Dateline Standard Time": "Etc/GMT+12", "UTC-11": "Etc/GMT+11", "Hawaiian Standard Time": "Pacific/Honolulu",
  "Alaskan Standard Time": "America/Anchorage", "Pacific Standard Time (Mexico)": "America/Tijuana",
  "Pacific Standard Time": "America/Los_Angeles", "US Mountain Standard Time": "America/Phoenix",
  "Mountain Standard Time (Mexico)": "America/Mazatlan", "Mountain Standard Time": "America/Denver",
  "Central America Standard Time": "America/Guatemala", "Central Standard Time": "America/Chicago",
  "Central Standard Time (Mexico)": "America/Mexico_City", "Canada Central Standard Time": "America/Regina",
  "SA Pacific Standard Time": "America/Bogota", "Eastern Standard Time (Mexico)": "America/Cancun",
  "Eastern Standard Time": "America/New_York", "US Eastern Standard Time": "America/Indiana/Indianapolis",
  "Venezuela Standard Time": "America/Caracas", "Paraguay Standard Time": "America/Asuncion",
  "Atlantic Standard Time": "America/Halifax", "Central Brazilian Standard Time": "America/Cuiaba",
  "SA Western Standard Time": "America/La_Paz", "Pacific SA Standard Time": "America/Santiago",
  "Newfoundland Standard Time": "America/St_Johns", "E. South America Standard Time": "America/Sao_Paulo",
  "SA Eastern Standard Time": "America/Cayenne", "Argentina Standard Time": "America/Argentina/Buenos_Aires",
  "Greenland Standard Time": "America/Nuuk", "Montevideo Standard Time": "America/Montevideo",
  "UTC-02": "Etc/GMT+2", "Azores Standard Time": "Atlantic/Azores", "Cape Verde Standard Time": "Atlantic/Cape_Verde",
  "UTC": "Etc/UTC", "Coordinated Universal Time": "Etc/UTC", "GMT Standard Time": "Europe/London",
  "Greenwich Standard Time": "Atlantic/Reykjavik", "Morocco Standard Time": "Africa/Casablanca",
  "W. Europe Standard Time": "Europe/Berlin", "Central Europe Standard Time": "Europe/Budapest",
  "Romance Standard Time": "Europe/Paris", "Central European Standard Time": "Europe/Warsaw",
  "W. Central Africa Standard Time": "Africa/Lagos", "Jordan Standard Time": "Asia/Amman",
  "GTB Standard Time": "Europe/Bucharest", "Middle East Standard Time": "Asia/Beirut",
  "Egypt Standard Time": "Africa/Cairo", "E. Europe Standard Time": "Europe/Chisinau",
  "Syria Standard Time": "Asia/Damascus", "South Africa Standard Time": "Africa/Johannesburg",
  "FLE Standard Time": "Europe/Kiev", "Israel Standard Time": "Asia/Jerusalem",
  "Kaliningrad Standard Time": "Europe/Kaliningrad", "Arabic Standard Time": "Asia/Baghdad",
  "Turkey Standard Time": "Europe/Istanbul", "Arab Standard Time": "Asia/Riyadh",
  "Belarus Standard Time": "Europe/Minsk", "Russian Standard Time": "Europe/Moscow",
  "E. Africa Standard Time": "Africa/Nairobi", "Iran Standard Time": "Asia/Tehran",
  "Arabian Standard Time": "Asia/Dubai", "Azerbaijan Standard Time": "Asia/Baku",
  "Mauritius Standard Time": "Indian/Mauritius", "Georgian Standard Time": "Asia/Tbilisi",
  "Caucasus Standard Time": "Asia/Yerevan", "Afghanistan Standard Time": "Asia/Kabul",
  "West Asia Standard Time": "Asia/Tashkent", "Ekaterinburg Standard Time": "Asia/Yekaterinburg",
  "Pakistan Standard Time": "Asia/Karachi", "India Standard Time": "Asia/Kolkata",
  "Sri Lanka Standard Time": "Asia/Colombo", "Nepal Standard Time": "Asia/Kathmandu",
  "Central Asia Standard Time": "Asia/Almaty", "Bangladesh Standard Time": "Asia/Dhaka",
  "Myanmar Standard Time": "Asia/Yangon", "SE Asia Standard Time": "Asia/Bangkok",
  "N. Central Asia Standard Time": "Asia/Novosibirsk", "North Asia Standard Time": "Asia/Krasnoyarsk",
  "China Standard Time": "Asia/Shanghai", "North Asia East Standard Time": "Asia/Irkutsk",
  "Singapore Standard Time": "Asia/Singapore", "W. Australia Standard Time": "Australia/Perth",
  "Taipei Standard Time": "Asia/Taipei", "Ulaanbaatar Standard Time": "Asia/Ulaanbaatar",
  "Tokyo Standard Time": "Asia/Tokyo", "Korea Standard Time": "Asia/Seoul", "Yakutsk Standard Time": "Asia/Yakutsk",
  "Cen. Australia Standard Time": "Australia/Adelaide", "AUS Central Standard Time": "Australia/Darwin",
  "E. Australia Standard Time": "Australia/Brisbane", "AUS Eastern Standard Time": "Australia/Sydney",
  "West Pacific Standard Time": "Pacific/Port_Moresby", "Tasmania Standard Time": "Australia/Hobart",
  "Vladivostok Standard Time": "Asia/Vladivostok", "Central Pacific Standard Time": "Pacific/Guadalcanal",
  "UTC+12": "Etc/GMT-12", "New Zealand Standard Time": "Pacific/Auckland", "Fiji Standard Time": "Pacific/Fiji",
  "Tonga Standard Time": "Pacific/Tongatapu", "Samoa Standard Time": "Pacific/Apia",
  "Line Islands Standard Time": "Pacific/Kiritimati",
};

const icsZoneOk = new Map();
/** Whether this JavaScript knows `name` as a time zone (IANA names, "UTC"). */
function icsIsZone(name) {
  if (!name || typeof name !== "string") return false;
  if (!icsZoneOk.has(name)) {
    let ok = true;
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: name });
    } catch {
      ok = false;
    }
    icsZoneOk.set(name, ok);
  }
  return icsZoneOk.get(name);
}

const icsFormatters = new Map();
/** A zone of the IANA database, read through Intl: its offset at an instant, remembered per minute. */
function icsIanaZone(name) {
  let fmt = icsFormatters.get(name);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("en-US", { timeZone: name, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" });
    icsFormatters.set(name, fmt);
  }
  const memo = new Map();
  return {
    id: name,
    off(t) {
      const k = Math.floor(t / 60000);
      let o = memo.get(k);
      if (o == null) {
        const p = {};
        for (const x of fmt.formatToParts(new Date(k * 60000))) p[x.type] = +x.value;
        o = Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute, p.second) - k * 60000;
        if (memo.size > 20000) memo.clear();
        memo.set(k, o);
      }
      return o;
    },
  };
}
const icsFixedZone = (ms, id = `fixed:${ms}`) => ({ id, off: () => ms });
const ICS_UTC = icsFixedZone(0, "UTC");

/** "+0700", "-0330" (TZOFFSETFROM / TZOFFSETTO) in ms. */
function icsOffset(v) {
  const m = /^([+-])(\d{2})(\d{2})(\d{2})?$/.exec(String(v || "").trim());
  return m ? (m[1] === "-" ? -1 : 1) * ((+m[2]) * 3600 + (+m[3]) * 60 + (+(m[4] || 0))) * 1000 : null;
}

/**
 * A feed's own VTIMEZONE, for a name neither IANA nor Windows ("Customized Time Zone", an old
 * Exchange "(UTC+07:00) Bangkok, Hanoi, Jakarta"): its STANDARD and DAYLIGHT parts each start on
 * a wall clock of the offset before (TZOFFSETFROM), repeat by their own RRULE or RDATEs, and bring
 * TZOFFSETTO. The offset at an instant is that of the last onset before it.
 */
function icsVtzZone(def) {
  const years = new Map();
  const onsets = (y) => {
    if (years.has(y)) return years.get(y);
    const from = Date.UTC(y - 1, 0, 1);
    const to = Date.UTC(y + 1, 0, 1);
    const list = [];
    for (const p of def.parts) {
      if (p.start == null || p.from == null || p.to == null) continue;
      // A part that does not repeat (a zone that dropped summer time in 2016) counts from its
      // start however long ago; a rule's last onset before a time is in that year or the one before.
      const walls = p.rule ? icsRuleWalls(p.start, p.rule, from, to, null) : [];
      for (const w of walls) list.push({ at: w - p.from, to: p.to });
      for (const w of p.rule ? p.rdates : [p.start, ...p.rdates]) if (w < to) list.push({ at: w - p.from, to: p.to });
    }
    list.sort((a, b) => a.at - b.at);
    years.set(y, list);
    return list;
  };
  const first = def.parts.filter((p) => p.start != null).sort((a, b) => a.start - b.start)[0];
  return {
    id: `vtz:${def.id}`,
    off(t) {
      const y = new Date(t).getUTCFullYear();
      let best = null;
      for (const o of onsets(y)) if (o.at <= t) best = o;
      if (best) return best.to;
      // Before its first onset: the offset its first part came from.
      return first ? (first.from ?? first.to) : 0;
    },
  };
}

/** The instant of a wall clock in a zone. A time the clocks skip (02:30 as they go forward) takes
 * the offset from before the change, so it lands an hour later as RFC 5545 says; a time that
 * comes twice (as they go back) is its first. */
function icsInstant(wall, zone) {
  if (!zone || zone === ICS_UTC) return wall;
  const before = zone.off(wall - ICS_DAY);
  const after = zone.off(wall + ICS_DAY);
  const a = wall - before;
  const b = wall - after;
  const okA = zone.off(a) === before;
  const okB = zone.off(b) === after;
  if (okA && okB) return Math.min(a, b);
  if (okA) return a;
  if (okB) return b;
  return a;
}
/** The wall clock of an instant in a zone. */
const icsWall = (t, zone) => (zone ? t + zone.off(t) : t);

/**
 * The zone a TZID names in this calendar: an IANA name; a Windows name; an IANA name at the end
 * of a longer one ("/mozilla.org/20050126_1/Europe/Berlin"); the feed's VTIMEZONE of that name;
 * a "(UTC+07:00) ..." or "GMT+0700" as a fixed offset. Null when nothing fits: the time floats.
 */
function icsZone(cal, tzid) {
  if (!tzid) return null;
  if (cal.zoneCache.has(tzid)) return cal.zoneCache.get(tzid);
  let zone = null;
  const name = tzid.trim();
  const win = ICS_WINDOWS_ZONES[name] || ICS_WINDOWS_ZONES[name.replace(/\s+/g, " ")];
  const tail = /([A-Za-z]+(?:\/[A-Za-z0-9_+-]+){1,2})$/.exec(name)?.[1];
  if (/^(utc|gmt|z|etc\/utc|etc\/gmt)$/i.test(name)) zone = ICS_UTC;
  else if (icsIsZone(name) && name.includes("/")) zone = icsIanaZone(name);
  else if (win && icsIsZone(win)) zone = icsIanaZone(win);
  else if (tail && icsIsZone(tail)) zone = icsIanaZone(tail);
  else if (cal.vtz[name]) zone = icsVtzZone(cal.vtz[name]);
  else {
    const m = /(?:UTC|GMT)\s*([+-])\s*(\d{1,2})(?::?(\d{2}))?/i.exec(name);
    if (m) zone = icsFixedZone((m[1] === "-" ? -1 : 1) * ((+m[2]) * 60 + (+(m[3] || 0))) * 60000);
    else if (icsIsZone(name)) zone = icsIanaZone(name);
  }
  cal.zoneCache.set(tzid, zone);
  return zone;
}

// --- parsing ------------------------------------------------------------------------------------

const ICS_WEEKDAYS = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };

/** An RRULE value: FREQ, INTERVAL, COUNT, UNTIL, BYDAY (with ordinals), BYMONTHDAY, BYMONTH,
 * BYSETPOS, WKST. Null for one this widget cannot follow (no FREQ). */
function icsRule(v) {
  const r = { interval: 1, wkst: 1 };
  for (const part of String(v || "").split(";")) {
    const [k, val = ""] = part.split("=");
    const key = k.trim().toUpperCase();
    const ints = () => val.split(",").map((x) => parseInt(x, 10)).filter((n) => Number.isFinite(n) && n !== 0);
    if (key === "FREQ") r.freq = val.trim().toUpperCase();
    else if (key === "INTERVAL") r.interval = Math.max(1, parseInt(val, 10) || 1);
    else if (key === "COUNT") r.count = Math.max(0, parseInt(val, 10) || 0);
    else if (key === "UNTIL") r.until = icsDate(val);
    else if (key === "BYMONTHDAY") r.byMonthDay = ints();
    else if (key === "BYMONTH") r.byMonth = ints().filter((n) => n >= 1 && n <= 12);
    else if (key === "BYSETPOS") r.bySetPos = ints();
    else if (key === "WKST" && ICS_WEEKDAYS[val.trim().toUpperCase()] != null) r.wkst = ICS_WEEKDAYS[val.trim().toUpperCase()];
    else if (key === "BYDAY") {
      r.byDay = val.split(",").map((x) => /^([+-]?\d{1,2})?(SU|MO|TU|WE|TH|FR|SA)$/i.exec(x.trim())).filter(Boolean)
        .map((m) => ({ n: m[1] ? parseInt(m[1], 10) : 0, wd: ICS_WEEKDAYS[m[2].toUpperCase()] }));
    }
  }
  return r.freq ? r : null;
}

/**
 * The calendar in a feed: its name and zone (X-WR-CALNAME, X-WR-TIMEZONE), its VTIMEZONEs, and
 * each VEVENT's properties as read (dates resolved later, against the zones). Anything that is not
 * a VCALENDAR throws, with `code: "NOT_ICS"`: a link to a calendar's web page rather than its feed.
 */
function icsParse(text) {
  const lines = icsUnfold(text);
  if (!lines.some((l) => /^BEGIN:VCALENDAR\s*$/i.test(l))) throw Object.assign(new Error("not an iCalendar file"), { code: "NOT_ICS" });
  // The feed's own zones by the name it gives them: a list with no names of its own, so a zone
  // the feed calls "constructor" is found (or not) as any other, and breaks nothing.
  const cal = { name: "", tz: "", vtz: Object.create(null), events: [], zoneCache: new Map() };
  const stack = [];
  let ev = null;
  let tz = null;
  let part = null;
  for (const raw of lines) {
    const line = icsLine(raw);
    if (!line) continue;
    const { name, params, value } = line;
    if (name === "BEGIN") {
      const what = value.trim().toUpperCase();
      stack.push(what);
      if (what === "VEVENT") ev = { props: {}, exdates: [], rdates: [], attendees: [] };
      else if (what === "VTIMEZONE") tz = { id: "", parts: [] };
      else if (tz && (what === "STANDARD" || what === "DAYLIGHT")) part = { kind: what, rdates: [] };
      continue;
    }
    if (name === "END") {
      const what = value.trim().toUpperCase();
      // Close up to the matching BEGIN, so one missing END does not swallow the rest.
      while (stack.length && stack.pop() !== what);
      if (what === "VEVENT" && ev) {
        cal.events.push(ev);
        ev = null;
      } else if (what === "VTIMEZONE" && tz) {
        if (tz.id) cal.vtz[tz.id] = tz;
        tz = null;
      } else if ((what === "STANDARD" || what === "DAYLIGHT") && tz && part) {
        tz.parts.push(part);
        part = null;
      }
      continue;
    }
    const inside = stack[stack.length - 1];
    if (part && (inside === "STANDARD" || inside === "DAYLIGHT")) {
      if (name === "DTSTART") part.start = icsDate(value)?.wall ?? null;
      else if (name === "TZOFFSETFROM") part.from = icsOffset(value);
      else if (name === "TZOFFSETTO") part.to = icsOffset(value);
      else if (name === "RRULE") part.rule = icsRule(value);
      else if (name === "RDATE") part.rdates.push(...value.split(",").map((v) => icsDate(v)?.wall).filter((w) => w != null));
    } else if (tz && inside === "VTIMEZONE") {
      if (name === "TZID") tz.id = value.trim();
    } else if (ev && inside === "VEVENT") {
      if (name === "EXDATE") ev.exdates.push({ params, value });
      else if (name === "RDATE") ev.rdates.push({ params, value });
      else if (name === "ATTENDEE") ev.attendees.push({ params, value });
      else if (!(name in ev.props)) ev.props[name] = { params, value };
    } else if (inside === "VCALENDAR") {
      if (name === "X-WR-CALNAME") cal.name = icsText(value).trim();
      else if (name === "X-WR-TIMEZONE") cal.tz = value.trim();
    }
  }
  return cal;
}

/** A date property of an event, resolved: its wall clock, zone and instant; null when unreadable. */
function icsWhen(cal, prop, floating) {
  if (!prop) return null;
  const d = icsDate(prop.value);
  if (!d) return null;
  if (d.date) return { wall: d.wall, date: true, zone: floating, t: icsInstant(d.wall, floating) };
  const zone = d.utc ? ICS_UTC : icsZone(cal, prop.params.TZID) || floating;
  return { wall: d.wall, date: false, zone, t: icsInstant(d.wall, zone) };
}
/** Every date of a multi-valued EXDATE / RDATE line, resolved like icsWhen. */
function icsWhens(cal, lines, floating) {
  const out = [];
  for (const l of lines) for (const v of l.value.split(",")) {
    const w = icsWhen(cal, { params: l.params, value: v }, floating);
    if (w) out.push(w);
  }
  return out;
}

// --- recurrence ---------------------------------------------------------------------------------

const icsDow = (day) => (((day + 4) % 7) + 7) % 7; // day 0, 1970-01-01, was a Thursday
const icsDayOf = (y, m, d) => Math.floor(Date.UTC(y, m, d) / ICS_DAY);
const icsDaysIn = (y, m) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();

/** The days of month `m` of year `y` (day numbers) that BYDAY and BYMONTHDAY pick, or the
 * day-of-month `dom` of the first occurrence when neither is given. */
function icsMonthDays(y, m, rule, dom) {
  const n = icsDaysIn(y, m);
  const first = icsDayOf(y, m, 1);
  let days = null;
  if (rule.byMonthDay) {
    days = rule.byMonthDay.map((d) => (d > 0 ? d : n + d + 1)).filter((d) => d >= 1 && d <= n).map((d) => first + d - 1);
  }
  if (rule.byDay) {
    const set = new Set();
    for (const { n: nth, wd } of rule.byDay) {
      const all = [];
      for (let d = 0; d < n; d++) if (icsDow(first + d) === wd) all.push(first + d);
      if (!nth) all.forEach((d) => set.add(d));
      else {
        const pick = nth > 0 ? all[nth - 1] : all[all.length + nth];
        if (pick != null) set.add(pick);
      }
    }
    days = days ? days.filter((d) => set.has(d)) : [...set];
  }
  if (!days) days = dom <= n ? [first + dom - 1] : [];
  return days;
}

/** The candidate days of one period of a rule: a day, a week starting on `p`, a month (y*12+m),
 * a year. */
function icsPeriodDays(rule, p, startDay) {
  const sd = new Date(startDay * ICS_DAY);
  const inMonths = (day) => !rule.byMonth || rule.byMonth.includes(new Date(day * ICS_DAY).getUTCMonth() + 1);
  let days;
  switch (rule.freq) {
    case "DAILY": {
      const d = new Date(p * ICS_DAY);
      const dom = d.getUTCDate();
      const n = icsDaysIn(d.getUTCFullYear(), d.getUTCMonth());
      const okDom = !rule.byMonthDay || rule.byMonthDay.some((x) => (x > 0 ? x : n + x + 1) === dom);
      const okDay = !rule.byDay || rule.byDay.some((b) => b.wd === icsDow(p));
      days = okDom && okDay ? [p] : [];
      break;
    }
    case "WEEKLY": {
      days = [];
      for (let i = 0; i < 7; i++) {
        const d = p + i;
        if (rule.byDay ? rule.byDay.some((b) => b.wd === icsDow(d)) : icsDow(d) === icsDow(startDay)) days.push(d);
      }
      break;
    }
    case "MONTHLY": {
      const y = Math.floor(p / 12);
      const m = p - y * 12;
      days = icsMonthDays(y, m, rule, sd.getUTCDate());
      break;
    }
    case "YEARLY": {
      const y = p;
      days = [];
      if (rule.byMonth) {
        for (const m of rule.byMonth) days.push(...icsMonthDays(y, m - 1, rule, sd.getUTCDate()));
      } else if (rule.byMonthDay) {
        for (let m = 0; m < 12; m++) days.push(...icsMonthDays(y, m, rule, sd.getUTCDate()));
      } else if (rule.byDay) {
        // BYDAY across the whole year: every such weekday, or the nth of the year.
        const first = icsDayOf(y, 0, 1);
        const last = icsDayOf(y, 11, 31);
        for (const { n, wd } of rule.byDay) {
          const all = [];
          for (let d = first; d <= last; d++) if (icsDow(d) === wd) all.push(d);
          if (!n) days.push(...all);
          else {
            const pick = n > 0 ? all[n - 1] : all[all.length + n];
            if (pick != null) days.push(pick);
          }
        }
      } else {
        const m = sd.getUTCMonth();
        if (sd.getUTCDate() <= icsDaysIn(y, m)) days.push(icsDayOf(y, m, sd.getUTCDate()));
      }
      break;
    }
    default:
      return [];
  }
  days = [...new Set(days)].filter(inMonths).sort((a, b) => a - b);
  if (rule.bySetPos && days.length) {
    const picked = rule.bySetPos.map((i) => (i > 0 ? days[i - 1] : days[days.length + i])).filter((d) => d != null);
    days = [...new Set(picked)].sort((a, b) => a - b);
  }
  return days;
}

/** The period a day falls in, and how many days or months one period moves. */
function icsPeriodOf(rule, day) {
  const d = new Date(day * ICS_DAY);
  switch (rule.freq) {
    case "DAILY": return day;
    case "WEEKLY": return day - ((icsDow(day) - rule.wkst + 7) % 7);
    case "MONTHLY": return d.getUTCFullYear() * 12 + d.getUTCMonth();
    case "YEARLY": return d.getUTCFullYear();
    default: return null;
  }
}
const icsStep = (rule) => (rule.freq === "WEEKLY" ? 7 : 1) * rule.interval;

/**
 * The wall clocks a rule makes from `start` (its first occurrence, which always counts, as
 * Google and Outlook treat it), from `from` up to `to`. COUNT counts from the start, so a rule
 * with one walks every period; one without jumps to just before `from`. `untilWall`: UNTIL as a
 * wall clock of the event's zone (null: UNTIL read as a wall clock itself). At most 2000 come
 * back, and at most 100,000 periods are walked, for a rule gone wrong.
 */
function icsRuleWalls(start, rule, from, to, untilWall) {
  const out = [];
  if (!rule || !["DAILY", "WEEKLY", "MONTHLY", "YEARLY"].includes(rule.freq)) {
    if (start >= from && start <= to) out.push(start);
    return out;
  }
  const tod = ((start % ICS_DAY) + ICS_DAY) % ICS_DAY;
  const startDay = Math.floor(start / ICS_DAY);
  let until = untilWall;
  if (until == null && rule.until) until = rule.until.date ? rule.until.wall + ICS_DAY - 1 : rule.until.wall;
  const count = rule.count || Infinity;
  let n = 1;
  if (start >= from && start <= to && (until == null || start <= until)) out.push(start);
  let p = icsPeriodOf(rule, startDay);
  const step = icsStep(rule);
  if (count === Infinity && from > start) {
    // Jump whole steps to the period before the one `from` falls in.
    const target = icsPeriodOf(rule, Math.floor(from / ICS_DAY));
    const k = Math.floor((target - p) / step) - 1;
    if (k > 0) p += k * step;
  }
  for (let walked = 0; walked < 100000; walked++, p += step) {
    const periodStart = rule.freq === "MONTHLY" ? icsDayOf(Math.floor(p / 12), p % 12, 1) : rule.freq === "YEARLY" ? icsDayOf(p, 0, 1) : p;
    if (periodStart * ICS_DAY > to || (until != null && periodStart * ICS_DAY > until)) break;
    for (const day of icsPeriodDays(rule, p, startDay)) {
      const w = day * ICS_DAY + tod;
      if (w <= start) continue;
      if (until != null && w > until) return out;
      if (++n > count) return out;
      if (w > to) return out;
      if (w >= from) {
        out.push(w);
        if (out.length >= 2000) return out;
      }
    }
  }
  return out;
}

// --- events -------------------------------------------------------------------------------------

/**
 * The occurrences of a parsed calendar that touch [from, to] (epoch ms), oldest first:
 * recurring events expanded on their wall clock, EXDATEs taken out, instances a RECURRENCE-ID
 * moved or cancelled replaced, cancelled events left out. `zone` (an IANA name): where floating
 * times are, when the feed does not say (X-WR-TIMEZONE), and the days all-day events fall on.
 *
 * Each: { uid, title, where, desc, url, start, end (epoch ms), allDay, startDay, endDay
 * ("YYYY-MM-DD", the end exclusive, for all-day events), status, attendees, ...raw }.
 */
function icsExpand(cal, { from, to, zone } = {}) {
  const view = icsIsZone(zone) ? icsIanaZone(zone) : ICS_UTC;
  const floating = icsIsZone(cal.tz) && cal.tz.includes("/") ? icsIanaZone(cal.tz) : view;
  const out = [];
  // The newest copy of each event (SEQUENCE), and the instances overridden, by UID.
  const masters = new Map();
  const overrides = new Map();
  for (const ev of cal.events) {
    const uid = (ev.props.UID?.value || "").trim() || `${ev.props.SUMMARY?.value || ""}|${ev.props.DTSTART?.value || ""}`;
    const seq = parseInt(ev.props.SEQUENCE?.value, 10) || 0;
    const rid = ev.props["RECURRENCE-ID"];
    if (rid) {
      const at = icsWhen(cal, rid, floating);
      if (!at) continue;
      const k = at.date ? icsDayKey(at.wall) : at.t;
      const map = overrides.get(uid) || new Map();
      const had = map.get(k);
      if (!had || had.seq <= seq) map.set(k, { ev, seq });
      overrides.set(uid, map);
    } else {
      const had = masters.get(uid);
      if (!had || had.seq <= seq) masters.set(uid, { ev, seq });
    }
  }
  const status = (ev) => (ev.props.STATUS?.value || "").trim().toUpperCase();

  // One occurrence of `ev` starting at `start` (resolved), lasting as the event does.
  const occurrence = (ev, uid, start, dur) => {
    let s;
    let e;
    if (start.date) {
      const endWall = start.wall + Math.max(ICS_DAY, dur.wall + Math.floor(dur.exact / ICS_DAY) * ICS_DAY);
      s = icsInstant(start.wall, view);
      e = icsInstant(endWall, view);
      return { uid, allDay: true, start: s, end: e, startDay: icsDayKey(start.wall), endDay: icsDayKey(endWall), ev };
    }
    s = start.t;
    e = icsInstant(start.wall + dur.wall, start.zone) + dur.exact;
    if (e < s) e = s;
    return { uid, allDay: false, start: s, end: e, ev };
  };

  // How long an event lasts: to DTEND (on the wall clock when it is in the same zone), else
  // DURATION, else a day for a date and nothing for a time.
  const durationOf = (ev, start) => {
    const end = icsWhen(cal, ev.props.DTEND, floating);
    if (end && start) {
      if (start.date || end.date) return { wall: Math.max(0, end.wall - start.wall), exact: 0 };
      if (end.zone === start.zone) return { wall: Math.max(0, end.wall - start.wall), exact: 0 };
      return { wall: 0, exact: Math.max(0, end.t - start.t) };
    }
    const d = icsDuration(ev.props.DURATION?.value);
    if (d) return d;
    return { wall: start?.date ? ICS_DAY : 0, exact: 0 };
  };

  const keep = (o) => o.end > from && o.start <= to || (o.start >= from && o.start <= to);

  for (const [uid, { ev }] of masters) {
    if (status(ev) === "CANCELLED") continue;
    const start = icsWhen(cal, ev.props.DTSTART, floating);
    if (!start) continue;
    const dur = durationOf(ev, start);
    const over = overrides.get(uid);
    const rule = ev.props.RRULE ? icsRule(ev.props.RRULE.value) : null;
    // EXDATEs as instants, or as days for an all-day event (and for a date given to a timed one).
    const exWhens = icsWhens(cal, ev.exdates, floating);
    const ex = new Set(exWhens.map((x) => (start.date ? icsDayKey(x.wall) : x.t)));
    const exDays = new Set(exWhens.filter((x) => x.date).map((x) => icsDayKey(x.wall)));
    // A wall-clock window wide enough for any zone and for occurrences that started before `from`.
    const span = dur.wall + dur.exact + 2 * ICS_DAY;
    const wFrom = icsWall(from, start.zone) - span;
    const wTo = icsWall(to, start.zone) + ICS_DAY;
    let walls;
    if (rule) {
      let untilWall = null;
      if (rule.until && !rule.until.date) untilWall = rule.until.utc ? icsWall(rule.until.wall, start.zone) : rule.until.wall;
      walls = icsRuleWalls(start.wall, rule, wFrom, wTo, untilWall);
    } else walls = start.wall >= wFrom && start.wall <= wTo ? [start.wall] : [];
    for (const r of icsWhens(cal, ev.rdates, floating)) {
      const w = start.date || r.date ? r.wall : icsWall(r.t, start.zone);
      if (w >= wFrom && w <= wTo && !walls.includes(w)) walls.push(w);
    }
    walls.sort((a, b) => a - b);
    for (const w of walls) {
      const at = { wall: w, date: start.date, zone: start.zone, t: icsInstant(w, start.zone) };
      const k = start.date ? icsDayKey(w) : at.t;
      // An override whose RECURRENCE-ID is a date is keyed by its day: it replaces a timed
      // instance on that day too, as a date in EXDATE does.
      if (ex.has(k) || exDays.has(icsDayKey(w)) || over?.has(k) || over?.has(icsDayKey(w))) continue;
      const o = occurrence(ev, uid, at, dur);
      if (keep(o)) out.push(o);
    }
  }
  // The instances moved or changed, on their own; a cancelled one is gone. An override whose
  // master is not in the feed (an invitation to one instance) shows too.
  for (const [uid, map] of overrides) {
    for (const { ev } of map.values()) {
      if (status(ev) === "CANCELLED") continue;
      const start = icsWhen(cal, ev.props.DTSTART, floating);
      if (!start) continue;
      const o = occurrence(ev, uid, start, durationOf(ev, start));
      if (keep(o)) out.push(o);
    }
  }
  out.sort((a, b) => a.start - b.start || (b.allDay ? 1 : 0) - (a.allDay ? 1 : 0) || a.end - b.end);
  return out.map(({ ev, ...o }) => ({
    ...o,
    title: icsText(ev.props.SUMMARY?.value || "").trim(),
    where: icsText(ev.props.LOCATION?.value || "").trim(),
    desc: icsText(ev.props.DESCRIPTION?.value || ""),
    url: (ev.props.URL?.value || "").trim(),
    conference: (ev.props["X-GOOGLE-CONFERENCE"]?.value || ev.props["X-MICROSOFT-SKYPETEAMSMEETINGURL"]?.value || "").trim(),
    status: status(ev),
    transparent: (ev.props.TRANSP?.value || "").trim().toUpperCase() === "TRANSPARENT",
    attendees: ev.attendees.map((a) => ({ email: a.value.replace(/^mailto:/i, "").trim().toLowerCase(), partstat: (a.params.PARTSTAT || "").toUpperCase() })),
  }));
}

// --- meeting links ------------------------------------------------------------------------------

// Links that join an online meeting, in the order they are looked for: a Teams invitation also
// carries other links (help, options), so the join link itself is matched, never any URL.
const ICS_JOIN = [
  ["teams", /https:\/\/teams\.(?:microsoft|live)\.com\/(?:l\/meetup-join|meet|dl\/launcher)\/[^\s<>"'\]]+/i],
  ["meet", /https:\/\/meet\.google\.com\/(?:[a-z]{3,4}-[a-z]{4}-[a-z]{3,4}|lookup\/[\w-]+)(?:\?[^\s<>"'\]]*)?/i],
  ["zoom", /https:\/\/(?:[\w-]+\.)?zoom(?:gov)?\.(?:us|com)\/(?:j|my|w|s|wc\/join)\/[^\s<>"'\]]+/i],
  ["webex", /https:\/\/[\w-]+\.webex\.com\/(?:meet|join|[\w-]+\/j\.php|wbxmjs|webappng|[\w-]+\/meet)[^\s<>"'\]]*/i],
];

/** The first meeting link in some texts (location, conference property, description, URL): its
 * kind ("teams", "meet", "zoom", "webex") and URL, or null. */
function icsJoinLink(...texts) {
  for (const raw of texts) {
    if (!raw) continue;
    const text = String(raw).slice(0, 20000);
    for (const [kind, re] of ICS_JOIN) {
      const m = re.exec(text);
      if (m) {
        // A link in HTML or in brackets: its entities decoded, trailing punctuation dropped.
        const url = m[0].replace(/&amp;/gi, "&").replace(/[).,;>]+$/, "");
        return { kind, url };
      }
    }
  }
  return null;
}
