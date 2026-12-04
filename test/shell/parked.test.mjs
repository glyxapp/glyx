// node --test test/shell/parked.test.mjs
// Cards of pages left a moment ago, kept running out of sight (parked.js): which of them go.
import test from "node:test";
import assert from "node:assert/strict";
import { PARK_MS, parkedToDrop, parking } from "../../src/parked.js";

const cfg = (id, extra = {}) => ({ id, src: `http://plugin.localhost/glyx.x/index.html`, variant: null, pluginVersion: "1", ...extra });
const now = 10 * PARK_MS;

test("a parked card goes once its widget is gone, starts over, or runs in a hidden frame", () => {
  const layout = new Map([["a", cfg("a")], ["b", cfg("b", { variant: "big" })], ["c", cfg("c", { hidden: true })], ["e", cfg("e")], ["f", cfg("f", { pluginVersion: "2" })]]);
  const parked = ["a", "b", "c", "d", "e", "f"].map((id) => ({ id, cfg: cfg(id), at: now - 1000 }));
  const out = parkedToDrop(parked, { cfgOf: (id) => layout.get(id) ?? null, wanted: new Set(["e"]), now });
  // a stays; b another variant, c turned off, d gone, e in a hidden frame now, f a new version.
  assert.deepEqual(out.sort(), ["b", "c", "d", "e", "f"]);
});

test("a parked card goes after a while, and the oldest past the most kept", () => {
  const layout = new Map(["a", "b", "c", "d"].map((id) => [id, cfg(id)]));
  const cfgOf = (id) => layout.get(id);
  const parked = [
    { id: "a", cfg: cfg("a"), at: now - PARK_MS - 1 },
    { id: "b", cfg: cfg("b"), at: now - 3000 },
    { id: "c", cfg: cfg("c"), at: now - 1000 },
    { id: "d", cfg: cfg("d"), at: now - 2000 },
  ];
  assert.deepEqual(parkedToDrop(parked, { cfgOf, now }), ["a"]);
  // Two at most: the newest two (c, d) stay.
  assert.deepEqual(parkedToDrop(parked, { cfgOf, now, max: 2 }).sort(), ["a", "b"]);
});

test("a webview that cannot move a frame without reloading it parks nothing", () => {
  const p = parking({}, { hide() {}, drop() {} });
  assert.equal(p.can({ iframe: {} }), false);
  const q = parking({ moveBefore() {} }, { hide() {}, drop() {} });
  assert.equal(q.can({ iframe: {} }), true);
  // A blocked widget's card has no frame to keep.
  assert.equal(q.can({}), false);
});

test("parked cards are kept, taken back, and let go of", () => {
  const moved = [];
  const hidden = [];
  const dropped = [];
  const p = parking({ moveBefore: (el) => moved.push(el) }, { hide: (w) => hidden.push(w.id), drop: (w) => dropped.push(w.id) });
  const a = { id: "a", el: "el-a", iframe: { contentWindow: {} }, cfg: cfg("a") };
  const b = { id: "b", el: "el-b", iframe: { contentWindow: {} }, cfg: cfg("b") };
  p.park(a);
  p.park(b);
  assert.deepEqual(moved, ["el-a", "el-b"]);
  assert.deepEqual(hidden, ["a", "b"]);
  assert.deepEqual(p.entries().map(([id]) => id), ["a", "b"]);
  assert.equal(p.take("a"), a);
  assert.equal(p.has("a"), false);
  assert.equal(p.take("a"), null);
  p.prune({ cfgOf: () => null });
  assert.deepEqual(dropped, ["b"]);
  assert.deepEqual(p.entries(), []);
  // One the watchdog stopped is let go at once; one not parked is nothing.
  p.park(a);
  p.drop("a");
  p.drop("zz");
  assert.deepEqual(dropped, ["b", "a"]);
  assert.equal(p.has("a"), false);
});
