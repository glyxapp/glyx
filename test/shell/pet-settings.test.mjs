// node --test test/shell/pet-settings.test.mjs
// Settings › Pet and › Assistant (src/pet-settings.js). The pet is picked from an album of cards
// with their previews. What the assistant may read: a mini app's own instance is named as the app
// is everywhere else (the launcher, the palette, Settings › Plugins), so the user knows which app
// they allow: "Lịch âm · App", not its package's "Calendar".
import test from "node:test";
import assert from "node:assert/strict";

// Just enough of a page for h(): elements with attributes, children and listeners.
const node = (tag) => {
  const n = {
    tag, attrs: {}, children: [], on: {},
    setAttribute: (k, v) => (n.attrs[k] = v),
    addEventListener: (k, f) => (n.on[k] = f),
    append: (...c) => n.children.push(...c),
    querySelector: () => null,
  };
  n.click = () => n.on.click?.();
  return n;
};
globalThis.document = { createElement: node };

const { petPage, assistantPage, petOps } = await import("../../src/pet-settings.js");

/** Every element under `n`, depth first. */
const all = (n) => [n, ...(n?.children || []).flatMap((c) => (typeof c === "object" ? all(c) : []))];

test("a mini app that shares is listed by its app's name", () => {
  const share = { summary: "Its dates" };
  const s = {
    config: { assistant: { plugin: "glyx.assistant", config: {}, share: [] }, pages: [{ name: "Home", widgets: [{ id: "cal-1", plugin: "glyx.calendar", title: "Lịch âm" }] }] },
    plugins: {
      "glyx.assistant": { name: "Assistant", kinds: ["assistant"], permissions: { share: true }, contributes: { assistants: [{ name: "Assistant" }] } },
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
  assistantPage(ctx);
  assert.ok(names.includes("Lịch âm · App"), names.join(" | "));
  assert.ok(!names.includes("Calendar · App"));
  // No name of its own: the package's.
  assert.ok(names.includes("Notes · App"));
  assert.ok(!names.some((x) => x.startsWith("Ex ") || x.startsWith("X ")));
  // A card on a page keeps its own title and page.
  assert.ok(names.includes("Lịch âm · Home"));
});

test("the album: None, each pet with its preview, then the Gallery; an assistant is not a pet", () => {
  const s = {
    config: { pet: { plugin: "cleon.beagle" }, pages: [] },
    pluginBase: "http://plugin.localhost",
    plugins: {
      "cleon.beagle": { name: "Beagle", kinds: ["pet"], contributes: { pets: [{ name: "Beagle", preview: "preview.webp" }] } },
      "acme.cat": { name: "Cat", icon: "🐱", kinds: ["pet"], contributes: { pets: [{ name: "Mèo" }] } },
      "glyx.assistant": { name: "Assistant", kinds: ["assistant"], contributes: { assistants: [{ name: "Assistant" }] } },
    },
  };
  let opened = null;
  const ctx = { s, env: {}, build() {}, secrets: {}, openGallery: (tab) => (opened = tab), group: (title, desc, ...items) => Object.assign(node("section"), { items }), item: () => node("div") };
  const [head] = petPage(ctx);
  const els = head.items.flatMap(all);
  const cards = els.filter((n) => n.attrs?.role === "radio");
  assert.deepEqual(cards.map((c) => c.attrs["data-pet"]), ["", "cleon.beagle", "acme.cat"]);
  assert.deepEqual(cards.map((c) => c.attrs["aria-checked"]), ["false", "true", "false"]);
  // The one chosen takes Tab, the others are reached with the arrows.
  assert.deepEqual(cards.map((c) => c.attrs.tabindex), ["-1", "0", "-1"]);
  const img = all(cards[1]).find((n) => n.tag === "img");
  assert.equal(img.attrs.src, "http://plugin.localhost/cleon.beagle/preview.webp");
  // No preview: its icon.
  assert.ok(all(cards[2]).some((n) => n.children.includes("🐱")));
  els.find((n) => String(n.attrs?.class).includes("pet-more")).click();
  assert.equal(opened, "pets");
});

test("Save writes the pet only when changed, and None keeps its options hidden", () => {
  const saved = { plugin: "cleon.beagle", config: { sound: true } };
  const s = { config: { pet: saved, pages: [] }, plugins: { "cleon.beagle": { name: "Beagle", kinds: ["pet"], config: {}, contributes: { pets: [{ name: "Beagle" }] } } } };
  const ctx = { s, env: {}, secrets: {}, group: (title, desc, ...items) => Object.assign(node("section"), { items }), item: () => node("div") };
  const card = (value) => petPage(ctx)[0].items.flatMap(all).find((n) => n.attrs?.role === "radio" && n.attrs["data-pet"] === value);
  ctx.build = () => {};
  petPage(ctx);
  assert.deepEqual(petOps(ctx), [], "opened and left as it was: nothing to write");
  card("").click();
  assert.deepEqual(petOps(ctx), [{ op: "set", path: "/pet", value: { plugin: "cleon.beagle", config: { sound: true }, hidden: true } }]);
  card("cleon.beagle").click();
  assert.deepEqual(petOps(ctx), [], "picked again: as saved, with its options");
});
