// Air quality from Open-Meteo's air quality API (CAMS forecasts, https://open-meteo.com/en/docs/
// air-quality-api): the index now, its pollutants, and the next hours. The place is found as
// Weather finds it: a city by name, or a latitude and longitude.
const STR = {
  notFound: { en: "Can't find \"{place}\"", vi: "Không tìm thấy \"{place}\"" },
  noData: { en: "No air quality data for this place", vi: "Không có dữ liệu không khí cho nơi này" },
  next: { en: "Next {n} hours", vi: "{n} giờ tới" },
  peak: { en: "Peak {v} at {h}", vi: "Cao nhất {v} lúc {h}" },
  who: { en: "{x}× the WHO guideline", vi: "gấp {x} lần mức WHO" },
  whoTitle: { en: "WHO guideline: {v} µg/m³", vi: "Mức khuyến nghị của WHO: {v} µg/m³" },
  credit: { en: "Open-Meteo · CAMS · {when}", vi: "Open-Meteo · CAMS · {when}" },
};
const T = host.strings(STR);
const el = host.el;

// The two indexes: where each level starts, and its name. Both have six levels, drawn in the
// same six colours (index.html --l0..--l5).
const SCALES = {
  us: {
    name: "US AQI",
    field: "us_aqi",
    tops: [50, 100, 150, 200, 300, Infinity],
    names: [
      { en: "Good", vi: "Tốt" },
      { en: "Moderate", vi: "Trung bình" },
      { en: "Unhealthy for sensitive groups", vi: "Kém" },
      { en: "Unhealthy", vi: "Xấu" },
      { en: "Very unhealthy", vi: "Rất xấu" },
      { en: "Hazardous", vi: "Nguy hại" },
    ],
  },
  eu: {
    name: "EAQI",
    field: "european_aqi",
    tops: [20, 40, 60, 80, 100, Infinity],
    names: [
      { en: "Good", vi: "Tốt" },
      { en: "Fair", vi: "Khá" },
      { en: "Moderate", vi: "Trung bình" },
      { en: "Poor", vi: "Kém" },
      { en: "Very poor", vi: "Rất kém" },
      { en: "Extremely poor", vi: "Cực kém" },
    ],
  },
};
const ADVICE = [
  { en: "Good air: a fine day to be outside", vi: "Không khí tốt, thoải mái ra ngoài" },
  { en: "Very sensitive people should take it easy outdoors", vi: "Người rất nhạy cảm nên giảm vận động mạnh ngoài trời" },
  { en: "Children, older people and those with lung or heart disease: wear a mask, cut long outdoor exercise", vi: "Trẻ em, người già, người có bệnh hô hấp, tim mạch nên đeo khẩu trang, hạn chế ở ngoài lâu" },
  { en: "Everyone: limit time outdoors and wear a mask", vi: "Mọi người nên hạn chế ra ngoài và đeo khẩu trang" },
  { en: "Avoid going out; close the windows and run an air purifier", vi: "Tránh ra ngoài; đóng cửa sổ, bật máy lọc không khí" },
  { en: "Stay indoors with the windows closed", vi: "Ở trong nhà, đóng kín cửa" },
];
const EMOJI = ["🍃", "🙂", "😐", "😷", "😷", "☣️"];

// Pollutants shown, in µg/m³, with the WHO 2021 guideline (24-hour; ozone 8-hour peak).
const POLLUTANTS = [
  { field: "pm2_5", name: "PM2.5", who: 15 },
  { field: "pm10", name: "PM10", who: 45 },
  { field: "nitrogen_dioxide", name: "NO₂", who: 25 },
  { field: "ozone", name: "O₃", who: 100 },
  { field: "sulphur_dioxide", name: "SO₂", who: 40 },
  { field: "carbon_monoxide", name: "CO", who: 4000 },
];

const fmt = (v, digits = 0) => new Intl.NumberFormat(host.locale, { maximumFractionDigits: digits }).format(v);
const scaleOf = (cfg) => SCALES[cfg.scale] || SCALES.us;
/** The level (0–5) of an index value on a scale. */
const levelOf = (scale, v) => scale.tops.findIndex((top) => v <= top);

// The place, as Weather finds it (plugins/glyx.weather/main.js locate).
async function geocode(name, fetchJson) {
  const q = new URLSearchParams({ name, count: "1", format: "json" });
  const geo = await fetchJson(`https://geocoding-api.open-meteo.com/v1/search?${q}`, { cacheTtl: "7d" });
  return geo.results && geo.results[0];
}
async function locate(cfg, fetchJson) {
  if (typeof cfg.latitude === "number" && typeof cfg.longitude === "number") {
    // The name comes with its default ("Hanoi") even when only coordinates were set: it is the
    // place's unless it is that default far from Hanoi.
    const atHanoi = Math.abs(cfg.latitude - 21.03) < 0.5 && Math.abs(cfg.longitude - 105.85) < 0.5;
    const named = cfg.location && (cfg.location !== "Hanoi" || atHanoi);
    return { latitude: cfg.latitude, longitude: cfg.longitude, name: named ? cfg.location : `${cfg.latitude.toFixed(2)}, ${cfg.longitude.toFixed(2)}` };
  }
  const hit = await geocode(cfg.location || "Hanoi", fetchJson);
  if (!hit) throw new Error(T("notFound", { place: cfg.location }));
  return { latitude: hit.latitude, longitude: hit.longitude, name: hit.name };
}

/** The index and pollutants now, and both indexes hour by hour for two days, by the place's clock. */
async function load({ config, fetchJson }) {
  const place = await locate(config, fetchJson);
  const q = new URLSearchParams({
    latitude: place.latitude,
    longitude: place.longitude,
    current: ["us_aqi", "european_aqi", ...POLLUTANTS.map((p) => p.field)].join(","),
    hourly: "us_aqi,european_aqi,pm2_5",
    timezone: "auto",
    forecast_days: "2",
  });
  const a = await fetchJson(`https://air-quality-api.open-meteo.com/v1/air-quality?${q}`, { cacheTtl: "15m" });
  if (!a?.current || !a?.hourly?.time) throw new Error(T("noData"));
  return { place: { name: place.name }, off: a.utc_offset_seconds || 0, current: a.current, hourly: a.hourly };
}

/** The hour of the place now, as its hourly series writes it ("2026-11-05T10"). */
const placeHour = (data, now) => new Date(now + data.off * 1000).toISOString().slice(0, 13);
/** Index into the hourly series of the hour now; -1 once the series has run out. */
const hourIndex = (data, now) => data.hourly.time.findIndex((t) => t.slice(0, 13) >= placeHour(data, now));

/**
 * The index now: the reading, or the forecast for this hour once the reading is over two hours
 * old (a load that failed for a while).
 */
function nowOf(data, cfg, now) {
  const scale = scaleOf(cfg);
  const i = hourIndex(data, now);
  const read = data.current[scale.field];
  const age = Date.parse(`${placeHour(data, now)}:00Z`) - Date.parse(`${data.current.time.slice(0, 13)}:00Z`);
  const v = (age >= 2 * 3600e3 || read == null) && i >= 0 ? data.hourly[scale.field][i] : read;
  return v == null ? null : Math.round(v);
}

const hourText = (iso) => {
  const twelve = /^h1[12]$/.test(new Intl.DateTimeFormat(host.locale, { hour: "numeric" }).resolvedOptions().hourCycle);
  return twelve ? new Intl.DateTimeFormat(host.locale, { hour: "numeric", timeZone: "UTC" }).format(new Date(`${iso}:00Z`)) : `${iso.slice(11, 13)}h`;
};

function drawHours(data, cfg, now) {
  const scale = scaleOf(cfg);
  const start = Math.max(0, hourIndex(data, now));
  const times = data.hourly.time.slice(start, start + 24);
  const vals = data.hourly[scale.field].slice(start, start + 24);
  const box = document.getElementById("bars");
  const top = Math.max(scale.tops[2], ...vals.filter((v) => v != null));
  let peak = 0;
  box.replaceChildren(...times.map((t, i) => {
    const v = vals[i];
    if (v != null && v > (vals[peak] ?? -1)) peak = i;
    const bar = el("span", "bar-h", el("i", ""));
    const lvl = v == null ? -1 : levelOf(scale, v);
    bar.firstChild.style.height = `${v == null ? 0 : Math.max(4, (v / top) * 100)}%`;
    if (lvl >= 0) bar.style.setProperty("--c", `var(--l${lvl})`);
    bar.title = `${hourText(t)}: ${v == null ? "–" : `${fmt(v)} · ${host.t(scale.names[lvl])}`}`;
    if (i % 6 === 0) bar.dataset.h = hourText(t);
    return bar;
  }));
  document.getElementById("hoursTitle").textContent = T("next", { n: times.length });
  document.getElementById("peak").textContent = vals[peak] != null ? T("peak", { v: fmt(vals[peak]), h: hourText(times[peak]) }) : "";
}

function draw(data, cfg, now) {
  const scale = scaleOf(cfg);
  const v = nowOf(data, cfg, now);
  const lvl = v == null ? -1 : levelOf(scale, v);
  document.documentElement.style.setProperty("--lvl", lvl >= 0 ? `var(--l${lvl})` : "var(--faint)");
  document.getElementById("aqi").textContent = v == null ? "–" : fmt(v);
  document.getElementById("scale").textContent = scale.name;
  document.getElementById("lvl").textContent = lvl >= 0 ? host.t(scale.names[lvl]) : "";
  document.getElementById("place").textContent = data.place.name;
  document.getElementById("advice").textContent = lvl >= 0 ? host.t(ADVICE[lvl]) : "";
  const pm = data.current.pm2_5;
  const who = document.getElementById("who");
  who.hidden = !(pm > 15);
  if (pm > 15) who.textContent = `PM2.5 ${T("who", { x: fmt(pm / 15, 1) })}`;

  document.getElementById("pol").replaceChildren(...POLLUTANTS.map((p) => {
    const x = data.current[p.field];
    const li = el("li", x > p.who ? "over" : "", el("span", "", p.name), el("b", "", x == null ? "–" : fmt(x, x < 10 ? 1 : 0)));
    li.title = T("whoTitle", { v: fmt(p.who) });
    return li;
  }));
  drawHours(data, cfg, now);
  const when = new Intl.DateTimeFormat(host.locale, { hour: "2-digit", minute: "2-digit", timeZone: "UTC" }).format(new Date(`${data.current.time}Z`));
  document.getElementById("foot").textContent = `${T("credit", { when })} · µg/m³`;
}

function glanceOf(data, cfg, now) {
  if (!data) return null;
  const scale = scaleOf(cfg);
  const v = nowOf(data, cfg, now);
  if (v == null) return null;
  const lvl = levelOf(scale, v);
  const pm = data.current.pm2_5;
  return {
    emoji: EMOJI[lvl],
    text: fmt(v),
    sub: `${data.place.name} · ${host.t(scale.names[lvl])}${pm != null ? `\nPM2.5 ${fmt(pm, 1)} µg/m³` : ""}`,
    level: lvl >= 3 ? "error" : lvl === 2 ? "warn" : "ok",
    tooltip: `${scale.name} ${fmt(v)} · ${host.t(scale.names[lvl])} · ${data.place.name}`,
  };
}

let drawnHour = "";
host.widget({
  // The place is the key; the index shown is only drawn, so switching it loads nothing.
  source: {
    key: (c) => [c.location || null, c.latitude ?? null, c.longitude ?? null],
    load,
    keep: "2d",
    // Drawn as long as the forecast reaches the hour.
    valid: (data, { now }) => hourIndex(data, now.getTime()) >= 0,
  },
  tick: "minute",
  render({ data, config, now, changed }) {
    if (!data) return;
    const ms = now.getTime();
    // The minute tick draws again only when the place's hour moved.
    if (changed.every((c) => c === "now" || c === "status") && placeHour(data, ms) === drawnHour) return;
    drawnHour = placeHour(data, ms);
    draw(data, config, ms);
  },
  glance: ({ data, config, now }) => glanceOf(data, config, now.getTime()),
});
