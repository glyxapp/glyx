// The weather as a painted view (scene.js): a cabin by a lake under the sky of the place, with
// the temperature over it and, in a tall card, the hours ahead. The forecast comes from
// Open-Meteo (no API key), as Weather's does; it is the widget's source ({ place, imperial, w }),
// kept by the host and drawn at once on the next start. The picture follows the place's clock
// every minute between refreshes.

const STR = {
  now: { en: "Now", vi: "Bây giờ" },
  feels: { en: "Feels", vi: "Cảm giác" },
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
  if (code < 60) return day ? "🌦️" : "🌧️";
  if (code < 70 || (code >= 80 && code < 83)) return "🌧️";
  if (code < 90) return "🌨️";
  return "⛈️";
}

/** The weather of WMO `code` as the picture shows it: its kind and how hard it falls. */
function kindOf(code) {
  const kind = code <= 1 ? "clear" : code <= 3 ? "clouds" : code < 50 ? "fog" : code < 60 ? "drizzle"
    : code < 70 || (code >= 80 && code < 83) ? "rain" : code < 90 ? "snow" : "storm";
  const strong = [55, 57, 65, 67, 75, 82, 86, 95, 96, 99], light = [51, 56, 61, 66, 71, 80, 85];
  return { kind, intensity: strong.includes(code) ? 1 : light.includes(code) ? 0.35 : 0.65 };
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

// Open-Meteo returns the place's local times without an offset ("2026-10-28T06:01"): read and
// formatted as UTC they keep the place's hours, whatever the user's time zone.
const placeDate = (iso) => new Date(`${iso.length <= 10 ? `${iso}T12:00` : iso}Z`);
/** An hour of the strip: "20h" where the clock has 24 hours; "8 PM" where it has 12. */
function hourText(iso) {
  const twelve = /^h1[12]$/.test(fmt("date", { hour: "numeric" }).resolvedOptions().hourCycle);
  return twelve ? fmt("date", { hour: "numeric", timeZone: "UTC" }).format(placeDate(iso)) : `${iso.slice(11, 13)}h`;
}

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
    // The place name comes with its default ("Hanoi") even when only coordinates were set, so it
    // is shown only when that place is near them; otherwise the coordinates are, as written.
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

/**
 * Where now is in the forecast, by the place's clock (its offset comes with the forecast) and
 * never before the reading: `hour` in the hourly series (-1 once the forecast has run out),
 * `day` in the daily one, `clock` the place's time (ms, read as UTC), and whether the reading is
 * still `fresh` (under an hour old), at `now` (ms).
 */
function nowIn(w, now) {
  const off = w.utc_offset_seconds;
  const clock = typeof off === "number" ? new Date(now + off * 1000).toISOString().slice(0, 16) : w.current.time;
  const at = clock > w.current.time ? clock : w.current.time;
  const hour = w.hourly.time.findIndex((t) => t.slice(0, 13) >= at.slice(0, 13));
  const day = Math.max(0, w.daily.time.indexOf(at.slice(0, 10)));
  const fresh = Date.parse(`${at}Z`) - Date.parse(`${w.current.time}Z`) < 3600e3;
  return { hour, day, fresh, clock: typeof off === "number" ? Math.max(now + off * 1000, Date.parse(`${w.current.time}Z`)) : Date.parse(`${w.current.time}Z`) };
}

/**
 * The conditions now: the reading while it is fresh; after that the forecast for this hour, so a
 * forecast drawn from the cache does not pass off an old reading as now.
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

/** Whether a forecast still says something of `now` (ms): the hour is inside it, before its last. */
function covers(w, now) {
  const n = nowIn(w, now);
  return n.hour >= 0 && n.hour < w.hourly.time.length - 1;
}

/** Where the forecast is from and in which units, then the forecast itself. */
async function forecast({ config: cfg, fetchJson }) {
  const place = await locate(cfg, fetchJson);
  const imperial = cfg.units === "fahrenheit";
  const q = new URLSearchParams({
    latitude: place.latitude,
    longitude: place.longitude,
    current: "temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,is_day",
    // By the hour too: once the reading is an hour old, now is this hour's forecast.
    hourly: "temperature_2m,weather_code,precipitation_probability,is_day,apparent_temperature,relative_humidity_2m,wind_speed_10m",
    // Yesterday's sunset and tomorrow's sunrise bound tonight, for the moon's way across.
    daily: "temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset",
    timezone: "auto",
    past_days: "1",
    forecast_days: "3",
    temperature_unit: imperial ? "fahrenheit" : "celsius",
    wind_speed_unit: imperial ? "mph" : "kmh",
  });
  const w = await fetchJson(`https://api.open-meteo.com/v1/forecast?${q}`, { cacheTtl: "15m" });
  return { place, imperial, w };
}

/** What the card and the glance say of forecast `data` at `ms`: now, and today's figures. */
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

// The picture, still while the card is not seen.
const scene = WeatherScene.create(document.getElementById("scene"));
host.onVisibility?.((seen) => scene.paused(!seen));

/**
 * The picture of forecast `data` at `ms`: the sky by the place's clock between its sunrise and
 * sunset, the weather now, the wind in km/h and the temperature in °C whatever the units shown.
 */
function drawScene(data, ms) {
  const { imperial, w } = data;
  const { now, c, d0 } = today(data, ms);
  const at = (iso) => (iso ? Date.parse(`${iso}Z`) : NaN);
  scene.update({
    ...kindOf(c.weather_code),
    clock: now.clock,
    sunrise: at(w.daily.sunrise?.[d0]),
    sunset: at(w.daily.sunset?.[d0]),
    prevSunset: at(w.daily.sunset?.[d0 - 1]),
    nextSunrise: at(w.daily.sunrise?.[d0 + 1]),
    isDay: c.is_day === 1,
    code: c.weather_code,
    wind: imperial ? c.wind_speed_10m * 1.609 : c.wind_speed_10m,
    temp: imperial ? (c.temperature_2m - 32) / 1.8 : c.temperature_2m,
    humidity: c.relative_humidity_2m,
  });
}

/** Now and today by name, or by the hour where the column is too narrow for the name. */
const alt = (tag, className, name, short) => el(tag, `${className} alt`.trim(), el("span", "alt-l", name), el("span", "alt-s", short));
function fitNames() {
  for (const node of document.querySelectorAll(".alt")) {
    node.classList.remove("short");
    node.classList.toggle("short", node.offsetWidth > node.parentElement.clientWidth);
  }
}
new ResizeObserver(fitNames).observe(document.getElementById("hours"));

/** The next 12 hours from `start`, every 2 hours: icon, temperature and chance of rain. */
function hourly(w, start) {
  return [0, 2, 4, 6, 8, 10, 12].map((o) => start + o).filter((i) => i < w.hourly.time.length).map((i, k) => {
    const rain = w.hourly.precipitation_probability?.[i];
    return el("div", "h",
      k === 0 ? alt("small", "", T("now"), hourText(w.hourly.time[i])) : el("small", "", hourText(w.hourly.time[i])),
      el("span", "ic", weatherEmoji(w.hourly.weather_code[i], w.hourly.is_day[i] === 1)),
      el("b", "", round(w.hourly.temperature_2m[i])),
      // A chance under 10% is left blank: a row of "0%" is noise, not news.
      el("small", rain >= 20 ? "rain" : "rain none", rain >= 10 ? pct(rain) : ""));
  });
}

// The place's hour drawn last: the page's text draws again only when it moved.
let drawnHour = "";

function draw(data, ms) {
  const { place, w } = data;
  const { now, c, cond, desc, hi, lo, rainToday } = today(data, ms);
  drawnHour = `${now.hour}/${now.fresh}`;
  const credit = T("credit");
  const up = () => [el("i", "up", "↑"), hi];
  const dn = () => [el("i", "dn", "↓"), lo];

  document.getElementById("now").title = `${desc}\n${credit}`;
  document.getElementById("temp").textContent = round(c.temperature_2m);
  document.getElementById("place").textContent = place.name || "";
  document.getElementById("cond").textContent = cond;
  document.getElementById("range").replaceChildren(el("b", "", ...up()), " ", el("b", "", ...dn()), ` · ${T("feels")} `, el("b", "", round(c.apparent_temperature)));
  document.getElementById("hours").replaceChildren(...hourly(w, now.hour));

  // The glance (one line tall or mini wide): the same, shorter.
  document.getElementById("line").title = `${desc}\n${credit}`;
  document.getElementById("l-icon").textContent = weatherEmoji(c.weather_code, c.is_day === 1);
  document.getElementById("l-temp").textContent = round(c.temperature_2m);
  document.getElementById("l-hi").replaceChildren(...up());
  document.getElementById("l-lo").replaceChildren(...dn());
  document.getElementById("l-place").textContent = [place.name, cond].filter(Boolean).join(" · ");
  document.getElementById("l-meta").replaceChildren(el("b", "", ...up()), " ", el("b", "", ...dn()), " · ",
    el("span", rainToday >= 20 ? "rain" : "", T("rainLine", { rain: pct(rainToday) })));
  host.fit();
  fitNames();
}

host.widget({
  // Every 30 minutes (manifest refresh). A forecast is kept two days for when loads fail, and
  // drawn as long as it reaches the hour.
  source: {
    key: (c) => [c.location || null, c.latitude ?? null, c.longitude ?? null, c.units || "celsius"],
    load: forecast,
    keep: "2d",
    valid: ({ w }, { now }) => covers(w, now.getTime()),
  },
  // The sun moves on and the sky turns with the minute; at an hour old the reading gives way to
  // the forecast for now.
  tick: "minute",
  render({ data, changed, now, config }) {
    // The picture alone (scene.css): the credit that is now's tooltip is then the picture's.
    const bare = config.weather === false;
    document.documentElement.toggleAttribute("data-bare", bare);
    document.body.title = bare ? T("credit") : "";
    if (!data || !covers(data.w, now.getTime())) return;
    const ms = now.getTime();
    drawScene(data, ms);
    const n = nowIn(data.w, ms);
    if (changed.every((c) => c === "now" || c === "status") && `${n.hour}/${n.fresh}` === drawnHour) return;
    draw(data, ms);
  },
  glance: ({ data, now }) => {
    if (!data || !covers(data.w, now.getTime())) return null;
    const { c, desc, hi, lo, rainToday } = today(data, now.getTime());
    const range = T("range", { hi, lo, rain: pct(rainToday) });
    return {
      emoji: weatherEmoji(c.weather_code, c.is_day === 1),
      text: round(c.temperature_2m),
      sub: `${desc}\n${range}`,
      tooltip: `${round(c.temperature_2m)} ${desc}\n${range}`,
    };
  },
});
