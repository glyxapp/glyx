// Weather from Open-Meteo (no API key): now, the hours ahead and the week. The forecast is the
// widget's source ({ place, imperial, w }, docs/widget-data.md §7.3): the host keeps it and it is
// drawn at once on the next start. Between refreshes the hours move on with the place's clock
// (the minute tick), so "Now" is now even on a forecast fetched a while ago.

const STR = {
  now: { en: "Now", vi: "Bây giờ" },
  today: { en: "Today", vi: "Hôm nay" },
  feels: { en: "Feels", vi: "Cảm giác" },
  // Short in Vietnamese, beside the hero in a week card; the tooltip says it is today's highest.
  rainToday: { en: "Rain today", vi: "Mưa" },
  rainTodayTip: { en: "Highest chance of rain today", vi: "Khả năng mưa cao nhất hôm nay" },
  humidity: { en: "Humidity", vi: "Độ ẩm" },
  wind: { en: "Wind", vi: "Gió" },
  uv: { en: "UV", vi: "UV" },
  uvTip: { en: "Today's maximum UV index", vi: "Chỉ số UV cao nhất hôm nay" },
  sunrise: { en: "Sunrise", vi: "Bình minh" },
  sunset: { en: "Sunset", vi: "Hoàng hôn" },
  uvLow: { en: "low", vi: "thấp" },
  uvModerate: { en: "moderate", vi: "trung bình" },
  uvHigh: { en: "high", vi: "cao" },
  uvVeryHigh: { en: "very high", vi: "rất cao" },
  next24: { en: "Next 24 hours", vi: "24 giờ tới" },
  temperature: { en: "Temperature", vi: "Nhiệt độ" },
  // Not "Mưa tới", which reads as "rain is coming".
  rainUpTo: { en: "Rain up to", vi: "Mưa tối đa" },
  rainLine: { en: "Rain {rain} today", vi: "Mưa {rain} hôm nay" },
  range: { en: "H {hi} · L {lo} · Rain today {rain}", vi: "Cao {hi} · Thấp {lo} · Mưa hôm nay {rain}" },
  credit: { en: "Weather data by Open-Meteo.com", vi: "Dữ liệu thời tiết: Open-Meteo.com" },
  notFound: { en: "Location \"{place}\" not found", vi: "Không tìm thấy \"{place}\"" },
};
const T = host.strings(STR);
const el = host.el;

// WMO weather interpretation codes used by Open-Meteo.
const WMO = {
  0: { en: "Clear sky", vi: "Trời quang" },
  1: { en: "Mainly clear", vi: "Ít mây" },
  2: { en: "Partly cloudy", vi: "Có mây" },
  3: { en: "Overcast", vi: "Nhiều mây" },
  45: { en: "Fog", vi: "Sương mù" },
  48: { en: "Rime fog", vi: "Sương mù đóng băng" },
  51: { en: "Light drizzle", vi: "Mưa phùn nhẹ" },
  53: { en: "Drizzle", vi: "Mưa phùn" },
  55: { en: "Dense drizzle", vi: "Mưa phùn dày" },
  56: { en: "Freezing drizzle", vi: "Mưa phùn băng giá" },
  57: { en: "Freezing drizzle", vi: "Mưa phùn băng giá" },
  61: { en: "Light rain", vi: "Mưa nhỏ" },
  63: { en: "Rain", vi: "Mưa" },
  65: { en: "Heavy rain", vi: "Mưa to" },
  66: { en: "Freezing rain", vi: "Mưa băng giá" },
  67: { en: "Freezing rain", vi: "Mưa băng giá" },
  71: { en: "Light snow", vi: "Tuyết nhẹ" },
  73: { en: "Snow", vi: "Tuyết" },
  75: { en: "Heavy snow", vi: "Tuyết dày" },
  77: { en: "Snow grains", vi: "Hạt tuyết" },
  80: { en: "Rain showers", vi: "Mưa rào" },
  81: { en: "Rain showers", vi: "Mưa rào" },
  82: { en: "Violent showers", vi: "Mưa rào rất to" },
  85: { en: "Snow showers", vi: "Mưa tuyết" },
  86: { en: "Snow showers", vi: "Mưa tuyết" },
  95: { en: "Thunderstorm", vi: "Dông" },
  96: { en: "Thunderstorm, hail", vi: "Dông, mưa đá" },
  99: { en: "Thunderstorm, hail", vi: "Dông, mưa đá" },
};
const condition = (code) => (WMO[code] ? host.t(WMO[code]) : "");

function weatherEmoji(code, day = true) {
  if (code === 0) return day ? "☀️" : "🌙";
  if (code === 1) return day ? "🌤️" : "🌙";
  if (code === 2) return day ? "⛅" : "☁️";
  if (code === 3) return "☁️";
  if (code < 50) return "🌫️";
  // Sun behind a rain cloud by day; at night the rain cloud alone.
  if (code < 60) return day ? "🌦️" : "🌧️";
  if (code < 70 || (code >= 80 && code < 83)) return "🌧️";
  if (code < 90) return "🌨️";
  return "⛈️";
}

/** The weather of WMO `code` as the skin shows it (host.ambient): its kind and how hard it falls. */
function ambientOf(code, day = true) {
  const kind = code <= 1 ? "clear" : code <= 3 ? "clouds" : code < 50 ? "fog" : code < 60 ? "drizzle"
    : code < 70 || (code >= 80 && code < 83) ? "rain" : code < 90 ? "snow" : "storm";
  const strong = [55, 57, 65, 67, 75, 82, 86, 95, 96, 99], light = [51, 56, 61, 66, 71, 80, 85];
  return { kind, intensity: strong.includes(code) ? 1 : light.includes(code) ? 0.35 : 0.65, day };
}

/** An Intl formatter in host.locale, made once for each kind and options. */
const formats = new Map();
function fmt(kind, opts) {
  const key = `${host.locale}|${kind}|${JSON.stringify(opts)}`;
  if (!formats.has(key)) formats.set(key, kind === "date" ? new Intl.DateTimeFormat(host.locale, opts) : new Intl.NumberFormat(host.locale, opts));
  return formats.get(key);
}
// `|| 0`: a temperature that rounds to -0 shows as 0.
const round = (t) => `${fmt("num", { maximumFractionDigits: 0 }).format(Math.round(t) || 0)}°`;
const pct = (n) => fmt("num", { style: "percent" }).format((n ?? 0) / 100);

// Open-Meteo returns the place's local times without an offset ("2026-10-28T06:01"). Read and
// formatted as UTC they keep the place's hours: a forecast for Tokyo is read in Tokyo's time,
// whatever the user's (host.timeZone).
const placeDate = (iso) => new Date(`${iso.length <= 10 ? `${iso}T12:00` : iso}Z`);
/** An hour of the strips: "20h" where the clock has 24 hours, as before; "8 PM" where it has 12. */
function hourText(iso) {
  const twelve = /^h1[12]$/.test(fmt("date", { hour: "numeric" }).resolvedOptions().hourCycle);
  return twelve ? fmt("date", { hour: "numeric", timeZone: "UTC" }).format(placeDate(iso)) : `${iso.slice(11, 13)}h`;
}
const hhmm = (iso) => fmt("date", { hour: "numeric", minute: "2-digit", timeZone: "UTC" }).format(placeDate(iso));

// `fetchJson` is the load's (it carries the refresh button's "fresh"), handed down.
async function geocode(name, fetchJson) {
  const q = new URLSearchParams({ name, count: "1", format: "json" });
  const geo = await fetchJson(`https://geocoding-api.open-meteo.com/v1/search?${q}`, { cacheTtl: "7d" });
  return geo.results && geo.results[0];
}

/** Kilometres between two points (haversine). */
function km(a, b) {
  const rad = Math.PI / 180;
  const h = Math.sin(((b.latitude - a.latitude) * rad) / 2) ** 2
    + Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin(((b.longitude - a.longitude) * rad) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

async function locate(cfg, fetchJson) {
  if (typeof cfg.latitude === "number" && typeof cfg.longitude === "number") {
    const at = { latitude: cfg.latitude, longitude: cfg.longitude };
    // The place name comes with its default ("Hanoi") even when only coordinates were set, so
    // it is shown only when that place is near them; otherwise the coordinates are (as written,
    // not in the locale's decimals, where "21,02, 105,84" would read as four numbers).
    const named = cfg.location ? await geocode(cfg.location, fetchJson).catch(() => null) : null;
    // A name the geocoder does not know as written (it finds "Hanoi", not the "Hà Nội" it gives
    // back, which the settings' place suggestions write with its coordinates) is the place's.
    const near = named ? km(at, named) <= 50 : true;
    return { ...at, name: near ? cfg.location : `${at.latitude.toFixed(2)}, ${at.longitude.toFixed(2)}` };
  }
  const hit = await geocode(cfg.location, fetchJson);
  if (!hit) throw new Error(T("notFound", { place: cfg.location }));
  return hit;
}

function uvLabel(uv) {
  if (uv == null) return "";
  const v = Math.round(uv);
  return `${fmt("num", {}).format(v)} ${T(v >= 8 ? "uvVeryHigh" : v >= 6 ? "uvHigh" : v >= 3 ? "uvModerate" : "uvLow")}`;
}
const uvTone = (uv) => (uv >= 8 ? "err" : uv >= 6 ? "warn" : "");

/**
 * Where now is in the forecast, by the place's clock (its offset comes with the forecast) and
 * never before the reading: `hour` in the hourly series (-1 once the forecast has run out),
 * `day` in the daily one, and whether the reading is still `fresh` (under an hour old), at
 * `now` (ms).
 */
function nowIn(w, now) {
  const off = w.utc_offset_seconds;
  const clock = typeof off === "number" ? new Date(now + off * 1000).toISOString().slice(0, 16) : w.current.time;
  const at = clock > w.current.time ? clock : w.current.time;
  const hour = w.hourly.time.findIndex((t) => t.slice(0, 13) >= at.slice(0, 13));
  const day = Math.max(0, w.daily.time.indexOf(at.slice(0, 10)));
  const fresh = Date.parse(`${at}Z`) - Date.parse(`${w.current.time}Z`) < 3600e3;
  return { hour, day, fresh, key: `${at.slice(0, 13)}/${fresh}` };
}

/**
 * The conditions now: the reading while it is fresh; after that the forecast for this hour,
 * so a forecast drawn from the cache or kept between refreshes does not pass off an old
 * reading as now. (A forecast cached before the hourly feels-like, humidity and wind were
 * asked for keeps the reading's.)
 */
function conditions(w, now) {
  const c = w.current;
  if (now.fresh) return c;
  const h = w.hourly;
  const i = now.hour;
  return {
    temperature_2m: h.temperature_2m[i],
    weather_code: h.weather_code[i],
    is_day: h.is_day[i],
    apparent_temperature: h.apparent_temperature?.[i] ?? c.apparent_temperature,
    relative_humidity_2m: h.relative_humidity_2m?.[i] ?? c.relative_humidity_2m,
    wind_speed_10m: h.wind_speed_10m?.[i] ?? c.wind_speed_10m,
  };
}

function stat(name, value, title, tone) {
  const node = el("div", "stat", el("span", "", name), el("b", tone || "", value));
  if (title) node.title = title;
  return node;
}

/** The next 12 hours from `start`, every 2 hours: icon, temperature and chance of rain. */
function hourly(w, start) {
  const slots = [0, 2, 4, 6, 8, 10, 12].map((o) => start + o).filter((i) => i < w.hourly.time.length);
  const temps = slots.map((i) => w.hourly.temperature_2m[i]);
  const lo = Math.min(...temps);
  const span = Math.max(1, Math.max(...temps) - lo);
  return slots.map((i, k) => {
    const rain = w.hourly.precipitation_probability?.[i];
    const col = el("div", "h",
      k === 0 ? alt("small", "", T("now"), hourText(w.hourly.time[i])) : el("small", "", hourText(w.hourly.time[i])),
      el("span", "ic", weatherEmoji(w.hourly.weather_code[i], w.hourly.is_day[i] === 1)),
      el("b", "", round(temps[k])),
      // A chance under 10% is left blank: a row of "0%" is noise, not news.
      el("small", rain >= 20 ? "rain" : "rain none", rain >= 10 ? pct(rain) : ""));
    // Temperature as the height of the column's tint, so the strip reads as a curve.
    col.style.setProperty("--t", ((temps[k] - lo) / span).toFixed(2));
    return col;
  });
}

/**
 * The next 24 hours for the one-line glance, every 2 hours: hour, icon, temperature and a chance
 * of rain from 20%. The line shows as many as fit, so a wider card reaches further ahead.
 */
function lineHours(w, start) {
  return Array.from({ length: 13 }, (_, k) => start + k * 2).filter((i) => i < w.hourly.time.length).map((i, k) => {
    const rain = w.hourly.precipitation_probability?.[i] ?? 0;
    return el("span", "lh",
      el("small", "", k === 0 ? T("now") : hourText(w.hourly.time[i])),
      el("span", "ic", weatherEmoji(w.hourly.weather_code[i], w.hourly.is_day[i] === 1)),
      el("b", "", round(w.hourly.temperature_2m[i])),
      el("small", "rain", rain >= 20 ? pct(rain) : ""));
  });
}

function svg(tag, attrs) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
}

/**
 * The next 24 hours from `start` as a chart stretched to its box: x is the hour (0 to 24), y 0
 * to 100 from the top. The temperature curve takes 16 to 48, the chance of rain is bars in a band
 * of its own, 70 up from the bottom, drawn over the curve's fill. The high, the low and now are
 * HTML on top, placed in %, so they keep their shape as it stretches.
 */
function chart(w, start) {
  const idx = Array.from({ length: 25 }, (_, k) => start + k).filter((i) => i < w.hourly.time.length);
  const temps = idx.map((i) => w.hourly.temperature_2m[i]);
  const rains = idx.map((i) => w.hourly.precipitation_probability?.[i] ?? 0);
  const lo = Math.min(...temps);
  const hi = Math.max(...temps);
  const span = Math.max(1, hi - lo);
  const pts = temps.map((t, k) => [k, 48 - ((t - lo) / span) * 32]);
  const n = pts.length - 1;
  // A smooth curve: quadratic segments through the midpoints between the hours.
  let d = `M0 ${pts[0][1].toFixed(2)}`;
  for (let k = 1; k <= n; k++) {
    const [x0, y0] = pts[k - 1];
    const [x1, y1] = pts[k];
    d += ` Q${x0} ${y0.toFixed(2)} ${(x0 + x1) / 2} ${((y0 + y1) / 2).toFixed(2)}`;
  }
  d += ` L${n} ${pts[n][1].toFixed(2)}`;
  const plot = svg("svg", { viewBox: `0 0 ${n} 100`, preserveAspectRatio: "none", "aria-hidden": "true" });
  const defs = svg("defs", {});
  defs.innerHTML = '<linearGradient id="wx-line" gradientUnits="userSpaceOnUse" x1="0" y1="16" x2="0" y2="48"><stop offset="0" class="warm"/><stop offset=".5" class="mid"/><stop offset="1" class="cool"/></linearGradient>'
    + '<linearGradient id="wx-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="fill-top"/><stop offset="1" class="fill-end"/></linearGradient>';
  plot.append(defs,
    svg("path", { d: `${d} L${n} 64 L0 64 Z`, fill: "url(#wx-fill)" }),
    svg("line", { class: "base", x1: 0, x2: n, y1: 100, y2: 100, "vector-effect": "non-scaling-stroke" }));
  // A likelier hour is a taller and a stronger bar.
  rains.forEach((rain, k) => {
    if (rain > 0 && k < n) plot.append(svg("rect", { class: "rb", x: k + 0.12, width: 0.76, y: 100 - rain * 0.3, height: rain * 0.3, "fill-opacity": (0.3 + rain / 200).toFixed(2) }));
  });
  plot.append(svg("path", { d, fill: "none", stroke: "url(#wx-line)", "stroke-width": 2.25, "stroke-linecap": "round", "vector-effect": "non-scaling-stroke" }));
  const at = (k, cls, text) => {
    const node = el("span", cls, text);
    node.style.left = `${Math.min(95, Math.max(5, (k / n) * 100))}%`;
    node.style.top = `${pts[k][1]}%`;
    return node;
  };
  const dot = el("span", "c-dot");
  dot.style.left = "0%";
  dot.style.top = `${pts[0][1]}%`;
  document.getElementById("plot").replaceChildren(plot, dot, at(temps.indexOf(hi), "c-pt", round(hi)), at(temps.indexOf(lo), "c-pt lo", round(lo)));
  document.getElementById("axis").replaceChildren(...[0, 6, 12, 18, 24].filter((k) => k <= n).map((k) =>
    el("span", "", k === 0 ? T("now") : hourText(w.hourly.time[idx[k]]))));
  // The key says how likely the rainiest hour is; with no rain to speak of, there is no key.
  const most = Math.max(...rains.slice(0, n));
  const key = document.getElementById("c-rk");
  key.hidden = most < 10;
  key.replaceChildren(el("i", "kr"), `${T("rainUpTo")} `, el("b", "", pct(most)));
}

/** Seven days from `from` (today): weekday, icon, chance of rain, and the day's range on the week's scale. */
function daily(w, from) {
  const mins = w.daily.temperature_2m_min.slice(from);
  const maxes = w.daily.temperature_2m_max.slice(from);
  const lo = Math.min(...mins);
  const span = Math.max(1, Math.max(...maxes) - lo);
  return w.daily.time.slice(from).map((day, k) => {
    const i = from + k;
    const weekday = fmt("date", { weekday: "short", timeZone: "UTC" }).format(placeDate(day));
    const min = w.daily.temperature_2m_min[i];
    const max = w.daily.temperature_2m_max[i];
    const range = el("i");
    range.style.setProperty("--a", `${((min - lo) / span) * 100}%`);
    range.style.setProperty("--b", `${((max - lo) / span) * 100}%`);
    const rain = w.daily.precipitation_probability_max?.[i];
    const li = el("li", "",
      k === 0 ? alt("span", "dn", T("today"), weekday) : el("span", "dn", weekday),
      el("span", "ic", weatherEmoji(w.daily.weather_code[i])),
      el("small", rain >= 20 ? "rain" : "rain none", rain >= 20 ? pct(rain) : ""),
      el("span", "lo", round(min)),
      el("div", "range", range),
      el("b", "", round(max)),
      el("span", "cw", condition(w.daily.weather_code[i])));
    // Which day a click opens the details at.
    li.dataset.date = day;
    // The high as the height of the tint when the days are columns, like the hours.
    li.style.setProperty("--t", ((max - lo) / span).toFixed(2));
    return li;
  });
}

/** The page's own fixed texts (index.html, data-t) in the user's language. */
function texts() {
  for (const node of document.querySelectorAll("[data-t]")) node.textContent = T(node.dataset.t);
}

/**
 * Now and today by name, and where the column is too narrow for the name ("Bây giờ" in the
 * hours at large text, "Hôm nay" in a short card's week) by the hour and the weekday.
 */
const alt = (tag, className, name, short) => el(tag, `${className} alt`.trim(), el("span", "alt-l", name), el("span", "alt-s", short));
function fitNames() {
  for (const node of document.querySelectorAll(".alt")) {
    node.classList.remove("short");
    node.classList.toggle("short", node.offsetWidth > node.parentElement.clientWidth);
  }
}
const sized = new ResizeObserver(fitNames);
for (const id of ["hours", "days"]) sized.observe(document.getElementById(id));

// The hour of the place drawn last (nowIn().key): the minute tick draws again only when it moved.
let drawnKey = "";

// What the details ask for besides the card's (detail.js), and for how many days.
const MORE = {
  hourly: "precipitation,wind_gusts_10m,wind_direction_10m,uv_index,visibility,dew_point_2m,pressure_msl",
  daily: "precipitation_sum,wind_speed_10m_max,wind_gusts_10m_max,wind_direction_10m_dominant,daylight_duration",
  days: "10",
};

/** Where the forecast is from and in which units, then the forecast itself; with `more` (MORE), the details'. */
async function forecast({ config: cfg, fetchJson }, more = null) {
  const place = await locate(cfg, fetchJson);
  const imperial = cfg.units === "fahrenheit";
  const q = new URLSearchParams({
    latitude: place.latitude,
    longitude: place.longitude,
    current: "temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,is_day",
    // Feels-like, humidity and wind by the hour too: once the reading is an hour old, now is
    // this hour's forecast (conditions()).
    hourly: ["temperature_2m,weather_code,precipitation_probability,is_day,apparent_temperature,relative_humidity_2m,wind_speed_10m", more?.hourly].filter(Boolean).join(),
    daily: ["weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset,uv_index_max", more?.daily].filter(Boolean).join(),
    timezone: "auto",
    forecast_days: more?.days ?? "7",
    temperature_unit: imperial ? "fahrenheit" : "celsius",
    wind_speed_unit: imperial ? "mph" : "kmh",
    // Rain in inches, and visibility in feet with it.
    ...(more && imperial ? { precipitation_unit: "inch" } : {}),
  });
  const w = await fetchJson(`https://api.open-meteo.com/v1/forecast?${q}`, { cacheTtl: "15m" });
  return { place, imperial, w };
}

/**
 * Whether a forecast still says something of `now` (ms): the hour is inside it, before its last
 * (at its last hour the chart would have no width). One that ran out (kept a week) is not drawn.
 */
function covers(w, now) {
  const n = nowIn(w, now);
  return n.hour >= 0 && n.hour < w.hourly.time.length - 1;
}

const placeKey = (c) => [c.location || null, c.latitude ?? null, c.longitude ?? null, c.units || "celsius"];
const valid = ({ w }, { now }) => covers(w, now.getTime());

host.widget({
  // Every 30 minutes (manifest refresh). A forecast is kept a week for when loads fail, and
  // drawn as long as it reaches the hour.
  sources: {
    // "main", as a widget's one source is called: the forecasts kept before there were details
    // are still found. The panel has it too, to draw at once (and offline) what the card shows.
    main: { key: placeKey, load: (ctx) => forecast(ctx), keep: "7d", valid },
    // The details' (the panel): more days and figures, asked for only once it is open.
    detail: { key: (c, { route }) => (route ? placeKey(c) : null), load: (ctx) => forecast(ctx, MORE), keep: "1d", valid },
  },
  // The hours move on with the clock between refreshes (and the day at midnight); at an hour old
  // the reading gives way to the forecast for now.
  tick: "minute",
  render({ data: card, sources, mode, route, changed, now, first }) {
    if (first) texts();
    const data = mode === "panel" ? [sources.detail.data, card].find((d) => d && covers(d.w, now.getTime())) : card;
    if (!data || !covers(data.w, now.getTime())) return;
    // The minute tick draws again only when the place's hour moved; a load starting or ending
    // changes nothing drawn.
    const { key } = nowIn(data.w, now.getTime());
    if (changed.every((c) => c === "now" || c === "status" || (mode === "panel" && c === "size")) && key === drawnKey) return;
    drawnKey = key;
    if (mode === "panel") WeatherDetail.draw(data, now.getTime(), route);
    else draw(data, now.getTime());
  },
  glance: ({ data, now }) => {
    const shown = data && covers(data.w, now.getTime());
    // The weather now, for skins that show it behind the dashboard; sent only when it changes.
    const c = shown ? today(data, now.getTime()).c : null;
    host.ambient?.({ weather: c ? ambientOf(c.weather_code, c.is_day === 1) : null });
    return shown ? glanceOf(data, now.getTime()) : null;
  },
});

/** What both the card and the glance say of forecast `data` at `ms`: now, and today's figures. */
function today(data, ms) {
  const { place, w } = data;
  const now = nowIn(w, ms);
  const c = conditions(w, now);
  const d0 = now.day;
  const cond = condition(c.weather_code);
  return {
    now, c, d0, cond,
    desc: [place.name, cond].filter(Boolean).join(" · "),
    hi: round(w.daily.temperature_2m_max[d0]),
    lo: round(w.daily.temperature_2m_min[d0]),
    rainToday: w.daily.precipitation_probability_max?.[d0],
  };
}

/**
 * The glance: in the tray and pills when glyx.yml names this widget there; it also names the
 * card for screen readers.
 */
function glanceOf(data, ms) {
  const { c, desc, hi, lo, rainToday } = today(data, ms);
  const range = T("range", { hi, lo, rain: pct(rainToday) });
  return {
    emoji: weatherEmoji(c.weather_code, c.is_day === 1),
    text: round(c.temperature_2m),
    sub: `${desc}\n${range}`,
    tooltip: `${round(c.temperature_2m)} ${desc}\n${range}`,
  };
}

function draw(data, ms) {
  const { place, imperial, w } = data;
  const { now, c, d0, cond, desc, hi, lo, rainToday } = today(data, ms);
  const wind = fmt("num", { style: "unit", unit: imperial ? "mile-per-hour" : "kilometer-per-hour", maximumFractionDigits: 0 }).format(c.wind_speed_10m);
  const credit = T("credit");

  document.getElementById("icon").textContent = weatherEmoji(c.weather_code, c.is_day === 1);
  // Where the credit line has no room, the conditions carry it.
  document.getElementById("now").title = credit;
  document.getElementById("temp").textContent = round(c.temperature_2m);
  document.getElementById("place").textContent = place.name || "";
  document.getElementById("cond").textContent = cond;
  const val = (name, v) => [`${name} `, el("b", "", v)];
  // The day's high and low, warm and cool arrows.
  const up = () => [el("i", "up", "↑"), hi];
  const dn = () => [el("i", "dn", "↓"), lo];
  document.getElementById("hl").replaceChildren("· ", el("b", "", ...up()), " ", el("b", "", ...dn()));
  document.getElementById("range").replaceChildren(el("b", "", ...up()), " ", el("b", "", ...dn()), " · ", ...val(T("feels"), round(c.apparent_temperature)));
  const uv = w.daily.uv_index_max?.[d0];
  document.getElementById("stats").replaceChildren(
    // The day's highest chance, said so: the hours below show each hour's own.
    stat(T("rainToday"), pct(rainToday), T("rainTodayTip"), rainToday >= 20 ? "wet" : ""),
    stat(T("humidity"), pct(c.relative_humidity_2m)),
    stat(T("wind"), wind),
    stat(T("uv"), uvLabel(uv), T("uvTip"), uvTone(uv)),
    stat(T("sunrise"), hhmm(w.daily.sunrise[d0])),
    stat(T("sunset"), hhmm(w.daily.sunset[d0])),
  );
  document.getElementById("hours").replaceChildren(...hourly(w, now.hour));
  document.getElementById("days").replaceChildren(...daily(w, d0));
  chart(w, now.hour);

  // The glance (one line tall or mini wide): the same, shorter.
  const line = document.getElementById("line");
  line.title = `${desc}\n${credit}`;
  // A three-digit temperature leaves no room for the high and low beside it in a mini line.
  line.toggleAttribute("data-long", round(c.temperature_2m).length > 3);
  document.getElementById("l-icon").textContent = weatherEmoji(c.weather_code, c.is_day === 1);
  document.getElementById("l-temp").textContent = round(c.temperature_2m);
  document.getElementById("l-hi").replaceChildren(...up());
  document.getElementById("l-lo").replaceChildren(...dn());
  document.getElementById("l-place").textContent = place.name || "";
  document.getElementById("l-cond").textContent = cond;
  document.getElementById("l-meta").replaceChildren(el("b", "", ...up()), " ", el("b", "", ...dn()), " · ",
    el("span", rainToday >= 20 ? "rain" : "", T("rainLine", { rain: pct(rainToday) })));
  const hours = lineHours(w, now.hour);
  document.getElementById("l-hours").replaceChildren(...hours);
  // A row for the chance of rain only when an hour has one.
  document.getElementById("l-hours").toggleAttribute("data-rain", hours.some((h) => h.lastChild.textContent));
  host.fit();
  fitNames();
}

// A click on the card opens its details, on a day at that day. The title bar's Details button
// does the same for the keyboard.
document.addEventListener("click", (e) => {
  if (host.mode !== "card" || e.defaultPrevented || !(e.target instanceof Element) || e.target.closest("a,button")) return;
  // Text just selected is a drag that ended, not a click.
  if (String(getSelection() ?? "")) return;
  const date = e.target.closest("#days li")?.dataset.date;
  host.openPanel?.("detail", date ? { date } : null);
});
