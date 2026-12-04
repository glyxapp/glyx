const STR = {
  same: { en: "same time", vi: "cùng giờ" },
  hours: { en: "{h}h", vi: "{h}h" },
  hoursMinutes: { en: "{h}h {m}m", vi: "{h}h{m}" },
  tomorrow: { en: "tomorrow", vi: "ngày mai" },
  yesterday: { en: "yesterday", vi: "hôm qua" },
  invalid: { en: "invalid zone", vi: "sai múi giờ" },
  week: { en: "Week {n}", vi: "Tuần {n}" },
  dayPassed: { en: "How much of today has passed", vi: "Phần đã qua của hôm nay" },
};
const T = host.strings(STR);

let cfg = { hour24: true, seconds: false, zones: [] };

// A formatter is kept: building one costs far more than using it, and the clock asks every second.
const formats = new Map();
function format(locale, options) {
  const key = `${locale}|${JSON.stringify(options)}`;
  let f = formats.get(key);
  if (!f) {
    if (formats.size >= 64) formats.clear();
    formats.set(key, (f = new Intl.DateTimeFormat(locale, options)));
  }
  return f;
}

function time(timeZone, withSeconds = false) {
  return format(host.locale, {
    hour: "2-digit", minute: "2-digit", second: withSeconds ? "2-digit" : undefined, hour12: !cfg.hour24, timeZone,
  }).format(new Date());
}

/** Wall-clock time in a zone, as minutes since the epoch, so zones can be compared. */
function wallMinutes(timeZone, now) {
  const p = Object.fromEntries(
    format("en-US", {
      timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric",
    }).formatToParts(now).map((x) => [x.type, x.value]),
  );
  return { minutes: Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) / 60000, hour: +p.hour };
}

/** "+6h", "−1h 30m", "same time". */
function offsetLabel(diff) {
  if (!diff) return T("same");
  const sign = diff > 0 ? "+" : "−";
  const abs = Math.abs(diff);
  const h = Math.floor(abs / 60);
  return sign + (abs % 60 ? T("hoursMinutes", { h, m: abs % 60 }) : T("hours", { h }));
}

/** ISO week number of a wall-clock day, given as a UTC date. */
function isoWeek(d) {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
  return Math.ceil(((t - Date.UTC(t.getUTCFullYear(), 0, 1)) / 86400000 + 1) / 7);
}

// Twelve ticks on the analog face, drawn once.
const NS = "http://www.w3.org/2000/svg";
document.getElementById("ticks").append(
  ...Array.from({ length: 12 }, (_, i) => {
    const a = (i / 12) * 2 * Math.PI;
    const line = document.createElementNS(NS, "line");
    const inner = i % 3 === 0 ? 36 : 39;
    line.setAttribute("x1", String(50 + inner * Math.sin(a)));
    line.setAttribute("y1", String(50 - inner * Math.cos(a)));
    line.setAttribute("x2", String(50 + 43 * Math.sin(a)));
    line.setAttribute("y2", String(50 - 43 * Math.cos(a)));
    line.setAttribute("class", i % 3 === 0 ? "tick major" : "tick");
    return line;
  }),
);

/** The hands at the user's wall-clock time (`local`, from wallMinutes). */
function hands(now, local) {
  const s = now.getSeconds();
  const m = (local.minutes % 60) + s / 60;
  const h = (local.hour % 12) + m / 60;
  const turn = (id, deg) => document.getElementById(id).setAttribute("transform", `rotate(${deg} 50 50)`);
  turn("hh", h * 30);
  turn("mh", m * 6);
  turn("sh", s * 6);
}

/** The local time with its seconds and AM / PM in spans, so they can be drawn smaller. */
function setTime(el, withSeconds) {
  const parts = format(host.locale, {
    hour: "2-digit", minute: "2-digit", second: withSeconds ? "2-digit" : undefined, hour12: !cfg.hour24, timeZone: host.timeZone,
  }).formatToParts(new Date());
  const at = (type) => parts.findIndex((p) => p.type === type);
  const join = (from, to) => parts.slice(from, to + 1).map((p) => p.value).join("");
  const minute = at("minute");
  const main = join(at("hour"), minute);
  const sec = withSeconds && at("second") > minute ? join(minute + 1, at("second")) : "";
  const ap = parts.find((p) => p.type === "dayPeriod")?.value || "";
  const texts = [main, sec, ap].map((t) => t.trim());
  // The same parts as last time (every tick but the first): only their text is set, and only where
  // it changed, so the page is not measured again each second (the SDK fits it when nodes change).
  const shape = `${!!sec}|${!!ap}`;
  const nodes = [el.firstChild, sec && el.querySelector(".sec")?.firstChild, ap && el.querySelector(".ap")?.firstChild];
  if (el.dataset.shape === shape && nodes.every((n, i) => !texts[i] || n?.nodeType === Node.TEXT_NODE)) {
    nodes.forEach((n, i) => texts[i] && n.nodeValue !== texts[i] && (n.nodeValue = texts[i]));
    return;
  }
  const span = (cls, text) => Object.assign(document.createElement("span"), { className: cls, textContent: text });
  el.replaceChildren(texts[0], ...(sec ? [span("sec", texts[1])] : []), ...(ap ? [span("ap", texts[2])] : []));
  el.dataset.shape = shape;
}

function zoneRow(z, now, local) {
  const li = document.createElement("li");
  const dot = document.createElement("i");
  const name = document.createElement("span");
  const meta = document.createElement("small");
  const value = document.createElement("b");
  // The zone's day, night shaded, with a marker at its hour (shown on taller sizes).
  const strip = document.createElement("span");
  const mark = document.createElement("i");
  dot.className = "dn";
  name.className = "zn";
  strip.className = "zbar";
  strip.append(mark);
  name.textContent = z.label || z.tz.split("/").pop().replace(/_/g, " ");
  try {
    const wall = wallMinutes(z.tz, now);
    const diff = Math.round(wall.minutes - local.minutes);
    // Day rolls over when the zone's date differs from ours.
    const dayDiff = Math.floor((wall.minutes) / 1440) - Math.floor(local.minutes / 1440);
    const day = dayDiff > 0 ? T("tomorrow") : dayDiff < 0 ? T("yesterday") : "";
    const night = wall.hour < 6 || wall.hour >= 18;
    li.classList.toggle("night", night);
    li.title = `${z.tz} · ${offsetLabel(diff)}${day ? ` · ${day}` : ""}`;
    meta.textContent = [offsetLabel(diff), day].filter(Boolean).join(" · ");
    value.textContent = time(z.tz);
    mark.style.left = `${(((wall.minutes % 1440) + 1440) % 1440 / 1440) * 100}%`;
  } catch {
    value.textContent = T("invalid");
    strip.hidden = true;
  }
  li.append(dot, name, meta, value, strip);
  return li;
}

/** Today's date in words, and its week number unless the options leave it out. */
function today(now, local) {
  const date = format(host.locale, { weekday: "long", day: "numeric", month: "long", timeZone: host.timeZone }).format(now);
  const week = cfg.showWeek === false ? "" : T("week", { n: isoWeek(new Date(local.minutes * 60000)) });
  return { date, week };
}

/** What the date, the day's line and the zones were last drawn for: they change with the minute, not the second. */
let drawnFor = "";

function render() {
  const now = new Date();
  const tz = host.timeZone;
  // The user's wall clock; also a UTC date of the same day for the week number.
  const local = wallMinutes(tz, now);
  const showSeconds = !!cfg.seconds && host.variant !== "analog";
  setTime(document.getElementById("time"), showSeconds);
  if (host.variant === "analog") hands(now, local);
  const minute = JSON.stringify([local.minutes, tz, host.locale, cfg.hour24, cfg.showWeek, cfg.zones]);
  if (minute === drawnFor) return;
  drawnFor = minute;
  const { date, week } = today(now, local);
  document.getElementById("date").textContent = date;
  document.getElementById("week").textContent = week;
  // The short date for one-line and mini sizes: "Fri 30 Oct".
  document.getElementById("dshort").textContent = format(host.locale, { weekday: "short", day: "numeric", month: "short", timeZone: tz }).format(now);
  // How far through the day we are, as a thin line under the date.
  const dayPct = (((local.minutes % 1440) + 1440) % 1440 / 1440) * 100;
  document.getElementById("day").style.width = `${dayPct.toFixed(1)}%`;
  document.querySelector(".daybar").title = T("dayPassed");
  document.getElementById("zones").replaceChildren(...(cfg.zones || []).map((z) => zoneRow(z, now, local)));
}

// The skin's line under the date, worked out by the host (src/themes/index.js clockLineOf).
host.onTheme((vars) => {
  document.getElementById("skinline").textContent = vars?.line || "";
});

host.widget({
  // Nothing to load: the time. The host ticks the page while the window is hidden (svc/provided.rs).
  source: { from: "clock" },
  // Every minute, or every second when seconds or the analog second hand are shown.
  tick: ({ config, variant }) => (variant === "analog" || config.seconds ? "second" : "minute"),
  render({ config }) {
    cfg = config;
    render();
  },
  // The card's name for screen readers (and the tray, should it ever be given the permission):
  // the time to the minute and the date; the SDK sends it only when it changes.
  glance({ config }) {
    cfg = config;
    const now = new Date();
    const { date, week } = today(now, wallMinutes(host.timeZone, now));
    return { text: time(host.timeZone), sub: [date, week].filter(Boolean).join(" · ") };
  },
});
