// node --test test/shell/companion-settings.test.mjs
// Settings › Companion (src/companion-settings.js): what the assistant may read. A mini app's own
// instance is named as the app is everywhere else (the launcher, the palette, Settings › Plugins),
// so the user knows which app they allow: "Lịch âm · App", not its package's "Calendar".
import test from "node:test";
import assert from "node:assert/strict";

// Just enough of a page for h(): elements with attributes, children and listeners.
const node = (tag) => {
  const n = { tag, attrs: {}, children: [], setAttribute: (k, v) => (n.attrs[k] = v), addEventListener() {}, append: (...c) => n.children.push(...c), querySelector: () => null };
  return n;
};
globalThis.document = { createElement: node };

const { companionPage, companionOps } = await import("../../src/companion-settings.js");

test("a mini app that shares is listed by its app's name", () => {
  const share = { summary: "Its dates" };
  const s = {
    config: { companion: { plugin: "glyx.assistant", config: {}, share: [] }, pages: [{ name: "Home", widgets: [{ id: "cal-1", plugin: "glyx.calendar", title: "Lịch âm" }] }] },
    plugins: {
      "glyx.assistant": { name: "Assistant", kinds: ["companion"], permissions: { share: true }, contributes: { companions: [{ name: "Assistant", class: "assistant" }] } },
      "glyx.calendar": { name: "Calendar", share, contributes: { apps: [{ id: "lunar", name: "Lịch âm", widget: {}, screen: { entry: "index.html" } }] } },
      "glyx.notes": { name: "Notes", share: { summary: "How many", text: "The notes you mark" }, contributes: { apps: [{ id: "notes", widget: {}, screen: { entry: "index.html" } }] } },
      // An app with no screen, or no widget, has no instance of its own.
      "acme.x": { name: "X", share, contributes: { apps: [{ id: "x", name: "Ex", widget: {} }] } },
    },
  };
  const names = [];
  const ctx = {
    s,
    env: {},
    group: (title, desc, ...items) => Object.assign(node("section"), { title, items }),
    item: (name) => (names.push(name), node("div")),
    seg: () => [null, node("div")],
  };
  companionPage(ctx);
  assert.ok(names.includes("Lịch âm · App"), names.join(" | "));
  assert.ok(!names.includes("Calendar · App"));
  // No name of its own: the package's.
  assert.ok(names.includes("Notes · App"));
  assert.ok(!names.some((x) => x.startsWith("Ex ") || x.startsWith("X ")));
  // A card on a page keeps its own title and page.
  assert.ok(names.includes("Lịch âm · Home"));
});

test("Save writes the companion only when changed, and None keeps its options hidden", () => {
  const saved = { plugin: "cleon.beagle", config: { sound: true } };
  let pick = null;
  const ctx = {
    s: { config: { companion: saved, pages: [] }, plugins: { "cleon.beagle": { name: "Beagle", kinds: ["companion"], config: {}, contributes: { companions: [{ name: "Beagle", class: "pet" }] } } } },
    env: {}, build() {}, secrets: {},
    group: (title, desc, ...items) => Object.assign(node("section"), { items }),
    item: (name, note, control) => (name === "Companion" && (pick = control), node("div")),
  };
  companionPage(ctx);
  assert.deepEqual(companionOps(ctx), [], "opened and left as it was: nothing to write");
  pick.value = "";
  pick.onchange();
  assert.deepEqual(companionOps(ctx), [{ op: "set", path: "/companion", value: { plugin: "cleon.beagle", config: { sound: true }, hidden: true } }]);
  pick.value = "cleon.beagle";
  pick.onchange();
  assert.deepEqual(companionOps(ctx), [], "picked again: as saved, with its options");
});
