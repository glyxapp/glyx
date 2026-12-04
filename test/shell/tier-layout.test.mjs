// node --test test/shell/tier-layout.test.mjs
// ✦ Smart layout as layout-edit.js runs it: tierLayout, then fillGaps to a larger shape, then
// fillGaps within the classes of the shapes.
import test from "node:test";
import assert from "node:assert/strict";
import { tierLayout, fillGaps } from "../../src/smart-layout.js";

const prof = (rows) => () => ({ full: rows, parts: [], list: null });
const BOOKMARKS = [[3, 4], [6, 2], [12, 2], [24, 2], [6, 4], [6, 8], [12, 4], [12, 8], [24, 4]];
const TV = [[6, 4], [12, 8], [12, 16]];
const widget = (id, shapes, x, p = 1) => ({ id, x, y: 0, w: 12, h: 8, p, minW: Math.min(...shapes.map((s) => s[0])), maxW: 24, fillW: 24, prefW: 6, profile: prof(6), shapes, minH: Math.min(...shapes.map((s) => s[1])), maxH: Math.max(...shapes.map((s) => s[1])) });
const box = (shapes) => ({ max: [Math.max(...shapes.map((s) => s[0])), Math.max(...shapes.map((s) => s[1]))], shapes });

async function smart(items, rows = 16, opts = {}) {
  const laid = await tierLayout(items, { rows, screens: 4, floor: 1, ...opts });
  const limits = items.map((it) => box(it.shapes));
  const grown = fillGaps(laid.places, laid.rows, limits);
  return { laid, out: fillGaps(grown, laid.rows, limits.map((l) => ({ ...l, loose: true }))) };
}
const at = (out, id) => out.find((p) => p.id === id);

test("a widget with no medium shape takes its smallest larger one: TV 12×8, not 6×4", async () => {
  const { laid } = await smart([widget("Bookmarks", BOOKMARKS, 0), widget("TV", TV, 12)]);
  const tv = at(laid.places, "TV");
  assert.deepEqual([tv.w, tv.h], [12, 8]);
});

test("Bookmarks and TV: TV keeps a shape it has, never a 6-cell column", async () => {
  const { out } = await smart([widget("Bookmarks", BOOKMARKS, 0), widget("TV", TV, 12)]);
  const tv = at(out, "TV");
  assert.ok(TV.some(([w, h]) => w === tv.w && h === tv.h), `TV is ${tv.w}×${tv.h}`);
  assert.equal(tv.w, 12);
});

test("loose growth stays in the width and height class of a shape", () => {
  // TV alone at 6×4 with the whole page free: narrow × short is its only class at width 6.
  const out = fillGaps([{ id: "TV", x: 18, y: 0, w: 6, h: 4 }, { id: "B", x: 0, y: 0, w: 18, h: 8 }], 16, [{ ...box(TV), loose: true }, { max: [24, 8] }]);
  const tv = at(out, "TV");
  assert.deepEqual([tv.w, tv.h], [6, 7]);
});

test("loose growth of a widget without shapes is free, as before", () => {
  const out = fillGaps([{ id: "A", x: 0, y: 0, w: 6, h: 4 }], 16, [{ max: [24, 16], loose: true }]);
  assert.deepEqual([out[0].w, out[0].h], [24, 16]);
});

test("the medium stand-in yields when the page has no room for it", async () => {
  // Seven medium bookmarks (more important) and a TV on one Fit screen: 7 × 48 + 96 cells is
  // more than 24 × 16, so TV goes down to small.
  const items = [0, 1, 2, 3, 4, 5, 6].map((i) => widget(`B${i}`, BOOKMARKS, i, 2)).concat(widget("TV", TV, 7));
  const laid = await tierLayout(items, { rows: 16, screens: 1, floor: 3 });
  const tv = at(laid.places, "TV");
  assert.deepEqual([tv.w, tv.h], [6, 4]);
});
