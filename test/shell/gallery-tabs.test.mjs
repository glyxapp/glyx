// node --test test/shell/gallery-tabs.test.mjs
// The Gallery's tabs (src/gallery.js TABS, docs/extension-kinds.md §7): every tab but Templates
// lists the catalogs' packages by what they bring (`kinds`), so a plugin, a companion or a skin
// can be found and installed, not only a widget.
import test from "node:test";
import assert from "node:assert/strict";

globalThis.window = { __TAURI__: { core: { invoke: async () => null }, event: { listen: async () => () => {} } } };
globalThis.document = { createElement: () => ({ setAttribute() {}, addEventListener() {}, append() {} }) };

const { tabItems, inTab } = await import("../../src/gallery.js");

const catalog = {
  templates: [{ name: "Developer desk" }],
  sources: [
    { id: "old.widget" }, // listed before `kinds`: a widget
    { id: "cleon.pomodoro", kinds: ["widget"] },
    { id: "cleon.vocab", kinds: ["widget", "app"] },
    { id: "cleon.uptime", kinds: ["plugin"] },
    { id: "cleon.beagle", kinds: ["companion"] },
    { id: "cleon.dusk", kinds: ["theme"] },
  ],
};
const ids = (tab) => tabItems(catalog, tab).map((i) => i.id ?? i.name);

test("each tab lists the packages that bring its kind", () => {
  assert.deepEqual(ids("templates"), ["Developer desk"]);
  assert.deepEqual(ids("sources"), ["old.widget", "cleon.pomodoro", "cleon.vocab"]);
  assert.deepEqual(ids("apps"), ["cleon.vocab"]);
  assert.deepEqual(ids("plugins"), ["cleon.uptime"]);
  assert.deepEqual(ids("companions"), ["cleon.beagle"]);
  assert.deepEqual(ids("themes"), ["cleon.dusk"]);
});

test("a package without kinds is a widget only", () => {
  assert.equal(inTab({ id: "x" }, "sources"), true);
  assert.equal(inTab({ id: "x" }, "plugins"), false);
});

test("no catalog yet: every tab is empty", () => {
  for (const tab of ["templates", "sources", "plugins"]) assert.deepEqual(tabItems(null, tab), []);
});
