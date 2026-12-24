// node --test test/sdk/glyx.weather.test.mjs
// Weather (plugins/glyx.weather): the details (its panel, detail.js) and what the card and the
// panel ask Open-Meteo for. The real SDK and page run in tools/plugin-dev/mock-host.mjs, against a
// made-up forecast that starts today in the place's time.
import test from "node:test";
// Loose asserts: values made inside the VM have its prototypes, which strict ones compare.
import assert from "node:assert";
import { mockHost } from "../../tools/plugin-dev/mock-host.mjs";

const HOUR = 3600e3;
const OFFSET = 7 * 3600;
const local = (ms) => new Date(ms + OFFSET * 1000).toISOString().slice(0, 16);
/** The place's date `n` days from today. */
const day = (n) => local(Date.now() + n * 24 * HOUR).slice(0, 10);

/** Open-Meteo's answer to `url`: only the fields and days it asks for. */
function answer(url) {
  const q = new URL(url).searchParams;
  const n = Number(q.get("forecast_days"));
  const list = (k) => q.get(k).split(",");
  const time = Array.from({ length: n * 24 }, (_, i) => `${day(Math.floor(i / 24))}T${String(i % 24).padStart(2, "0")}:00`);
  const dates = Array.from({ length: n }, (_, i) => day(i));
  const hourly = { temperature_2m: (i) => 20 + (i % 24) / 4, weather_code: () => 61, is_day: (i) => (i % 24 > 5 && i % 24 < 18 ? 1 : 0), precipitation_probability: () => 40, visibility: (i) => (i % 24 === 5 ? 2400 : 12000), uv_index: (i) => (i % 24 === 12 ? 7 : 0), pressure_msl: (i) => 1010 + (i % 24) / 4, wind_direction_10m: () => 45 };
  const daily = { weather_code: () => 61, sunrise: (i) => `${dates[i]}T06:01`, sunset: (i) => `${dates[i]}T18:02`, precipitation_sum: () => 3.4, wind_direction_10m_dominant: () => 225, uv_index_max: () => 7 };
  const current = { time: local(Date.now()).slice(0, 14) + "00", weather_code: 61, is_day: 1, temperature_2m: 24 };
  return {
    utc_offset_seconds: OFFSET,
    current: { ...Object.fromEntries(list("current").map((k) => [k, 10])), ...current },
    hourly: { time, ...Object.fromEntries(list("hourly").map((k) => [k, time.map((_, i) => (hourly[k] || (() => 10))(i))])) },
    daily: { time: dates, ...Object.fromEntries(list("daily").map((k) => [k, dates.map((_, i) => (daily[k] || (() => 10))(i))])) },
  };
}

/** The page as `mode`, with the requests it made to the forecast; `down(url)` fails one. */
async function weather({ down = () => false, ...o } = {}) {
  const asked = [];
  const p = await mockHost("plugins/glyx.weather", {
    ...o,
    fetch: async (url) => {
      if (url.includes("geocoding")) return { status: 200, text: JSON.stringify({ results: [{ name: "Hà Nội", latitude: 21, longitude: 105.8 }] }) };
      asked.push(new URL(url).searchParams);
      if (down(url)) throw Object.assign(new Error("offline"), { code: "OFFLINE" });
      return { status: 200, text: JSON.stringify(answer(url)) };
    },
  });
  const panel = p.run(`document.getElementById("panel")`);
  return { ...p, asked, panel, buttons: () => panel.querySelectorAll(".wd-day") };
}
const route = (date) => ({ name: "detail", params: date ? { date } : null });
const picked = (p) => p.buttons().findIndex((b) => b.getAttribute("aria-pressed") === "true");

test("the card asks for its 7 days alone, as before: the details' figures only once they are open", async () => {
  const p = await weather();
  assert.deepEqual(p.asked.map((q) => q.get("forecast_days")), ["7"]);
  assert.ok(!p.asked[0].get("hourly").includes("visibility"));
  assert.equal(p.panel.children.length, 0);
});

test("the details: ten days, today picked, with now and the day's figures", async () => {
  const p = await weather({ mode: "panel", route: route() });
  assert.ok(p.asked.some((q) => q.get("forecast_days") === "10" && q.get("hourly").includes("visibility")));
  assert.equal(p.buttons().length, 10);
  assert.equal(picked(p), 0);
  const text = p.panel.textContent;
  assert.match(text, /Hà Nội/);
  assert.match(text, /Next 24 hours/);
  // The lowest visibility, the highest UV's hour, where the wind comes from, a rising pressure.
  assert.match(text, /2\.4 km/);
  assert.match(text, /highest at/);
  assert.match(text, /Southwest/);
  assert.match(text, /rising/);
  assert.match(text, /3\.4 mm/);
  assert.match(text, /Open-Meteo/);
});

test("the details open at the day clicked on the card; another day is picked in place", async () => {
  const p = await weather({ mode: "panel", route: route(day(2)) });
  assert.equal(picked(p), 2);
  assert.match(p.panel.textContent, /Hour by hour/);
  p.buttons()[4].click();
  assert.equal(picked(p), 4);
  // A date that is past, or not in the forecast, is today.
  const past = await weather({ mode: "panel", route: route("2020-01-01") });
  assert.equal(picked(past), 0);
});

test("the details' own request fails: what the card has is drawn, its missing figures as dashes", async () => {
  const p = await weather({ mode: "panel", route: route(), down: (url) => url.includes("forecast_days=10") });
  assert.equal(p.buttons().length, 7);
  assert.match(p.panel.textContent, /Visibility–/);
});

test("Fahrenheit: rain in inches and visibility in miles", async () => {
  const p = await weather({ mode: "panel", route: route(), config: { location: "Hanoi", units: "fahrenheit" } });
  assert.equal(p.asked.find((q) => q.get("forecast_days") === "10").get("precipitation_unit"), "inch");
  assert.match(p.panel.textContent, /3\.4 in/);
  assert.match(p.panel.textContent, /0\.5 mi/);
});

test("hours, spans and wind directions", async () => {
  const p = await weather();
  const D = p.run("WeatherDetail");
  assert.deepEqual([0, 44, 90, 225, 350, 360, null].map(D.direction), ["North", "Northeast", "East", "Southwest", "North", "North", ""]);
  const w = { daily: { time: ["2026-12-24", "2026-12-25"] }, hourly: { time: Array.from({ length: 48 }, (_, i) => `2026-12-${24 + Math.floor(i / 24)}T${String(i % 24).padStart(2, "0")}:00`), a: Array.from({ length: 48 }, (_, i) => (i === 3 ? null : i)) } };
  // Today: the 24 hours from now, over midnight. Tomorrow: its own.
  const today = D.hoursOf(w, { hour: 20, day: 0 }, 0);
  assert.deepEqual([today.length, today[0], today.at(-1)], [25, 20, 44]);
  const tomorrow = D.hoursOf(w, { hour: 20, day: 0 }, 1);
  assert.deepEqual([tomorrow.length, tomorrow[0], tomorrow.at(-1)], [24, 24, 47]);
  // An hour without a value is left out; a series that is not there has no span.
  assert.deepEqual(D.spanOf(w, "a", [2, 3, 4]), { min: 2, max: 4, mean: 3, peak: 4, first: 2, last: 4 });
  assert.equal(D.spanOf(w, "b", [2, 3, 4]), null);
});
