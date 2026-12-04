// node --test test/shell/card-drag.test.mjs
// What a card moved or resized on the dashboard writes to glyx.yml (card-drag.js placeOps,
// savePlaces): only what changed, a stack's cards together, on a page that fits the screen only
// the sizes that are the user's, and again on the file as it is when another save came between.
import test from "node:test";
import assert from "node:assert/strict";
import { placeOps, savePlaces } from "../../src/card-drag.js";
import { dash } from "../../src/dash-state.js";

/** glyx.yml's head with one page of `widgets`, their ids as the host assigns them. */
const head = (widgets, page = {}) => ({ rev: 1, config: { pages: [{ name: "Home", widgets, ...page }] }, widgetIds: [widgets.map((w, i) => w.id ?? `auto-${i + 1}`)] });
const at = (id, x, y, w, h) => ({ id, x, y, w, h });
const set = (path, value) => ({ op: "set", path, value });

test("only what changed is written: a card moved writes its x and y, one in place nothing", () => {
  const s = head([{ id: "a", plugin: "p", x: 0, y: 0, cols: 6, rows: 4 }, { id: "b", plugin: "p", x: 6, y: 0, cols: 6, rows: 4 }]);
  assert.deepEqual(placeOps(s, 0, [at("a", 0, 0, 6, 4), at("b", 6, 0, 6, 4)]), []);
  assert.deepEqual(placeOps(s, 0, [at("a", 0, 4, 6, 4), at("b", 6, 0, 6, 4)]), [set("/pages/0/widgets/0/y", 4)]);
  assert.deepEqual(placeOps(s, 0, [at("b", 12, 0, 8, 2)]), [set("/pages/0/widgets/1/x", 12), set("/pages/0/widgets/1/cols", 8), set("/pages/0/widgets/1/rows", 2)]);
});

test("a page that is gone gives null, so nothing is written", () => {
  assert.equal(placeOps(head([]), 3, [at("a", 0, 0, 6, 4)]), null);
  assert.equal(placeOps({ rev: 1, config: {}, widgetIds: [] }, 0, []), null);
});

test("a place given to a widget with no id of its own pins the id; old px sizes go", () => {
  const s = head([{ plugin: "glyx.clock", height: 200, width: "half" }]);
  assert.deepEqual(placeOps(s, 0, [at("auto-1", 0, 0, 6, 4)]), [
    set("/pages/0/widgets/0/x", 0), set("/pages/0/widgets/0/y", 0), set("/pages/0/widgets/0/cols", 6), set("/pages/0/widgets/0/rows", 4),
    { op: "remove", path: "/pages/0/widgets/0/height" }, { op: "remove", path: "/pages/0/widgets/0/width" },
    set("/pages/0/widgets/0/id", "auto-1"),
  ]);
});

test("extra fields are set, or removed when false or undefined, only when they differ", () => {
  const s = head([{ id: "a", plugin: "p", x: 0, y: 0, cols: 6, rows: 4, fixed: true }, { id: "b", plugin: "p", x: 6, y: 0, cols: 6, rows: 4 }]);
  const places = [at("a", 0, 0, 6, 4), at("b", 6, 0, 6, 4)];
  assert.deepEqual(placeOps(s, 0, places, { a: { fixed: true }, b: { fixed: true } }), [set("/pages/0/widgets/1/fixed", true)]);
  assert.deepEqual(placeOps(s, 0, places, { a: { fixed: undefined }, b: { fixed: false } }), [{ op: "remove", path: "/pages/0/widgets/0/fixed" }]);
});

test("the cards of a stack take the place of the one placed first", () => {
  const s = head([{ id: "a", plugin: "p", stack: "s", x: 0, y: 0, cols: 6, rows: 4 }, { id: "b", plugin: "p", stack: "s", x: 0, y: 0, cols: 6, rows: 4 }, { id: "c", plugin: "p", x: 6, y: 0, cols: 6, rows: 4 }]);
  assert.deepEqual(placeOps(s, 0, [at("a", 12, 2, 6, 4), at("c", 6, 0, 6, 4)], {}, undefined, [["a", "b"]]), [
    set("/pages/0/widgets/0/x", 12), set("/pages/0/widgets/0/y", 2), set("/pages/0/widgets/1/x", 12), set("/pages/0/widgets/1/y", 2),
  ]);
});

test("on a page that fits the screen an Auto widget gets only its place; a Fixed one, and the one resized, their size too", () => {
  const s = () => head([{ id: "auto", plugin: "p", x: 0, y: 0 }, { id: "fixed", plugin: "p", x: 6, y: 0, cols: 6, rows: 8, fixed: true }, { id: "mine", plugin: "p", x: 12, y: 0 }], { mode: "fit" });
  assert.deepEqual(placeOps(s(), 0, [at("auto", 0, 2, 6, 3), at("fixed", 6, 0, 6, 4), at("mine", 12, 0, 8, 5)], { mine: { fixed: true } }), [
    set("/pages/0/widgets/0/y", 2),
    set("/pages/0/widgets/1/rows", 4),
    set("/pages/0/widgets/2/cols", 8), set("/pages/0/widgets/2/rows", 5), set("/pages/0/widgets/2/fixed", true),
  ]);
});

test("the page's mode changes in the same write; made Dynamic, every size is written", () => {
  const fit = () => head([{ id: "a", plugin: "p", x: 0, y: 0 }], { mode: "fit" });
  assert.deepEqual(placeOps(fit(), 0, [at("a", 0, 0, 6, 4)], {}, "dynamic"), [
    set("/pages/0/widgets/0/cols", 6), set("/pages/0/widgets/0/rows", 4), { op: "remove", path: "/pages/0/mode" },
  ]);
  assert.deepEqual(placeOps(fit(), 0, [at("a", 0, 0, 6, 4)], {}, "fit"), [], "it fits the screen already");
  const dynamic = head([{ id: "a", plugin: "p", x: 0, y: 0, cols: 6, rows: 4 }]);
  assert.deepEqual(placeOps(dynamic, 0, [at("a", 0, 0, 6, 4)], {}, "fit"), [set("/pages/0/mode", "fit")]);
});

test("savePlaces: a card let go just after another save is written on the file as it is then", async () => {
  // glyx.yml at revision 2 by the time the drag is saved against revision 1: the widget moved
  // down a place in its page's list meanwhile.
  const files = [
    head([{ id: "a", plugin: "p", x: 0, y: 0, cols: 6, rows: 4 }]),
    { ...head([{ id: "new", plugin: "p", x: 6, y: 0, cols: 6, rows: 4 }, { id: "a", plugin: "p", x: 0, y: 0, cols: 6, rows: 4 }]), rev: 2 },
  ];
  const rec = { invoked: [], applied: [], notes: [] };
  globalThis.window = { __TAURI__: { core: { invoke: async (cmd, args) => {
    rec.invoked.push(cmd);
    if (cmd === "settings_head") return files[Math.min(files.length - 1, rec.invoked.filter((c) => c === "settings_head").length - 1)];
    if (cmd === "settings_apply" && args.rev !== 2) throw { code: "CONFLICT", message: "changed" };
    rec.applied.push(args);
  } } } };
  globalThis.document = { getElementById: () => null };
  dash.stacks.length = 0;
  assert.equal(await savePlaces(0, [at("a", 0, 4, 6, 4)]), true);
  assert.deepEqual(rec.invoked, ["settings_head", "settings_apply", "settings_head", "settings_apply"]);
  assert.deepEqual(rec.applied, [{ rev: 2, ops: [set("/pages/0/widgets/1/y", 4)], dropComments: null, quick: false }]);
  // Nothing moved: no write at all.
  rec.invoked.length = 0;
  assert.equal(await savePlaces(0, [at("a", 0, 0, 6, 4)]), true);
  assert.deepEqual(rec.invoked, ["settings_head"]);
  delete globalThis.window;
  delete globalThis.document;
});
