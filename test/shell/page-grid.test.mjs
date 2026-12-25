// node --test test/shell/page-grid.test.mjs
// A page of 36 or 48 cells across (page-grid.js, grid.js COLS and SHOWN): how it is drawn in a
// window too narrow for it, where a drag lands on it, and that Smart layout uses all of it.
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import * as grid from "../../src/grid.js";
import { fillGaps, placeAll, rowsOf, smartLayout, snapLeft, tierLayout } from "../../src/smart-layout.js";
import { gridChoices, gridOf, otherGrids, overflows, profileNow, reflow, usePageGrid } from "../../src/page-grid.js";

beforeEach(() => grid.setGrid(24));
const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const sound = (places, cols) => places.every((r, i) => r.x >= 0 && r.x + r.w <= cols && places.every((o, j) => i === j || !overlap(r, o)));
const prof = (rows) => () => ({ full: rows, parts: [], list: null });
const SHAPES = [[6, 2], [6, 4], [6, 8], [12, 4], [12, 8]];
const widget = (i, more = {}) => ({ id: `w${i}`, x: (i % 4) * 6, y: Math.floor(i / 4) * 8, w: 6, h: 8, p: 1 + (i % 3), minW: 6, maxW: 12, fillW: 12, prefW: 6, profile: prof(6), shapes: SHAPES, minH: 2, maxH: 8, ...more });

test("a page asks for 24, 36 or 48 cells; anything else is 24", () => {
  assert.deepEqual([undefined, {}, { grid: 36 }, { grid: 48 }, { grid: 30 }].map(gridOf), [24, 24, 36, 48, 24]);
});

test("a window too narrow for the page's cells shows 24, its own kept; narrower still, one track", () => {
  const at = (cells, width, tray) => [usePageGrid({ grid: cells }, width, tray), grid.COLS, grid.SHOWN];
  assert.deepEqual(at(48, 2560), [false, 48, 48]);
  assert.deepEqual(at(48, 1282), [false, 48, 24]);
  assert.deepEqual(at(24, 1282), [false, 24, 24]);
  assert.deepEqual(at(48, 900), [true, 48, 24]);
  assert.deepEqual(at(48, 2560, true), [true, 48, 48]);
});

test("a card on 48 cells of a 2560 px window is as large as on 24 of 1282", () => {
  assert.ok(Math.abs(grid.cellPx(2560, 48) - grid.cellPx(1282, 24)) < 1);
  assert.equal(grid.rowPx(2560, 1390, 48), 29);
  // A screen has as many more rows as cells: 32 of them for 48.
  assert.ok(grid.rowPx(3840, 2110, 48) * 32 + 31 * 14 <= 2110 - 28);
});

test("shown on 24, every card keeps its size and none is over another, in reading order", () => {
  const places = Array.from({ length: 16 }, (_, i) => ({ id: `w${i}`, x: (i % 8) * 6, y: Math.floor(i / 8) * 4, w: 6, h: 4 }));
  const out = reflow(places);
  assert.ok(sound(out, 24));
  assert.deepEqual(out.map((r) => [r.id, r.w, r.h]), places.map((r) => [r.id, r.w, r.h]));
  assert.deepEqual([out[4].x, out[4].y, out[8].y], [0, 4, 8]);
});

test("places past cell 24 are kept on a page of 48, and brought back on one of 24", () => {
  const it = [{ id: "a", x: 40, y: 0, w: 6, h: 4 }];
  assert.equal(placeAll(it, 48)[0].x, 40);
  assert.equal(placeAll(it)[0].x, 18);
  grid.setGrid(48);
  assert.equal(placeAll([...it, { id: "b", x: null, y: null, w: 24, h: 4 }])[1].y, 0, "one with no place goes beside, not below");
});

test("a dragged card snaps to the same lines on 24 cells as ever, and to those of 48", () => {
  const lines = (cells) => (grid.setGrid(cells), [...new Set(Array.from({ length: cells * 4 }, (_, i) => snapLeft(i / 4, 3, [])).filter((r) => r.at != null).map((r) => r.at))].sort((a, b) => a - b));
  assert.deepEqual(lines(24), [0, 6, 8, 12, 16, 18, 21]);
  assert.deepEqual(lines(48), [0, 6, 12, 16, 18, 24, 30, 32, 36, 42, 45]);
  grid.setGrid(48);
  assert.equal(snapLeft(60, 6, []).x, 42);
});

test("Smart layout of a few widgets on 48 cells finds a layout, with cells left free", async () => {
  for (const n of [1, 2, 3, 5]) {
    const items = Array.from({ length: n }, (_, i) => widget(i));
    const laid = await tierLayout(items, { rows: 32, cols: 48 });
    assert.ok(laid && sound(laid.places, 48), `tiers of ${n}`);
    const out = await smartLayout(items, { cols: 48 });
    assert.ok(out && sound(out, 48), `content of ${n}`);
    assert.ok(out.every((r) => r.h >= 6), "nothing cut for want of rows");
  }
});

test("Smart layout uses the whole of 48 cells, in good time", async () => {
  grid.setGrid(48);
  const items = Array.from({ length: 30 }, (_, i) => widget(i));
  const start = performance.now();
  const laid = await tierLayout(items, { rows: 32 });
  const ms = performance.now() - start;
  assert.ok(sound(laid.places, 48));
  const grown = fillGaps(laid.places, laid.rows, items.map(() => ({ max: [12, 8], shapes: SHAPES })));
  assert.ok(sound(grown, 48) && rowsOf(grown) <= 32);
  assert.ok(Math.max(...grown.map((r) => r.x + r.w)) > 36, "past the first 36 cells");
  console.log(`# 30 widgets on 48 × 32: ${Math.round(ms)} ms`);
});

test("a widget resized on a page of 48 moves only what is in its way; free cells stay free", async () => {
  const items = [widget(0, { x: 0, y: 0, w: 12 }), widget(1, { x: 6, y: 8 }), widget(2, { x: 40, y: 0 })];
  const out = await smartLayout(items, { change: true, changed: "w0", cols: 48 });
  assert.deepEqual(out.map((r) => [r.x, r.y]), [[0, 0], [6, 8], [40, 0]]);
});

test("what a widget needs, measured on 24 cells, in the rows of 48", () => {
  grid.setGrid(48);
  grid.fitRow(2560, 1390);
  const p = profileNow((w) => ({ full: w >= 12 ? 4 : 8, parts: [], list: { items: 4, per: 1 }, short: 4 }), { cell: 92, row: 72 }, 39);
  assert.deepEqual([p(6).full, p(24).full, p(6).list.per, p(6).short], [16, 8, 2, 8]);
});

test("the choices say how large a card is, and which the window has no room for", () => {
  const ok = (w, h) => gridChoices(w, h).map((c) => c.ok);
  assert.deepEqual(ok(1282, 780), [true, false, false]);
  assert.deepEqual(ok(1920, 1030), [true, true, true]);
  assert.deepEqual(gridChoices(2560, 1390).map((c) => c.grid), [24, 36, 48]);
  assert.match(gridChoices(2560, 1390)[2].say, /30\d × 158 px, the design size/);
});

test("the pages on another grid are told, and whether a page has room on fewer cells", () => {
  const pages = [{ name: "a" }, { name: "b", grid: 48 }, { name: "c", grid: 36 }, { name: "d", grid: 48 }];
  assert.deepEqual(otherGrids(pages, 48), { pages: [pages[0], pages[2]], grids: [24, 36] });
  assert.deepEqual(otherGrids([pages[1], pages[3]], 48), { pages: [], grids: [] });
  assert.equal(overflows([{ x: 18, w: 6 }, { x: null, w: 6 }], 24), false);
  assert.equal(overflows([{ x: 19, w: 6 }], 24), true);
});
