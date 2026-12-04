// node --test test/sdk/glyx.home-assistant.test.mjs
// Home Assistant (plugins/glyx.home-assistant): what must be set first, reading entities through
// the REST API, how states read, the glance, and toggling. The page runs in a bare VM with a host
// that records what it is asked, as test/sdk/plugins.test.mjs does. No Home Assistant could be
// reached from here: the state objects follow the REST API's documentation
// (https://developers.home-assistant.io/docs/api/rest/), GET /api/states/<entity_id> and
// POST /api/services/<domain>/<service>.
import test from "node:test";
// Loose asserts: values made inside the VM have its prototypes, which strict ones compare.
import assert from "node:assert";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { hostHelpers } from "../support/host-helpers.mjs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

/** An element that takes whatever the page does to it. */
function node() {
  const n = {
    dataset: {}, style: { setProperty() {}, removeProperty() {} }, children: [],
    classList: { toggle() {}, add() {}, remove() {}, contains: () => false },
    addEventListener() {}, append() {}, prepend() {}, replaceChildren() {}, remove() {}, after() {},
    setAttribute() {}, removeAttribute() {}, toggleAttribute() {}, hasAttribute: () => false,
    querySelector: () => null, querySelectorAll: () => [], getBoundingClientRect: () => ({ width: 0, height: 0, top: 0, bottom: 0 }),
    observe() {}, cloneNode: () => node(), matches: () => false, closest: () => null, focus() {},
  };
  return n;
}

/** The plugin's page, loaded: its widget definition, its handle and what it asked of the host. */
function load(files, { locale = "en", fetch = null } = {}) {
  const calls = { fetch: [], toast: [], invalidate: 0, refresh: 0, timers: [] };
  const w = { state: {}, data: null, config: {}, invalidate: () => calls.invalidate++, refresh: () => (calls.refresh++, Promise.resolve()) };
  let def;
  const win = {
    URL, Intl, console, JSON, Date,
    // Timers are kept, not run: a test runs them when it means to.
    setTimeout: (fn, ms) => (calls.timers.push([fn, ms]), calls.timers.length),
    document: {
      getElementById: node, querySelectorAll: () => [], querySelector: () => null, createElement: node, createElementNS: node,
      body: node(), documentElement: node(), addEventListener() {}, head: node(),
    },
    host: {
      widget: (d) => ((def = d), w),
      t: (s) => (typeof s === "string" ? s : s[locale] ?? s.en), locale, timeZone: "UTC", size: {}, mode: "card",
      setStatus() {}, setPresence() {}, fit() {},
      fetch: async (url, init) => (calls.fetch.push([url, init]), fetch(url, init)),
      toast: (text) => (calls.toast.push(text), Promise.resolve(false)),
    },
  };
  win.window = win;
  vm.createContext(hostHelpers(win));
  for (const f of files) vm.runInContext(read(f), win);
  const run = (code) => vm.runInContext(code, win);
  return { def, w, calls, run };
}

const FILES = ["../../plugins/glyx.home-assistant/main.js"];
const BASE = "http://homeassistant.local:8123";
// The secret's stand-in, as host.config gives it to the page.
const TOKEN = "__glyx_secret_token__";
const CFG = { url: `${BASE}/`, token: TOKEN, entities: ["sensor.outdoor_temperature", "light.living_room", "switch.coffee", "binary_sensor.front_door"] };

/** State objects as GET /api/states/<id> answers them. */
const STATES = {
  "sensor.outdoor_temperature": { entity_id: "sensor.outdoor_temperature", state: "23.456", attributes: { unit_of_measurement: "°C", device_class: "temperature", friendly_name: "Outdoor temperature" }, last_changed: "2026-11-09T03:59:00+00:00" },
  "light.living_room": { entity_id: "light.living_room", state: "on", attributes: { brightness: 153, friendly_name: "Living room" }, last_changed: "2026-11-09T03:00:00+00:00" },
  "switch.coffee": { entity_id: "switch.coffee", state: "off", attributes: { friendly_name: "Coffee maker" }, last_changed: "2026-11-09T01:00:00+00:00" },
  "binary_sensor.front_door": { entity_id: "binary_sensor.front_door", state: "off", attributes: { device_class: "door", friendly_name: "Front door" }, last_changed: "2026-11-09T02:00:00+00:00" },
};
/** A Home Assistant that knows STATES and wants `token`. */
const ha = (token = TOKEN) => async (url, init = {}) => {
  if (init.headers?.authorization !== `Bearer ${token}`) return { status: 401, text: "401: Unauthorized" };
  const id = decodeURIComponent(url.split("/api/states/")[1] || "");
  return STATES[id] ? { status: 200, text: JSON.stringify(STATES[id]) } : { status: 404, text: JSON.stringify({ message: "Entity not found." }) };
};

test("home assistant: what must be set first, in order; the entity ids cleaned; no source until then", () => {
  const { run, def } = load(FILES);
  const setup = run("setupOf");
  assert.equal(setup({}), "setUrl");
  assert.equal(setup({ url: "homeassistant.local:8123", token: TOKEN, entities: ["light.a"] }), "setUrl");
  assert.equal(setup({ url: BASE }), "setToken");
  assert.equal(setup({ url: BASE, token: TOKEN }), "setEntities");
  assert.equal(setup({ url: BASE, token: TOKEN, entities: ["not an id", ""] }), "setEntities");
  assert.equal(setup(CFG), null);
  assert.deepEqual(run("entitiesOf")({ entities: [" Light.Kitchen ", "light.kitchen", "sensor.x-y", "bad", null, "fan.ceiling_1"] }), ["light.kitchen", "fan.ceiling_1"]);
  assert.equal(run("entitiesOf")({ entities: Array.from({ length: 50 }, (_, i) => `sensor.s${i}`) }).length, 30);
  // The key: none while something is missing; the address without its slash, and the entities.
  assert.equal(def.source.key({ url: BASE, token: TOKEN }), null);
  assert.deepEqual(def.source.key(CFG), [BASE, CFG.entities]);
  assert.equal(def.source.shared, false);
  assert.equal(def.glance({ data: null, config: {} }), null);
});

test("home assistant: each entity is read with the token, from the address set; one Home Assistant lacks is marked", async () => {
  const { def, run } = load(FILES);
  const asked = [];
  const fetch = async (url, init) => (asked.push([url, init]), ha()(url, init));
  const data = await def.source.load({ config: { ...CFG, entities: [...CFG.entities, "light.gone"] }, fetch });
  assert.equal(data.base, BASE);
  assert.deepEqual(asked.map(([u]) => u), [
    `${BASE}/api/states/sensor.outdoor_temperature`, `${BASE}/api/states/light.living_room`, `${BASE}/api/states/switch.coffee`, `${BASE}/api/states/binary_sensor.front_door`, `${BASE}/api/states/light.gone`,
  ]);
  // The stand-in goes in the header as it is; never cached.
  assert.equal(asked[0][1].headers.authorization, `Bearer ${TOKEN}`);
  assert.equal(asked[0][1].cacheTtl, "0");
  const [temp, light, , door, gone] = data.entities;
  assert.deepEqual([temp.name, temp.state, temp.unit, temp.deviceClass], ["Outdoor temperature", "23.456", "°C", "temperature"]);
  assert.equal(light.brightness, 153);
  assert.equal(door.deviceClass, "door");
  assert.deepEqual({ ...gone }, { id: "light.gone", missing: true });
  const value = run("valueOf");
  assert.deepEqual(data.entities.map(value), ["23.46 °C", "On · 60 %", "Off", "Closed", "Not found"]);
});

test("home assistant: a refused token, a wrong address, nothing found, a server error, a stopped load", async () => {
  const { def } = load(FILES);
  const loadFn = (fetch, config = CFG) => def.source.load({ config, fetch });
  await assert.rejects(loadFn(ha("another")), /refused the token/);
  await assert.rejects(loadFn(async () => ({ status: 404, text: "" })), /None of the entities was found/);
  await assert.rejects(loadFn(async () => ({ status: 500, text: "" })), /answered HTTP 500/);
  await assert.rejects(loadFn(async () => {
    throw Object.assign(new Error("cannot resolve homeassistant.local"), { code: "NET_ERROR" });
  }), (e) => e.code === "NET_ERROR" && e.message === `Cannot reach Home Assistant at ${BASE} (cannot resolve homeassistant.local)`);
  await assert.rejects(loadFn(async () => {
    throw Object.assign(new Error("stopped"), { code: "ABORTED" });
  }), (e) => e.code === "ABORTED" && e.message === "stopped");
  // Garbage where a state should be.
  await assert.rejects(loadFn(async () => ({ status: 200, text: "<html>" })));
});

test("home assistant: how states read, by domain and device class, in both languages", () => {
  const { run } = load(FILES);
  const value = run("valueOf");
  const ent = (id, state, attributes = {}) => run("entityOf")(id, { state, attributes });
  assert.equal(value(ent("sensor.humidity", "61", { unit_of_measurement: "%" })), "61 %");
  assert.equal(value(ent("sensor.power", "1234.5", { unit_of_measurement: "W" })), "1,234.5 W");
  assert.equal(value(ent("sensor.count", "-3")), "-3");
  assert.equal(value(ent("binary_sensor.hall_motion", "on", { device_class: "motion" })), "Detected");
  assert.equal(value(ent("binary_sensor.leak", "off", { device_class: "moisture" })), "Dry");
  assert.equal(value(ent("binary_sensor.plain", "on")), "On");
  assert.equal(value(ent("climate.bedroom", "heat", { current_temperature: 22.5 })), "22.5° · Heat");
  assert.equal(value(ent("person.an", "not_home")), "Away");
  assert.equal(value(ent("lock.front", "locked")), "Locked");
  assert.equal(value(ent("weather.home", "partlycloudy")), "Partlycloudy");
  assert.equal(value(ent("sensor.phase", "first_quarter")), "First quarter");
  assert.equal(value(ent("sensor.temp", "unavailable", { unit_of_measurement: "°C" })), "Unavailable");
  assert.equal(value(ent("light.off", "off", { brightness: null })), "Off");
  // No state object at all.
  assert.equal(value(run("entityOf")("sensor.none", null)), "Unknown");
  const vi = load(FILES, { locale: "vi" }).run;
  const viEnt = (id, state, attributes = {}) => vi("entityOf")(id, { state, attributes });
  assert.equal(vi("valueOf")(viEnt("light.a", "on", { brightness: 255 })), "Bật · 100 %");
  assert.equal(vi("valueOf")(viEnt("binary_sensor.door", "on", { device_class: "door" })), "Mở");
  assert.equal(vi("valueOf")(viEnt("sensor.t", "23.5", { unit_of_measurement: "°C" })), "23,5 °C");
  assert.equal(vi("canToggle")("input_boolean.guest"), true);
  assert.equal(vi("canToggle")("sensor.t"), false);
});

test("home assistant: the glance is the first entity, with how many lights and switches are on", async () => {
  const { def, run } = load(FILES);
  const data = await def.source.load({ config: CFG, fetch: ha() });
  const g = def.glance({ data, config: CFG });
  assert.equal(g.text, "23.5");
  assert.equal(g.emoji, "🌡");
  assert.equal(g.sub, "Outdoor temperature · 23.46 °C\n1 on");
  assert.equal(g.level, "ok");
  // A whole number has room for the degree sign.
  const round = { ...data, entities: [{ ...data.entities[0], state: "21" }, ...data.entities.slice(1)] };
  assert.equal(def.glance({ data: round, config: CFG }).text, "21°");
  // A light first: its word, cut to four characters.
  const lightFirst = { ...data, entities: [data.entities[2], data.entities[1]] };
  const gl = def.glance({ data: lightFirst, config: CFG });
  assert.deepEqual([gl.text, gl.emoji, gl.sub], ["Off", "🔌", "Coffee maker · Off\n1 on"]);
  // Gone dark.
  const dead = { ...data, entities: [{ ...data.entities[0], state: "unavailable" }] };
  assert.deepEqual([def.glance({ data: dead, config: CFG }).text, def.glance({ data: dead, config: CFG }).level], ["Unav", "warn"]);
  assert.equal(def.glance({ data: { entities: [] }, config: CFG }), null);
  // Nothing to toggle: no count.
  assert.equal(def.glance({ data: { entities: [data.entities[0]] }, config: CFG }).sub, "Outdoor temperature · 23.46 °C");
  assert.equal(run("glanceOf")({ entities: [data.entities[1], data.entities[2]] }, CFG).sub, "Living room · On · 60 %\n1 on");
});

test("home assistant: a tap toggles at once, Home Assistant's answer stands until a newer load, a refusal puts it back", async () => {
  let answer = { status: 200, text: JSON.stringify([{ entity_id: "switch.coffee", state: "on" }]) };
  const { def, w, calls, run } = load(FILES, { fetch: async () => answer });
  w.config = CFG;
  const data = { ...(await def.source.load({ config: CFG, fetch: ha() })), at: Date.now() - 1000 };
  const coffee = data.entities[2];
  await run("toggleEntity")(coffee);
  const [url, init] = calls.fetch[0];
  assert.equal(url, `${BASE}/api/services/switch/toggle`);
  assert.equal(init.method, "POST");
  assert.equal(init.headers.authorization, `Bearer ${TOKEN}`);
  assert.equal(init.headers["content-type"], "application/json");
  assert.deepEqual(JSON.parse(init.body), { entity_id: "switch.coffee" });
  // The load that confirms it waits for the device to report.
  assert.equal(calls.refresh, 0);
  const confirm = calls.timers.find(([, ms]) => ms === 1500);
  assert.ok(confirm);
  confirm[0]();
  assert.equal(calls.refresh, 1);
  // Drawn as on until a load newer than the tap shows it on.
  const shown = run("withPending");
  const coffeeIn = (d, now) => shown(d, now).find((x) => x.id === "switch.coffee").state;
  assert.equal(coffeeIn(data), "on");
  const onNow = { ...data, at: Date.now() + 1000, entities: data.entities.map((x) => (x.id === "switch.coffee" ? { ...x, state: "on" } : x)) };
  assert.equal(coffeeIn(onNow), "on");
  // Confirmed: the tap is forgotten, and the loads speak for themselves again.
  assert.equal(coffeeIn(data), "off");
  // Refused: back as it was, and a toast says why.
  answer = { status: 401, text: "" };
  await run("toggleEntity")(coffee);
  assert.equal(shown(data).find((x) => x.id === "switch.coffee").state, "off");
  assert.deepEqual(calls.toast, ["Could not turn Coffee maker on or off: Home Assistant refused the token: check it in the widget's settings"]);
  assert.equal(calls.timers.filter(([, ms]) => ms === 1500).length, 1);
  // Unreachable.
  answer = null;
  const { run: run2, w: w2, calls: calls2 } = load(FILES, { fetch: async () => {
    throw new Error("timed out");
  } });
  w2.config = CFG;
  await run2("toggleEntity")(coffee);
  assert.match(calls2.toast[0], /timed out/);
  // Not set up: nothing is sent.
  w2.config = {};
  await run2("toggleEntity")(coffee);
  assert.equal(calls2.fetch.length, 1);
});

test("home assistant: a device that reports late: the tap stands over a load that still reads the old state, for 10 s at most", async () => {
  // Zigbee and Hue lights: the toggle call answers [] and the new state comes later.
  const { def, w, calls, run } = load(FILES, { fetch: async () => ({ status: 200, text: "[]" }) });
  w.config = CFG;
  const data = { ...(await def.source.load({ config: CFG, fetch: ha() })), at: Date.now() - 1000 };
  const coffee = data.entities[2];
  await run("toggleEntity")(coffee);
  const shown = run("withPending");
  const coffeeIn = (d, now) => shown(d, now).find((x) => x.id === "switch.coffee").state;
  // The confirming load, made after the tap, still reads off: the row stays on.
  const late = { ...data, at: Date.now() + 1000 };
  assert.equal(coffeeIn(late), "on");
  assert.equal(coffeeIn(late, Date.now() + 9000), "on");
  // A redraw is asked for when the 10 s run out; past them, the loads win.
  assert.ok(calls.timers.some(([, ms]) => ms > 10_000));
  assert.equal(coffeeIn(late, Date.now() + 10_500), "off");
  assert.equal(coffeeIn(late), "off");
});

test("home assistant: the card draws data, nothing set and entities not found without throwing", async () => {
  const { def } = load(FILES);
  const data = await def.source.load({ config: { ...CFG, entities: [...CFG.entities, "fan.gone", "sensor.outdoor_temperature"] }, fetch: ha() });
  def.render({ data, config: CFG, changed: ["data"] });
  def.render({ data: null, config: {}, changed: ["init"] });
  def.render({ data: null, config: { url: BASE, token: TOKEN }, changed: ["init"] });
});
