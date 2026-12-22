// node --test test/shell/title-bar.test.mjs
// The title bar out of the way (src/title-bar.js): F11 and Shift+F11, pressed in the shell or told
// by the host (a card's or an app's page had the keys), and where what lies under the bar starts.
import test from "node:test";
import assert from "node:assert/strict";
import { fakeDom } from "../support/dom.mjs";

let drawnAt = null;
const dom = fakeDom({ layout: (n) => (n.className === "titlebar" && drawnAt != null ? { top: drawnAt } : {}) });
dom.install();
const { document } = dom;
const bar = dom.el("div", { class: "titlebar", box: { top: 0, height: 44 } });
const use = dom.el("use");
document.body.append(dom.el("div", { id: "win" }, bar, dom.el("button", { id: "btnFull" }, dom.el("svg", {}, use))));
const heard = {};
let full = false;
globalThis.window = Object.assign(dom.window, { __TAURI__: {
  core: { invoke: async (cmd, { action }) => (assert.deepEqual([cmd, action], ["window_action", "fullscreen"]), (full = !full) ? "on" : "off") },
  event: { listen: async (name, f) => ((heard[name] = f), () => {}) },
} });
let resized = 0;
globalThis.dispatchEvent = (e) => (e.type === "resize" && resized++, true);

const { underTitleBar } = await import("../../src/dom.js");
const { dash, board } = await import("../../src/dash-state.js");
const { watchTitleBar } = await import("../../src/title-bar.js");
const saved = [];
let themed = 0;
board.applyTheme = () => themed++;
dash.layout = { window: { mode: "normal", autoHideTitle: false }, pages: [] };
const menu = watchTitleBar({ save: (on) => saved.push(on) });
const told = async (shift) => (heard["glyx:bar-key"]({ payload: shift }), await new Promise((r) => setTimeout(r, 5)));

test("what lies under the bar starts at its bottom as laid out, also while it is drawn out of the window", () => {
  assert.equal(underTitleBar(), "44px");
  drawnAt = -56;
  assert.equal(bar.getBoundingClientRect().bottom, -12);
  assert.equal(underTitleBar(), "44px");
  drawnAt = null;
});

test("F11 told by the host: full screen and back, an open app told its new size", async () => {
  resized = 0;
  await told(false);
  assert.ok(document.body.classList.contains("fullscreen"));
  assert.equal(use.getAttribute("href"), "#shrink");
  // Full screen hides the bar anyway: nothing to switch unseen.
  await told(true);
  assert.deepEqual(saved, []);
  await told(false);
  assert.ok(!document.body.classList.contains("fullscreen"));
  assert.equal(resized, 2);
});

test("Shift+F11 hides the title bar and shows it, kept; not in the tray popup nor while the layout is edited", async () => {
  await told(true);
  assert.equal(menu.autoHide(), true);
  await told(true);
  assert.deepEqual(saved, [true, false]);
  assert.equal(themed, 2);
  dash.layout.window.mode = "tray";
  await told(true);
  dash.layout.window.mode = "normal";
  document.body.classList.add("editing");
  await told(true);
  document.body.classList.remove("editing");
  assert.deepEqual(saved, [true, false]);
});
