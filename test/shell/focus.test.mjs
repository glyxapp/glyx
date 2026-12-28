// node --test test/shell/focus.test.mjs
// Focus (focus.js): the window shrinks around one card, which keeps its size and hears it is
// focused; leaving puts the window back as it was; a card gone from the page while focused leaves
// too. Over a fake page and a fake window of Tauri's.
import test from "node:test";
import assert from "node:assert/strict";
import { fakeDom } from "../support/dom.mjs";
import { GAP } from "../../src/grid.js";

const dom = fakeDom({ width: 1000, height: 700 });
dom.install();
const { document, el } = dom;
// The dashboard takes the window but for a 40 px title bar.
const dashEl = el("main", { id: "dash", box: { left: 0, top: 40, width: 1000, height: 660 } });
Object.defineProperties(dashEl, { clientWidth: { get: () => dashEl.box.width }, clientHeight: { get: () => dashEl.box.height } });
document.body.append(dashEl);

/** Tauri's window: what was asked of it, in order. */
const calls = [];
const win = {
  innerSize: async () => ({ width: 1000, height: 700 }),
  outerPosition: async () => ({ x: 100, y: 50 }),
  isMaximized: async () => false,
  scaleFactor: async () => 1,
};
for (const name of ["setAlwaysOnTop", "setShadow", "setMinSize", "setSize", "setPosition", "unmaximize", "maximize", "startDragging"]) win[name] = async (...a) => void calls.push([name, ...a]);
class LogicalSize { constructor(w, h) { Object.assign(this, { w, h }); } }
class PhysicalPosition { constructor(x, y) { Object.assign(this, { x, y }); } }
const invoked = [];
globalThis.window = { __TAURI__: { window: { getCurrentWindow: () => win }, dpi: { LogicalSize, PhysicalPosition }, core: { invoke: async (cmd, args) => void invoked.push([cmd, args]) } } };

const { dash, board } = await import("../../src/dash-state.js");
const { toggleFocus, enterFocus, leaveFocus, refocus, watchFocusDrag, fillScreen, fills } = await import("../../src/focus.js");

const told = [];
Object.assign(board, { tellContext: (w) => told.push([w.id, dash.focusId]), applyTheme: () => told.push("theme"), relayout: () => told.push("relayout"), toggleFullscreen: async () => told.push("fullscreen") });
dash.layout = { window: { mode: "normal" } };

function card(id, box) {
  const node = el("section", { class: "widget", "data-id": id, box }, el("div", { class: "w-head" }, el("button", { class: "w-focus" }), el("button", { class: "w-ontop" })));
  dashEl.append(node);
  const w = { id, el: node };
  dash.byId.set(id, w);
  return w;
}
const reset = () => (calls.length = invoked.length = told.length = 0);

test("entering focus: the card keeps its px size, the page hides the rest, the window shrinks to it and stays on top", async () => {
  const w = card("clock-1", { left: 300, top: 140, width: 320, height: 180 });
  reset();
  await enterFocus("clock-1");
  assert.equal(dash.focusId, "clock-1");
  assert.equal(w.el.style.width, "320px");
  assert.equal(w.el.style.height, "180px");
  assert.ok(w.el.classList.contains("focused") && dashEl.classList.contains("focusing") && document.body.classList.contains("focus-mode"));
  assert.deepEqual(told, [["clock-1", "clock-1"]], "the card hears it is focused");
  assert.equal(w.el.querySelector(".w-ontop").getAttribute("aria-pressed"), "true");
  // The card and a gap around it, plus what the window has beside the dashboard (the title bar).
  const size = new LogicalSize(320 + 2 * GAP, 180 + 2 * GAP + 40);
  assert.deepEqual(calls, [
    ["setAlwaysOnTop", true],
    ["setMinSize", new LogicalSize(Math.min(360, size.w), Math.min(300, size.h))],
    ["setSize", size],
    ["setPosition", new PhysicalPosition(100, 50)],
  ]);
  // A second widget cannot be focused over it.
  await enterFocus("other");
  assert.equal(dash.focusId, "clock-1");
});

test("leaving focus: the window's mode, least size, size and place come back, and the page is laid out again", async () => {
  reset();
  await toggleFocus("clock-1");
  const w = dash.byId.get("clock-1");
  assert.equal(dash.focusId, null);
  assert.equal(dash.appliedBackdrop, null, "the theme asks the host for the backdrop again");
  assert.deepEqual(invoked, [["window_action", { action: "reapply-mode" }]]);
  assert.deepEqual(told, [["clock-1", null], "theme", "relayout"]);
  assert.ok(!w.el.classList.contains("focused") && !dashEl.classList.contains("focusing") && !document.body.classList.contains("focus-mode"));
  assert.equal(w.el.style.width, "");
  assert.deepEqual(calls, [["setShadow", true], ["setMinSize", new LogicalSize(360, 300)], ["setSize", { width: 1000, height: 700 }], ["setPosition", { x: 100, y: 50 }]]);
  // Not focused: leaving does nothing.
  reset();
  await leaveFocus();
  assert.deepEqual([calls, invoked, told], [[], [], []]);
});

test("a bare focus has no backdrop and no shadow; a full-screen window comes back first", async () => {
  const w = card("pet-1", { left: 0, top: 40, width: 200, height: 200 });
  w.el.classList.add("focus-bare");
  document.body.classList.add("fullscreen");
  reset();
  await enterFocus("pet-1");
  assert.equal(told[0], "fullscreen");
  assert.ok(document.body.classList.contains("focus-bare"));
  assert.equal(dash.appliedBackdrop, "backdrop:none:dark");
  assert.deepEqual(invoked, [["window_action", { action: "backdrop:none:dark" }]]);
  assert.ok(calls.some(([name, on]) => name === "setShadow" && on === false));
  await leaveFocus();
  assert.ok(!document.body.classList.contains("focus-bare"));
  document.body.classList.remove("fullscreen");
});

test("the page laid out again while focused: the widget's new card takes the focus over; gone, the window goes back", async () => {
  await enterFocus("clock-1");
  // Its page started over: a new card under the same id.
  dash.byId.get("clock-1").el.remove();
  const fresh = card("clock-1", { left: 300, top: 140, width: 10, height: 10 });
  reset();
  refocus("clock-1");
  assert.ok(fresh.el.classList.contains("focused"));
  assert.equal(fresh.el.style.width, "320px", "at the size the focused card had");
  assert.deepEqual(told, [["clock-1", "clock-1"]]);
  assert.deepEqual(calls, [["setAlwaysOnTop", true]]);
  // The widget left the page (removed in glyx.yml).
  dash.byId.delete("clock-1");
  refocus("clock-1");
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(dash.focusId, null);
});

test("focused, a press on the band around the card or on its title moves the window; a button does not", async () => {
  watchFocusDrag();
  const w = card("notes-1", { left: 0, top: 40, width: 200, height: 100 });
  const press = (target, button = 0) => dashEl.fire("pointerdown", { target, currentTarget: dashEl, button });
  reset();
  press(dashEl);
  assert.deepEqual(calls, [], "not focused: the dashboard's own");
  await enterFocus("notes-1");
  reset();
  press(dashEl);
  press(w.el.querySelector(".w-head"));
  assert.deepEqual(calls.map(([name]) => name), ["startDragging", "startDragging"]);
  reset();
  press(w.el.querySelector(".w-focus"));
  press(dashEl, 2);
  assert.deepEqual(calls, []);
  await leaveFocus();
});

test("left while it is being entered (a slow window, Esc at once): the focus stops, and nothing is left focused", async () => {
  const { inFocus } = await import("../../src/focus.js");
  const w = card("timer-1", { left: 100, top: 100, width: 300, height: 200 });
  const slow = win.innerSize;
  // The window answers late, as on a busy machine: Esc comes before it does.
  let answer;
  win.innerSize = () => new Promise((r) => (answer = () => r({ width: 1000, height: 700 })));
  reset();
  const entered = enterFocus("timer-1");
  assert.equal(inFocus(), true, "Esc meanwhile is for the focus on its way");
  await leaveFocus();
  answer();
  await entered;
  assert.equal(dash.focusId, null);
  assert.ok(!w.el.classList.contains("focused") && !dashEl.classList.contains("focusing") && !document.body.classList.contains("focus-mode"));
  assert.deepEqual([calls, invoked], [[], []], "nothing of the window was changed");
  assert.equal(inFocus(), false);
  // Left after the focus began and before the window shrank: put back, and the shrinking stops.
  win.innerSize = slow;
  // The window takes its time over the first least size it is given (focus's), not the next.
  const setMinSize = win.setMinSize;
  let hold = null;
  win.setMinSize = (...a) => {
    calls.push(["setMinSize", ...a]);
    return hold === null ? new Promise((r) => (hold = r)) : Promise.resolve();
  };
  reset();
  const again = toggleFocus("timer-1");
  for (let i = 0; i < 10 && !hold; i++) await new Promise((r) => setTimeout(r, 0));
  assert.equal(dash.focusId, "timer-1", "focused, and the window being shrunk");
  const left = toggleFocus("timer-1");
  await left;
  hold();
  await again;
  win.setMinSize = setMinSize;
  assert.equal(dash.focusId, null);
  assert.ok(!document.body.classList.contains("focus-mode"));
  // The leave put the size back, and the shrink that was on its way never came after it.
  assert.deepEqual(calls.filter(([n]) => n === "setSize" || n === "setPosition"), [["setSize", { width: 1000, height: 700 }], ["setPosition", { x: 100, y: 50 }]]);
});

test("a widget over the whole screen: the window goes full screen, the card fills it, and both come back", async () => {
  const w = card("scene-1", { left: 0, top: 40, width: 300, height: 200 });
  const was = board.toggleFullscreen;
  board.toggleFullscreen = async () => (told.push("fullscreen"), document.body.classList.toggle("fullscreen"));
  reset();
  await fillScreen("scene-1");
  assert.equal(dash.focusId, "scene-1");
  assert.ok(fills(w) && document.body.classList.contains("focus-full") && w.el.classList.contains("focused"));
  assert.deepEqual(told, ["fullscreen", ["scene-1", "scene-1"]]);
  // Laid out again meanwhile: it still fills the screen, at no size of its own.
  refocus("scene-1");
  assert.ok(!w.el.style.width);
  assert.deepEqual(calls, [], "the window is not shrunk, moved or put on top");
  reset();
  await leaveFocus();
  assert.deepEqual(told, ["fullscreen", ["scene-1", null], "relayout"]);
  assert.ok(!document.body.classList.contains("focus-full") && !document.body.classList.contains("focus-mode") && !w.el.classList.contains("focused") && !fills(w));
  assert.deepEqual([calls, invoked], [[], []]);
  // In full screen already: the window stays so afterwards.
  document.body.classList.add("fullscreen");
  reset();
  await fillScreen("scene-1");
  await leaveFocus();
  assert.ok(!told.includes("fullscreen") && document.body.classList.contains("fullscreen"));
  document.body.classList.remove("fullscreen");
  // Left before the window was there: nothing of it stays.
  reset();
  const going = fillScreen("scene-1");
  await leaveFocus();
  await going;
  assert.equal(dash.focusId, null);
  assert.deepEqual(told, ["fullscreen", "fullscreen"]);
  board.toggleFullscreen = was;
});
