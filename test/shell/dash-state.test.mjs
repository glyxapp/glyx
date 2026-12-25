// node --test test/shell/dash-state.test.mjs
// What dash-state.js reads off the dashboard's state: which widgets share a place (a stack), a
// widget's look with the drawer's draft on it, its limits, and which card of a stack shows.
import test from "node:test";
import assert from "node:assert/strict";
import { CELLS, MIN_COLS, MIN_ROWS, MAX_ROWS } from "../../src/grid.js";
import { dash, board, stackGroups, lookOf, limitsOf, widgetOf, shownInStack } from "../../src/dash-state.js";

test("neighbours with the same stack name take one place; a name alone, or apart, does not", () => {
  const w = (id, stack) => ({ id, ...(stack ? { stack } : {}) });
  const groups = stackGroups([w("a"), w("b", "s"), w("c", "s"), w("d", "t"), w("e", "s"), w("f", "s"), w("g")]);
  assert.deepEqual(groups.map((g) => [g.members.map((m) => m.id).join("+"), g.key]), [
    ["a", null], ["b+c", "stack:b,c"], ["d", null], ["e+f", "stack:e,f"], ["g", null],
  ]);
  assert.deepEqual(stackGroups([]), []);
  // The key names its members, so a stack that gains a card starts at its first one again.
  assert.equal(stackGroups([w("a", "s"), w("b", "s"), w("c", "s")])[0].key, "stack:a,b,c");
});

test("a widget's look is its saved settings with the drawer's draft over them, style by style", () => {
  const w = { cfg: { variant: "day", rows: 4, style: { accent: "#f00", density: "compact" } }, draft: { rows: 8, style: { accent: "#0f0" } } };
  assert.deepEqual(lookOf(w), { variant: "day", rows: 8, style: { accent: "#0f0", density: "compact" } });
  assert.deepEqual(lookOf({ cfg: { rows: 4, style: {} }, draft: null }), { rows: 4, style: {} });
});

test("a widget's limits are its manifest's, else the grid's", () => {
  assert.deepEqual(limitsOf({ cfg: {} }), { min: [MIN_COLS, MIN_ROWS], max: [CELLS, MAX_ROWS], shapes: [], adaptive: false, cap: null });
  assert.deepEqual(limitsOf({ cfg: { minSize: [6, 4], maxSize: [12, 8], shapes: [[6, 4]], adaptive: true, defaultSize: [6, 5] } }),
    { min: [6, 4], max: [12, 8], shapes: [[6, 4]], adaptive: true, cap: 5 });
});

test("a card is its widget's while it is the one on the page; of a stack, the card on top shows", () => {
  const el = (id) => ({ dataset: { id } });
  const [a, b, old] = [el("a"), el("b"), el("a")];
  dash.byId.set("a", { id: "a", el: a });
  assert.equal(widgetOf(a).id, "a");
  assert.equal(widgetOf(old), null, "a card that started over is not the widget's any more");
  assert.equal(widgetOf(b), null);
  const st = { els: [a, b], at: 1 };
  dash.stackByEl.set(a, st).set(b, st);
  assert.equal(shownInStack(a), false);
  assert.equal(shownInStack(b), true);
  assert.equal(shownInStack(old), true, "a card of no stack always shows");
  dash.byId.clear();
  dash.stackByEl.clear();
});

test("the state starts empty, and the dashboard's own functions are slots main.js fills", () => {
  assert.equal(dash.layout, null);
  assert.equal(dash.pageIndex, 0);
  assert.equal(dash.focusId, null);
  assert.deepEqual(Object.keys(board).sort(), ["applyLook", "applyTheme", "editLayout", "preview", "relayout", "showPage", "smartPage", "tellContext", "toggleFullscreen"]);
});
