// node --test test/shell/card-resize.test.mjs
// A card's bottom edge on the dashboard (src/card-drag.js dragToResize): a click on it, one that
// shakes by a px, or a right click changes nothing and saves nothing, also for a card that is
// Auto; only a pull makes the size the user's (Fixed).
import test from "node:test";
import assert from "node:assert/strict";
import { fakeDom } from "../support/dom.mjs";

const later = (ms) => new Promise((r) => setTimeout(r, ms));
const dom = fakeDom();
dom.install();
globalThis.requestAnimationFrame ??= (fn) => setTimeout(fn, 0);
const dashEl = dom.el("div", { id: "dash", class: "can-move", box: { width: 1000, height: 600 } });
dashEl.clientWidth = 1000;
dom.document.body.append(dashEl, dom.el("div", { id: "win" }, dom.el("div", { class: "toasts" })));

const invoked = [];
const head = () => ({ rev: 1, config: { pages: [{ name: "Home", widgets: [{ id: "a", plugin: "p", x: 0, y: 0 }] }] }, widgetIds: [["a"]] });
globalThis.window = Object.assign(dom.window, { __TAURI__: { core: { invoke: async (cmd) => (invoked.push(cmd), cmd === "settings_head" ? head() : null) } } });

const { dragToResize } = await import("../../src/card-drag.js");
const { dash, board } = await import("../../src/dash-state.js");
const { ROW, GAP } = await import("../../src/grid.js");

let smart = 0;
Object.assign(board, {
  relayout() {}, tellContext() {}, applyLook() {}, preview() {},
  smartPage: async ({ size }) => (smart++, [{ id: "a", x: 0, y: 0, w: size.cols, h: size.rows }]),
});

/** An Auto card of 6 cells by 4 rows on a page that scrolls, and its bottom edge. */
function card() {
  dash.pageIndex = 0;
  dash.layout = { pages: [{ name: "Home" }] };
  dash.lastPlaces = new Map([["a", { id: "a", x: 0, y: 0, w: 6, h: 4 }]]);
  dash.stacks = [];
  const el = dom.el("div", { class: "widget", "data-id": "a", "data-rows": "4", "data-cells": "6", box: { width: 240, height: 180 } });
  const iframe = dom.el("iframe", { box: { width: 240, height: 150 } });
  const grip = dom.el("div", { class: "w-grip" });
  grip.setPointerCapture = () => {};
  el.append(iframe, grip);
  dashEl.append(el);
  const w = { id: "a", cfg: { id: "a", plugin: "p", title: "A" }, el, iframe, fit: 4, ready: false, draft: null };
  dragToResize(w, grip);
  return { w, grip, el };
}
const reset = () => ((smart = 0), (invoked.length = 0));

test("a click on the edge of an Auto card saves nothing and leaves it Auto", async () => {
  reset();
  const { w, grip, el } = card();
  grip.fire("pointerdown", { button: 0, pointerId: 1, clientX: 100, clientY: 180 });
  assert.ok(el.classList.contains("resizing"));
  grip.fire("pointerup", { pointerId: 1, clientX: 100, clientY: 180 });
  await later(220);
  assert.equal(smart, 0, "Smart layout was not asked for a size nobody gave");
  assert.deepEqual(invoked, [], "nothing was read from or written to glyx.yml");
  assert.equal(w.draft, null);
  assert.ok(!el.classList.contains("resizing"));
  el.remove();
});

test("a click that shakes by a px is still a click", async () => {
  reset();
  const { w, grip, el } = card();
  grip.fire("pointerdown", { button: 0, pointerId: 1, clientX: 100, clientY: 180 });
  grip.fire("pointermove", { pointerId: 1, clientX: 101, clientY: 181 });
  grip.fire("pointerup", { pointerId: 1, clientX: 101, clientY: 181 });
  await later(220);
  assert.equal(smart, 0);
  assert.deepEqual(invoked, []);
  assert.equal(w.draft, null);
  el.remove();
});

test("a right click on the edge starts no pull", () => {
  reset();
  const { grip, el } = card();
  const e = grip.fire("pointerdown", { button: 2, pointerId: 1, clientX: 100, clientY: 180 });
  assert.ok(!el.classList.contains("resizing"));
  assert.notEqual(e.defaultPrevented, true, "the right click is left to whoever has a menu for it");
  el.remove();
});

test("a pull makes the size the user's: the page is laid out for it and glyx.yml is written", async () => {
  reset();
  const { w, grip, el } = card();
  grip.fire("pointerdown", { button: 0, pointerId: 1, clientX: 100, clientY: 180 });
  grip.fire("pointermove", { pointerId: 1, clientX: 100, clientY: 400 });
  assert.equal(w.draft?.fixed, true);
  grip.fire("pointerup", { pointerId: 1, clientX: 100, clientY: 400 });
  await later(260);
  assert.equal(smart, 1);
  assert.ok(invoked.includes("settings_apply"), `it was saved (${invoked.join(", ")})`);
  el.remove();
});

test("held still for 2 s away from the size it lands on, a pull is free, as with Alt", async () => {
  reset();
  const { w, grip, el } = card();
  const px = (rows) => (rows - 4) * (ROW + GAP);
  grip.fire("pointerdown", { button: 0, pointerId: 1, clientX: 100, clientY: 180 });
  grip.fire("pointermove", { pointerId: 1, clientX: 100, clientY: 180 + px(7) });
  assert.equal(w.draft.rows, 8, "it lands on a tier");
  await later(1500);
  grip.fire("pointermove", { pointerId: 1, clientX: 100, clientY: 180 + px(6.8) });
  await later(1000);
  assert.equal(w.draft.rows, 8, "a move starts the time again");
  grip.fire("pointermove", { pointerId: 1, clientX: 101, clientY: 181 + px(6.8) });
  await later(1200);
  assert.equal(w.draft.rows, 7, "a hand that shakes is still; the size is the one it is at");
  grip.fire("pointermove", { pointerId: 1, clientX: 100, clientY: 180 + px(4.5) });
  assert.equal(w.draft.rows, 5, "free for the rest of the pull");
  grip.fire("pointercancel", { pointerId: 1 });
  await later(220);
  el.remove();
});

test("a pull let go before the time is up stays on the size it landed on", async () => {
  reset();
  const { w, grip, el } = card();
  grip.fire("pointerdown", { button: 0, pointerId: 1, clientX: 100, clientY: 180 });
  grip.fire("pointermove", { pointerId: 1, clientX: 100, clientY: 180 + 3 * (ROW + GAP) });
  grip.fire("pointercancel", { pointerId: 1 });
  await later(2200);
  assert.equal(w.draft, null, "the time does not run on after the pull");
  el.remove();
});
