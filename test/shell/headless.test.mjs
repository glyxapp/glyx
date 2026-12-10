// node --test test/shell/headless.test.mjs
// Which widgets run in hidden frames (headless.js, docs/widget-data.md §5.1.4): those in the tray
// or a pill that are not on the page shown.
import test from "node:test";
import assert from "node:assert/strict";
import { HEADLESS_MAX, headlessWanted, sameFrame, reviveAfter, reviveLater } from "../../src/headless.js";

const card = (id, extra = {}) => ({ id, plugin: "glyx.system", src: `http://plugin.localhost/${id}/index.html`, configRev: "1", ...extra });

test("a widget in a pill runs off its page while another page shows, in the order of the routes", () => {
  const layout = {
    pages: [{ widgets: [card("clock-1"), card("system-1")] }, { widgets: [card("system-2"), card("rss-1"), card("todo-1")] }],
    routed: ["rss-1", "system-1", "system-2", "nope"],
  };
  // Page 1 shows: the widgets of page 2 in the tray or a pill run off it; one routed id the
  // layout does not have is no frame.
  assert.deepEqual(headlessWanted(layout, 0).map((w) => w.id), ["rss-1", "system-2"]);
  // Page 2 shows: its own widgets have cards, the one of page 1 runs off it.
  assert.deepEqual(headlessWanted(layout, 1).map((w) => w.id), ["system-1"]);
  assert.deepEqual(headlessWanted({ pages: [], routed: [] }, 0), []);
  assert.deepEqual(headlessWanted(null, 0), []);
});

test("a widget turned off, blocked or of no plugin page does not run; at most eight do", () => {
  const off = { pages: [{ widgets: [] }, { widgets: [card("a", { hidden: true }), card("b", { error: "Plugin missing" }), { id: "c", plugin: "x" }, card("d")] }], routed: ["a", "b", "c", "d"] };
  assert.deepEqual(headlessWanted(off, 0).map((w) => w.id), ["d"]);
  const many = Array.from({ length: 11 }, (_, i) => card(`w-${i}`));
  const layout = { pages: [{ widgets: [] }, { widgets: many }], routed: many.map((w) => w.id) };
  assert.equal(headlessWanted(layout, 0).length, HEADLESS_MAX);
  assert.equal(headlessWanted(layout, 0).at(-1).id, "w-7");
});

test("a hidden frame goes on for new options, starts over for another variant or version", () => {
  const was = card("system-1", { variant: "bars", pluginVersion: "0.3.0" });
  assert.ok(sameFrame(was, { ...was, configRev: "2" }));
  assert.ok(!sameFrame(was, { ...was, variant: "graph" }));
  assert.ok(!sameFrame(was, { ...was, pluginVersion: "0.4.0" }));
  assert.ok(!sameFrame(was, { ...was, src: "http://plugin.localhost/other/index.html" }));
});

test("an extra widget (the weather a skin shows) runs off its page after the routes, once", () => {
  const layout = { pages: [{ widgets: [card("clock-1")] }, { widgets: [card("weather-1", { plugin: "glyx.weather" }), card("rss-1")] }], routed: ["rss-1"] };
  assert.deepEqual(headlessWanted(layout, 0, ["weather-1"]).map((w) => w.id), ["rss-1", "weather-1"]);
  assert.deepEqual(headlessWanted(layout, 0, ["rss-1"]).map((w) => w.id), ["rss-1"]);
  // On the page shown, its card reports.
  assert.deepEqual(headlessWanted(layout, 1, ["weather-1"]).map((w) => w.id), []);
});

test("a widget a command runs in comes before the routes, so a full cap does not drop it", () => {
  const many = Array.from({ length: 9 }, (_, i) => card(`w-${i}`));
  const layout = { pages: [{ widgets: [] }, { widgets: [...many, card("todo-1", { plugin: "glyx.todo" })] }], routed: many.map((w) => w.id) };
  const ids = headlessWanted(layout, 0, [], ["todo-1"]).map((w) => w.id);
  assert.equal(ids.length, HEADLESS_MAX);
  assert.equal(ids[0], "todo-1");
  assert.ok(!ids.includes("w-7"));
  // Also routed: once, first.
  assert.deepEqual(headlessWanted({ ...layout, routed: ["w-0", "todo-1"] }, 0, [], ["todo-1"]).map((w) => w.id), ["todo-1", "w-0"]);
});

test("a mini app's own instance runs for a command with no card; blocked or without a page, it does not", () => {
  const own = (plugin, extra = {}) => ({ id: `@app:${plugin}`, plugin, own: true, app: { src: `http://plugin.localhost/${plugin}/index.html` }, src: `http://plugin.localhost/${plugin}/index.html`, ...extra });
  const many = Array.from({ length: 9 }, (_, i) => card(`w-${i}`));
  const layout = {
    pages: [{ widgets: [] }, { widgets: many }],
    routed: many.map((w) => w.id),
    apps: [own("glyx.notes"), own("acme.secret", { app: undefined, src: undefined, error: "Needs setup" }), own("cleon.vocab", { src: undefined })],
  };
  // A command id comes first, so it keeps its place within the cap.
  const ids = headlessWanted(layout, 0, [], ["@app:glyx.notes"]).map((w) => w.id);
  assert.equal(ids.length, HEADLESS_MAX);
  assert.equal(ids[0], "@app:glyx.notes");
  assert.equal(headlessWanted(layout, 0, [], ["@app:glyx.notes"])[0].plugin, "glyx.notes");
  // Blocked (no "app", an error) or with no widget page: no frame.
  assert.deepEqual(headlessWanted({ ...layout, routed: [] }, 0, [], ["@app:acme.secret", "@app:cleon.vocab"]), []);
  // Not asked for: an own instance never runs by itself.
  assert.ok(!headlessWanted(layout, 0).some((w) => w.id.startsWith("@app:")));
});

test("a hidden frame the watchdog stopped is loaded again later: a minute, doubling, at most 15 minutes", () => {
  assert.deepEqual([undefined, 60000, 120000, 480000, 900000].map(reviveAfter), [60000, 120000, 240000, 900000, 900000]);
  const timers = [];
  const later = (f, ms) => timers.push({ f, ms });
  const hw = {};
  let reloads = 0;
  let still = true;
  reviveLater(hw, () => still, () => reloads++, later);
  reviveLater(hw, () => still, () => reloads++, later);
  assert.deepEqual(timers.map((t) => t.ms), [60000, 120000]);
  timers[0].f();
  assert.equal(reloads, 1);
  // Gone, or loaded again meanwhile (glyx.yml changed): nothing to do.
  still = false;
  timers[1].f();
  assert.equal(reloads, 1);
});
