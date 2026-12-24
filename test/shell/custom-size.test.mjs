// node --test test/shell/custom-size.test.mjs
// A size typed in cells × rows (src/custom-size.js), under the size tiles of a widget's settings
// and of Add widget: within the plugin's limits, whole numbers, and none taken while half typed.
import test from "node:test";
import assert from "node:assert/strict";
import { fakeDom } from "../support/dom.mjs";

fakeDom().install();
const { customSize } = await import("../../src/custom-size.js");

const LIMITS = { min: [3, 2], max: [12, 16] };
const make = (limits = LIMITS) => {
  const picks = [];
  const c = customSize({ limits, onPick: (cols, rows) => picks.push(`${cols}×${rows}`) });
  const [w, r] = c.el.querySelectorAll("input");
  const type = (box, v) => ((box.value = v), box.fire("input"));
  return { c, w, r, type, picks, shown: () => `${w.value}×${r.value}` };
};

test("a size the plugin has no tile for is picked as it is typed", () => {
  const { c, w, r, type, picks, shown } = make();
  c.set(6, 8);
  assert.equal(shown(), "6×8");
  type(w, "7");
  type(r, "5");
  assert.deepEqual(picks, ["7×8", "7×5"]);
});

test("a number on its way is no size: 1, then 12", () => {
  const { c, w, type, picks, shown } = make();
  c.set(6, 8);
  type(w, "1");
  assert.deepEqual(picks, []);
  c.set(6, 8); // the dashboard says its size meanwhile
  assert.equal(shown(), "1×8", "what is being typed stays");
  type(w, "12");
  w.fire("change");
  assert.deepEqual(picks, ["12×8"], "once, not again on leaving the box");
});

test("left out of its limits, empty or not whole, it is brought within them", () => {
  const { c, w, r, type, picks, shown } = make();
  c.set(6, 8);
  type(w, "40");
  w.fire("change");
  assert.equal(shown(), "12×8");
  type(r, "0");
  c.commit(); // Enter in Add widget
  assert.equal(shown(), "12×2");
  type(r, "");
  r.fire("change");
  assert.equal(shown(), "12×2", "empty: the size it had");
  type(r, "4.6");
  r.fire("change");
  assert.equal(shown(), "12×5");
  assert.deepEqual(picks, ["12×8", "12×2", "12×5"]);
});

test("nothing typed, nothing picked; a tile's size is not marked as one of the user's own", () => {
  const { c, picks } = make();
  const pair = c.el.querySelector(".f-size-in");
  c.set(7, 5, true);
  assert.ok(pair.classList.contains("on"));
  c.set(6, 4);
  c.commit();
  assert.ok(!pair.classList.contains("on"));
  assert.deepEqual(picks, []);
});

test("a plugin of one size has no such row", () => {
  assert.equal(customSize({ limits: { min: [6, 4], max: [6, 4] }, onPick() {} }), null);
});
