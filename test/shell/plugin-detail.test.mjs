// node --test test/shell/plugin-detail.test.mjs
// A plugin's detail page (src/plugin-detail.js, docs/plugin-detail.md): what it shows of a plugin,
// installed (its manifest as the shell gets it) or only in a catalog, and the size its displays run at.
import test from "node:test";
import assert from "node:assert/strict";

globalThis.window = { __TAURI__: { core: { invoke: async () => null }, event: { listen: async () => () => {} } } };
globalThis.document = { createElement: () => ({ setAttribute() {}, addEventListener() {}, append() {} }), getElementById: () => null };

const { detailOf, shapeOf } = await import("../../src/plugin-detail.js");

const notes = {
  name: "Ghi chú", version: "1.2.0", kinds: ["widget", "app"], summary: "Ghi nhanh", description: "Ghi chú lưu trên máy này",
  screenshots: [{ src: "/shots/a.webp", caption: { en: "Inbox", vi: "Hộp thư" } }],
  variants: { list: { label: "List" }, one: { label: { en: "One note", vi: "Một ghi chú" }, description: "The pinned one" } },
  presets: [{ name: "Draft", description: "Blank" }],
  contributes: { apps: [{ id: "notes", name: "Notes", screen: { surfaces: ["page", "window"] } }], commands: [{ id: "capture", label: "Add to Notes inbox", prefix: ["note"] }] },
};
const catalog = {
  sources: [{ id: "glyx.notes", name: "Notes", version: "1.3.0", permissions: ["Keep its own data on this PC"] },
    { id: "cleon.tickets", name: "Tickets", summary: "Your tickets", description: "All of them", size: 2097152, preview: "https://glyx.org/p/t.png", screenshots: [{ src: "https://glyx.org/p/t2.png", caption: "Board" }], permissions: ["Connect to tickets.example"] }],
  widgets: [{ name: "Daily", plugin: "glyx.notes", preview: "https://glyx.org/w/d.png" }],
  templates: [{ name: "Desk", plugins: ["glyx.notes", "glyx.clock"], count: 4, link: "glyx://import?url=x" }, { name: "Other", widgets: ["Notes"] }],
};

test("an installed plugin: its manifest, its pictures, its setups, templates, app, commands and words for what it may do", () => {
  const p = detailOf("glyx.notes", notes, catalog, { plugins: { "glyx.notes": { builtin: true, used: 2, permissions: ["Keep its own data on this PC"] } }, canInstall: true });
  assert.equal(p.name, "Ghi chú");
  assert.equal(p.version, "1.2.0", "the installed version, not the catalog's");
  assert.deepEqual([p.installed, p.builtin, p.used, p.canInstall, p.live], [true, true, 2, false, true]);
  assert.deepEqual([p.summary, p.description], ["Ghi nhanh", "Ghi chú lưu trên máy này"]);
  assert.match(p.shots[0].src, /^(http:\/\/plugin\.localhost|plugin:\/\/localhost)\/glyx\.notes\/shots\/a\.webp$/);
  assert.ok(["Inbox", "Hộp thư"].includes(p.shots[0].caption));
  assert.deepEqual(p.shots.slice(1).map((s) => s.caption), ["◆ Daily"], "the catalog's preview of the package is not shown beside the live one");
  assert.deepEqual(p.variants.map((v) => v.id), ["list", "one"]);
  assert.deepEqual(p.presets.map((x) => x.name), ["Draft"]);
  assert.deepEqual(p.fromGlyx.map((x) => x.name), ["Daily"]);
  assert.deepEqual(p.templates.map((x) => x.name), ["Desk"], "a template that names the plugin among its plugins");
  assert.deepEqual(p.app, { name: "Notes", surfaces: ["page", "window"] });
  assert.deepEqual(p.commands, [{ label: "Add to Notes inbox", prefix: ["note"] }]);
  assert.equal(p.permissions.length, 1);
});

test("one only in a catalog: its entry, the catalog's pictures, Install when this Glyx can", () => {
  const p = detailOf("cleon.tickets", null, catalog, { plugins: {}, canInstall: true });
  assert.deepEqual([p.name, p.summary, p.installed, p.canInstall, p.live], ["Tickets", "Your tickets", false, true, false]);
  assert.deepEqual(p.shots.map((s) => [s.src, s.caption]), [["https://glyx.org/p/t2.png", "Board"], ["https://glyx.org/p/t.png", ""]]);
  assert.match(p.size, /2\.0 MB/);
  assert.deepEqual(p.permissions, ["Connect to tickets.example"]);
  assert.equal(detailOf("cleon.tickets", null, catalog, { plugins: {}, canInstall: false }).canInstall, false);
  assert.equal(detailOf("cleon.none", null, catalog, null), null, "nothing known: no page");
});

test("a display runs at its standard size, else its default, else 6×4 within its limits", () => {
  assert.deepEqual(shapeOf({ size: { layouts: { standard: "12x8", medium: "6x4" } } }, null), [12, 8]);
  assert.deepEqual(shapeOf({ variants: { day: { size: { layouts: { standard: "6x8" } } } }, size: { layouts: { standard: "12x8" } } }, "day"), [6, 8]);
  assert.deepEqual(shapeOf({ size: { default: "8x4" } }, null), [8, 4]);
  assert.deepEqual(shapeOf({}, null), [6, 4]);
});
