// node --test test/shell/layout-edit.test.mjs
// Edit layout's Undo toast (layout-edit.js): a widget removed in a session is found again on its
// page after the editor's own Undo or an Esc-cancelled drag, which put copies of the pages back.
import test from "node:test";
import assert from "node:assert/strict";

// Just enough of a page for layout-edit.js and what it imports to load.
const el = () => ({ dataset: {}, style: {}, classList: { add() {}, remove() {}, toggle() {} }, append() {}, setAttribute() {}, addEventListener() {} });
globalThis.document = { createElement: el, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, body: el() };
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.window = { __TAURI__: { core: { invoke: async () => null }, event: { listen: async () => () => {} } } };

const { assignIds, removedWidgets } = await import("../../src/layout-edit.js");

/** The editor's start: the file's pages, its copy with `__id`/`__pi`, and the ids in order. */
function start(original) {
  const pages = structuredClone(original);
  pages.forEach((p, i) => (p.__pi = i));
  const flat = pages.flatMap((p) => p.widgets);
  assignIds(pages).forEach((id, i) => (flat[i].__id = id));
  return { pages, startIds: flat.map((w) => w.__id) };
}

const original = [
  { name: "Home", widgets: [{ plugin: "glyx.clock" }, { plugin: "glyx.bookmarks", title: "Links" }] },
  { name: "Work", widgets: [{ plugin: "glyx.todo" }] },
];

test("a removed widget is found on its page after the history put copies of the pages back", () => {
  const { pages, startIds } = start(original);
  pages[0].widgets.splice(1, 1);
  // A later step taken back: the editor's Undo, or Esc on a drag, puts in clones of a snapshot.
  const snap = structuredClone(pages);
  pages.splice(0, pages.length, ...snap);
  const gone = removedWidgets(original, startIds, pages);
  assert.equal(gone.length, 1);
  assert.equal(gone[0].name, "Links");
  assert.deepEqual(gone[0].args.at, { page: 0, index: 1 });
  assert.equal(gone[0].args.id, "bookmarks-1");
});

test("a page moved keeps its widgets' way back; one of a page removed with it has none", () => {
  const { pages, startIds } = start(original);
  pages[1].widgets.length = 0;
  pages.reverse();
  assert.deepEqual(removedWidgets(original, startIds, pages).map((g) => g.args.at), [{ page: 0, index: 0 }]);
  pages.splice(0, 1);
  assert.deepEqual(removedWidgets(original, startIds, pages), []);
});

test("a window resize lays the editor out again, and its event is not taken for the places being tried", async () => {
  // place(trial) takes the places a drag is trying; handed to the window as its listener, it took
  // the resize event for them and threw on the first card.
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("../../src/layout-edit.js", import.meta.url), "utf8");
  assert.doesNotMatch(src, /EventListener\("resize", place\)/);
  assert.match(src, /const onResize = \(\) => place\(\);\s+addEventListener\("resize", onResize\);/);
  assert.match(src, /removeEventListener\("resize", onResize\);/);
});
