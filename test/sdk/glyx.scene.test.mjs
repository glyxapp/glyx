// node --test test/sdk/glyx.scene.test.mjs
// Weather scene (plugins/glyx.scene, its picture scene.js): what the picture shows for a moment
// and its conditions. state() is pure, so it runs in a bare VM without a page: the sun and the
// moon by the place's clock, the sky under each kind of weather, which paintings of the land show
// (scene/*.webp), what the wind and the cold do.
import test from "node:test";
// Loose asserts: values made inside the VM have its prototypes, which strict ones compare.
import assert from "node:assert";
import { existsSync, readFileSync } from "node:fs";
import vm from "node:vm";

const DIR = "../../plugins/glyx.scene/";
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const ctx = {};
vm.runInNewContext(read(`${DIR}scene.js`), ctx);
const { state, orbit, plates, moonPhase, moonPath, paintings } = ctx.WeatherScene;

const HOUR = 3600e3;
const DAY0 = Date.UTC(2026, 10, 17);
// A day in Hà Nội in November: the sun from 06:05 to 17:15, by the place's clock.
const sky = (hour, more = {}) => ({
  clock: DAY0 + hour * HOUR,
  sunrise: DAY0 + 6.083 * HOUR,
  sunset: DAY0 + 17.25 * HOUR,
  prevSunset: DAY0 - 24 * HOUR + 17.25 * HOUR,
  nextSunrise: DAY0 + 24 * HOUR + 6.083 * HOUR,
  ...more,
});
const lum = ([r, g, b]) => 0.3 * r + 0.59 * g + 0.11 * b;

test("the sun crosses the sky between sunrise and sunset, highest at midday", () => {
  const noon = orbit(sky(11.67));
  assert.equal(noon.orb, "sun");
  assert.ok(noon.h > 0.99 && Math.abs(noon.f - 0.5) < 0.01);
  const early = orbit(sky(6.5));
  assert.ok(early.h > 0 && early.h < 0.2 && early.f < 0.05);
  assert.ok(orbit(sky(17)).f > 0.95);
});

test("the moon has the night, before sunrise and after sunset alike", () => {
  const late = orbit(sky(23.67));
  assert.equal(late.orb, "moon");
  assert.ok(late.h < -0.99 && Math.abs(late.f - 0.5) < 0.01);
  // 03:00 is in the night that began at yesterday's sunset.
  const small = orbit(sky(3));
  assert.equal(small.orb, "moon");
  assert.ok(small.f > 0.7 && small.h < 0);
  // Without yesterday's sunset or tomorrow's sunrise, a day either way stands in.
  const alone = orbit({ clock: sky(3).clock, sunrise: sky(3).sunrise, sunset: sky(3).sunset });
  assert.ok(Math.abs(alone.f - small.f) < 0.01);
});

test("a day without a sunrise before a sunset takes its height from is_day", () => {
  assert.equal(orbit({ clock: DAY0, sunrise: NaN, sunset: NaN, isDay: true }).orb, "sun");
  const dark = orbit({ clock: DAY0, sunrise: DAY0, sunset: DAY0, isDay: false });
  assert.equal(dark.orb, "moon");
  assert.ok(dark.h < 0);
});

test("the moon's age: new on 9 November 2026, full on the 24th", () => {
  const near = (a, b) => Math.min(Math.abs(a - b), 1 - Math.abs(a - b)) < 0.03;
  assert.ok(near(moonPhase(Date.UTC(2026, 10, 9, 7)), 0));
  assert.ok(near(moonPhase(Date.UTC(2026, 10, 24, 15)), 0.5));
  // A full moon's terminator is the limb itself; a half moon's a straight line.
  assert.match(moonPath(0.5), /A9\.00 9 /);
  assert.match(moonPath(0.25), /A0\.00 9 /);
});

test("a clear noon is bright and blue, with the sun out and no stars", () => {
  const s = state(sky(11.67, { kind: "clear", code: 0, wind: 8, temp: 26, humidity: 50 }));
  assert.equal(s.orbOp, 1);
  assert.equal(s.stars, 0);
  assert.equal(s.precip, "");
  assert.ok(!s.night && s.birds && !s.flies && !s.smoke);
  assert.ok(s.colors.top[2] > s.colors.top[0] + 80, "a blue sky");
});

test("a clear night is dark and starry; fireflies when it is warm", () => {
  const s = state(sky(23, { kind: "clear", code: 0, wind: 5, temp: 26, humidity: 50 }));
  assert.equal(s.stars, 1);
  assert.ok(s.night && s.flies && !s.birds);
  assert.ok(lum(s.colors.top) < 30);
  assert.ok(!state(sky(23, { kind: "clear", code: 0, temp: 12 })).flies);
});

test("the horizon glows around sunrise and after sunset, where the sun is", () => {
  const rise = state(sky(6.3, { kind: "clear", code: 0 }));
  assert.ok(rise.glow > 0.4 && rise.glowF < 0.1);
  const dusk = state(sky(17.5, { kind: "clear", code: 0 }));
  assert.ok(dusk.glow > 0.2 && dusk.glowF === 1);
  assert.equal(state(sky(11.67, { kind: "clear", code: 0 })).glow, 0);
});

test("clouds take the sun by degrees; overcast and rain grey and darken the sky", () => {
  const clear = state(sky(12, { kind: "clear", code: 0 }));
  const partly = state(sky(12, { kind: "clouds", code: 2 }));
  const overcast = state(sky(12, { kind: "clouds", code: 3 }));
  const rain = state(sky(12, { kind: "rain", code: 65, intensity: 1 }));
  assert.ok(partly.orbOp < 1 && partly.orbOp > 0.4);
  assert.equal(overcast.orbOp, 0);
  assert.ok(clear.cover < partly.cover && partly.cover < overcast.cover);
  const blue = (s) => s.colors.top[2] - s.colors.top[0];
  assert.ok(blue(overcast) < blue(clear) / 2);
  assert.ok(lum(rain.colors.mid) < lum(overcast.colors.mid));
  assert.equal(rain.precip, "rain");
  // The land loses colour and light with the sky, and its ground with it; the painted clouds darken.
  assert.equal(clear.sat, 1);
  assert.equal(clear.bright, 1);
  assert.ok(rain.sat < 0.7 && rain.bright < 0.85);
  assert.ok(lum(rain.colors.ground) < lum(clear.colors.ground));
  assert.ok(rain.cloudLight < partly.cloudLight);
});

test("the land is painted for the hour: day, the low sun's light (dawn or sunset), night; under snow, its own", () => {
  const ALL = ["day", "dawn", "golden", "night", "snow-day", "snow-night"];
  assert.deepEqual({ ...plates(1, false, false, ALL) }, { a: "day", b: "golden", t: 0 });
  // The sun low: its light comes in over the day's, then is all there is; in the morning it is
  // the dawn's, after noon the sunset's.
  const low = plates(0.2, false, false, ALL);
  assert.ok(low.a === "day" && low.b === "golden" && low.t > 0 && low.t < 1);
  assert.deepEqual({ ...plates(0.2, false, true, ALL) }, { a: "day", b: "dawn", t: low.t });
  assert.deepEqual({ ...plates(0.08, false, false, ALL) }, { a: "golden", b: "night", t: 0 });
  // After sunset it gives way to the night; before sunrise the night gives way to the dawn.
  const dusk = plates(-0.1, false, false, ALL);
  assert.ok(dusk.a === "golden" && dusk.b === "night" && dusk.t === 0.5);
  assert.deepEqual({ ...plates(-0.1, false, true, ALL) }, { a: "dawn", b: "night", t: 0.5 });
  assert.equal(plates(-0.6, false, false, ALL).t, 1);
  // Snow has a day and a night of its own, and no low sun.
  assert.deepEqual({ ...plates(1, true, false, ALL) }, { a: "snow-day", b: "snow-night", t: 0 });
  assert.equal(plates(-0.5, true, true, ALL).t, 1);
  // A painting that was not made gives way to the nearest one.
  assert.deepEqual({ ...plates(0.2, false, true, ["day", "golden", "night"]) }, { a: "day", b: "golden", t: low.t });
  assert.deepEqual({ ...plates(-0.5, true, false, ["day", "night"]) }, { a: "day", b: "night", t: 1 });
  assert.deepEqual({ ...plates(0.1, false, false, ["day"]) }, { a: "day", b: "day", t: 0.1 / 0.35 });
  // The morning is the sun rising and the night before it; state() says which.
  assert.ok(state(sky(7, {})).morning && state(sky(3, {})).morning);
  assert.ok(!state(sky(15, {})).morning && !state(sky(21, {})).morning);
  assert.equal(state(sky(6.5, { kind: "clear", code: 0 })).land.b, paintings.includes("dawn") ? "dawn" : "golden");
});

test("every painting the picture can name is in the package", () => {
  const there = (path) => assert.ok(existsSync(new URL(`${DIR}scene/${path}.webp`, import.meta.url)), path);
  assert.deepEqual([...paintings], ["day", "dawn", "golden", "night", "snow-day", "snow-night"]);
  // The land in its five distances: the lake, and what stands behind and before it.
  for (const name of paintings) for (const far of ["", "mtn-", "hill-", "isle-", "near-"]) there(`land/${far}${name}`);
  for (const name of ["day", "dawn", "golden", "night", "overcast"]) there(`sky/${name}`);
  for (const name of ["sun", "sun-low", "moon", "cloud-1", "cloud-2", "cloud-3", "cloud-4", "cloud-5", "cloud-6", "swan-1", "swan-2", "boat-1", "boat-2", "boat-3", "boat-3-lit", "bird"]) there(name);
});

test("the sun rises and sets a little larger and warm; high up it is small and pale", () => {
  const rise = state(sky(6.2, { kind: "clear", code: 0 }));
  const noon = state(sky(11.67, { kind: "clear", code: 0 }));
  assert.ok(rise.orbSize > 1.2 && rise.orbSize <= 1.3 && rise.low > 0.8);
  assert.equal(noon.orbSize, 1);
  assert.equal(noon.low, 0);
  // The dawn's sky in the morning, the sunset's after noon, never both.
  assert.ok(rise.skyLow === 1 && rise.morning);
  const set = state(sky(17, { kind: "clear", code: 0 }));
  assert.ok(set.skyLow === 1 && !set.morning);
  assert.equal(noon.skyLow, 0);
  // The moon is no low sun.
  assert.equal(state(sky(23, { kind: "clear", code: 0 })).low, 0);
});

test("the little things: glints on the water, lights at night, a shooting star", () => {
  const day = state(sky(12, { kind: "clear", code: 0 }));
  const night = state(sky(23, { kind: "clear", code: 0 }));
  assert.ok(day.glint === 1 && !day.lights && !day.shoot);
  assert.ok(night.glint > 0 && night.glint < day.glint && night.lights && night.shoot);
  // No glints under rain, fog or an overcast sky; no shooting stars behind clouds.
  for (const [kind, code] of [["rain", 63], ["fog", 45], ["clouds", 3]]) assert.equal(state(sky(12, { kind, code })).glint, 0, kind);
  assert.ok(!state(sky(23, { kind: "clouds", code: 3 })).shoot);
  // The lights come on a little after sunset.
  assert.ok(!state(sky(17.2, { kind: "clear", code: 0 })).lights);
  assert.ok(state(sky(17.6, { kind: "clear", code: 0 })).lights);
});

test("who is about: swans, birds and butterflies by day, bats, fireflies and the owl by night", () => {
  const of = (hour, more) => state(sky(hour, { kind: "clear", code: 0, wind: 6, temp: 24, ...more }));
  const day = of(12);
  assert.ok(day.swans && day.birds && day.butterflies && !day.bats && !day.owl && !day.flies);
  const night = of(23);
  assert.ok(night.bats && night.owl && night.flies && !night.birds && !night.butterflies && !night.swans);
  // The bats are out at dusk, before the owl; the birds are still up before sunset.
  const dusk = of(17.45);
  assert.ok(dusk.bats && !dusk.owl);
  assert.ok(of(16.5).birds && !of(16.5).bats);
  // Butterflies stay in when it is cold or windy; nobody flies in the rain; the owl sits out
  // light rain and snow, not a storm.
  assert.ok(!of(12, { temp: 8 }).butterflies && !of(12, { wind: 30 }).butterflies);
  const rain = of(12, { kind: "rain", code: 61, intensity: 0.35 });
  assert.ok(!rain.birds && !rain.butterflies && rain.swans);
  // The swans leave a storm and a freezing lake.
  assert.ok(!of(12, { kind: "storm", code: 95, intensity: 1 }).swans && !of(12, { kind: "snow", code: 73 }).swans);
  const wet = of(23, { kind: "rain", code: 61, intensity: 0.35 });
  assert.ok(!wet.bats && !wet.flies && wet.owl);
  assert.ok(!of(23, { kind: "storm", code: 95, intensity: 1 }).owl);
});

test("the lake by day: a fish now and then, a sailboat; mist among the peaks, most at dawn and in fog", () => {
  const of = (hour, more) => state(sky(hour, { kind: "clear", code: 0, wind: 6, temp: 26, ...more }));
  assert.ok(of(11).fish && of(11).boat && !of(23).fish && !of(23).boat);
  // The sailboat comes in from a storm, hard rain and snow; light rain only keeps the fish down.
  assert.ok(!of(11, { kind: "storm", code: 95, intensity: 1 }).boat && !of(11, { kind: "rain", code: 65, intensity: 0.8 }).boat && !of(11, { kind: "snow", code: 73 }).boat);
  const light = of(11, { kind: "rain", code: 61, intensity: 0.35 });
  assert.ok(light.boat && !light.fish);
  assert.ok(of(6.5).mist > of(13).mist && of(13, { kind: "fog", code: 45 }).mist > of(6.5).mist);
});

test("who passes by: a tour boat day and night, an airliner in a sky not closed, a balloon in little wind", () => {
  const of = (hour, more) => state(sky(hour, { kind: "clear", code: 0, wind: 6, temp: 24, ...more }));
  assert.ok(of(11).tour && of(11).plane && of(11).balloon);
  // By night the tour boat and the airliner go lit; the balloon is down.
  assert.ok(of(23).tour && of(23).plane && !of(23).balloon);
  assert.ok(!of(11, { wind: 30 }).balloon && of(11, { wind: 30 }).plane);
  // Nothing to see above a grey sky or in the rain; the tour boat stays in from hard rain, snow and storms.
  assert.ok(!of(11, { kind: "clouds", code: 3 }).plane && !of(11, { kind: "clouds", code: 3 }).balloon);
  assert.ok(!of(11, { kind: "rain", code: 61, intensity: 0.35 }).plane && of(11, { kind: "rain", code: 61, intensity: 0.35 }).tour);
  for (const bad of [{ kind: "storm", code: 95, intensity: 1 }, { kind: "rain", code: 65, intensity: 0.8 }, { kind: "snow", code: 73 }]) assert.ok(!of(11, bad).tour, bad.kind);
});

test("lightning: a storm's own; far and faint in rain, none in a drizzle, snow or a dry sky", () => {
  const of = (kind, code, more) => state(sky(13, { kind, code, ...more }));
  assert.ok(of("rain", 63).thunder && !of("rain", 63).storm);
  assert.ok(of("storm", 95).storm && !of("storm", 95).thunder);
  for (const [kind, code] of [["drizzle", 53], ["snow", 73], ["clouds", 3], ["clear", 0], ["fog", 45]]) assert.ok(!of(kind, code).thunder, kind);
});

test("each kind of weather has its own picture", () => {
  const of = (kind, code, more) => state(sky(13, { kind, code, ...more }));
  assert.equal(of("drizzle", 53).precip, "drizzle");
  assert.equal(of("snow", 73).precip, "snow");
  const storm = of("storm", 95);
  assert.ok(storm.storm && storm.precip === "rain");
  const fog = of("fog", 45);
  assert.ok(fog.fog > 0 && fog.precip === "" && fog.orbOp > 0 && fog.orbOp < 0.5);
  // Snow lies on the ground by day.
  const snow = of("snow", 73, { temp: -3 });
  assert.ok(snow.snow && snow.land.a === "snow-day");
  assert.ok(lum(snow.colors.ground) > lum(of("clear", 0).colors.ground));
});

test("the wind slants the rain and hurries the clouds; cold lights the fire", () => {
  const calm = state(sky(12, { kind: "rain", code: 63, wind: 0, temp: 22 }));
  const windy = state(sky(12, { kind: "rain", code: 63, wind: 30, temp: 10 }));
  assert.equal(calm.slant, 0);
  assert.ok(windy.slant > 20 && windy.slant <= 28);
  assert.ok(windy.drift < calm.drift);
  assert.ok(windy.smoke && !calm.smoke);
  // A gale keeps within what the picture can show.
  const gale = state(sky(12, { kind: "snow", code: 75, wind: 200 }));
  assert.ok(gale.slant <= 35 && gale.drift >= 45);
  assert.ok(state(sky(12, { kind: "clear", code: 0, humidity: 95 })).haze > state(sky(12, { kind: "clear", code: 0, humidity: 40 })).haze);
});

test("the manifest: a widget of its own, in sizes the page lays out, asking only Open-Meteo", () => {
  const manifest = JSON.parse(read(`${DIR}manifest.json`));
  assert.equal(manifest.id, "glyx.scene");
  assert.equal(manifest.variants, undefined);
  for (const shape of Object.values(manifest.size.layouts)) assert.ok(manifest.size.shapes.includes(shape), shape);
  assert.ok(manifest.size.shapes.includes(manifest.size.default));
  assert.deepEqual(manifest.permissions.net, ["geocoding-api.open-meteo.com", "api.open-meteo.com"]);
  for (const field of Object.values(manifest.config)) assert.ok(field.label.vi, JSON.stringify(field.label));
  // The picture alone, by an option its ⋯ menu has too; and the whole screen for it.
  assert.equal(manifest.config[manifest.actions.weather.config].default, true);
  assert.equal(manifest.actions.full.fullscreen, true);
  assert.match(read(`${DIR}scene.css`), /html\[data-bare\] :is\(\.now,\.hours,\.line/);
  // The page loads the picture before the widget that drives it.
  const page = read(`${DIR}index.html`);
  assert.ok(page.indexOf('src="scene.js"') < page.indexOf('src="main.js"') && page.includes('href="scene.css"'));
  // It asks for yesterday too: last night's sunset bounds the night before dawn.
  assert.match(read(`${DIR}main.js`), /past_days: "1"/);
});
