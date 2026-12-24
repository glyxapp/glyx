// node --test test/shell/title-bar.test.mjs
// The title bar (src/title-bar.js): its logo, back to the first page; out of the way: F11 and Shift+F11, pressed in the shell or told
// by the host (a card's or an app's page had the keys), and where what lies under the bar starts.
import test from "node:test";
import assert from "node:assert/strict";
import { fakeDom } from "../support/dom.mjs";

let drawnAt = null;
const dom = fakeDom({ layout: (n) => (n.className === "titlebar" && drawnAt != null ? { top: drawnAt } : {}) });
dom.install();
const { document } = dom;
const bar = dom.el("div", { class: "titlebar", "data-tauri-drag-region": "", box: { top: 0, height: 44 } });
const use = dom.el("use");
const logo = dom.el("button", { id: "btnHome" });
const dashEl = dom.el("main", { id: "dash" });
const btnFull = dom.el("button", { id: "btnFull" }, dom.el("svg", {}, use));
const winctl = dom.el("div", { class: "winctl" }, btnFull);
bar.append(winctl);
document.body.append(dom.el("div", { id: "win" }, bar, logo, dashEl));
const heard = {};
let full = false;
globalThis.window = Object.assign(dom.window, { __TAURI__: {
  core: { invoke: async (cmd, { action }) => (assert.deepEqual([cmd, action], ["window_action", "fullscreen"]), (full = !full) ? "on" : "off") },
  event: { listen: async (name, f) => ((heard[name] = f), () => {}) },
} });
let dragged = 0;
window.__TAURI__.window = { getCurrentWindow: () => ({ startDragging: () => dragged++ }) };
let resized = 0;
globalThis.dispatchEvent = (e) => (e.type === "resize" && resized++, true);

const { underTitleBar } = await import("../../src/dom.js");
const { dash, board } = await import("../../src/dash-state.js");
const { watchTitleBar, placeButtons, toggleFullscreen } = await import("../../src/title-bar.js");
board.toggleFullscreen = toggleFullscreen;
const saved = [];
let themed = 0;
board.applyTheme = () => themed++;
dash.layout = { window: { mode: "normal", autoHideTitle: false }, pages: [] };
let toDash = 0;
const menu = watchTitleBar({ dashboard: () => toDash++, save: (on) => saved.push(on) });
const told = async (shift) => (heard["glyx:bar-key"]({ payload: shift }), await new Promise((r) => setTimeout(r, 5)));

test("what lies under the bar starts at its bottom as laid out, also while it is drawn out of the window", () => {
  assert.equal(underTitleBar(), "44px");
  drawnAt = -56;
  assert.equal(bar.getBoundingClientRect().bottom, -12);
  assert.equal(underTitleBar(), "44px");
  drawnAt = null;
});

test("F11 told by the host: full, max and back to the window, an open app told its new size each time", async () => {
  const is = (c) => document.body.classList.contains(c);
  resized = 0;
  await told(false);
  assert.deepEqual([is("fullscreen"), is("fullmax"), full], [true, false, true]);
  assert.equal(use.getAttribute("href"), "#win-back");
  // F11 hides the bar in full screen: Auto-hide the title bar is not switched there.
  await told(true);
  assert.deepEqual(saved, []);
  await told(false);
  assert.deepEqual([is("fullscreen"), is("fullmax"), full], [true, true, true]);
  await told(false);
  assert.deepEqual([is("fullscreen"), is("fullmax"), full], [false, false, false]);
  assert.equal(use.getAttribute("href"), "#win-full");
  assert.equal(resized, 3);
});

test("⤡, as Esc, goes from max straight back to the window", async () => {
  await told(false);
  await told(false);
  await board.toggleFullscreen();
  assert.ok(!document.body.matches(".fullscreen") && !document.body.matches(".fullmax"));
});

test("the window's own buttons are out of the bar while Auto-hide the title bar hides it, the focus kept; in it in full screen and the tray popup", async () => {
  const is = document.body.classList;
  btnFull.focus();
  is.add("title-auto");
  placeButtons();
  assert.equal(winctl.parentNode, bar.parentNode);
  assert.equal(document.activeElement, btnFull);
  await told(false);
  assert.equal(winctl.parentNode, bar);
  await board.toggleFullscreen();
  assert.equal(winctl.parentNode, bar.parentNode);
  is.add("mode-tray");
  placeButtons();
  assert.equal(winctl.parentNode, bar);
  is.remove("mode-tray", "title-auto");
  placeButtons();
  assert.equal(winctl.parentNode, bar);
  assert.equal(document.activeElement, btnFull);
});

test("the window's buttons keep the bar down when reached while it is, until left or pressed; not when it is hidden or they are in it", () => {
  const was = globalThis.getComputedStyle;
  let opacity = "1";
  globalThis.getComputedStyle = () => ({ opacity });
  const held = () => winctl.classList.contains("bar-held");
  try {
    winctl.fire("pointerenter", {});
    assert.equal(held(), false, "in the bar");
    document.body.classList.add("title-auto");
    placeButtons();
    winctl.fire("pointerenter", {});
    assert.equal(held(), true);
    winctl.fire("pointerleave", {});
    assert.equal(held(), false);
    opacity = "0";
    winctl.fire("pointerenter", {});
    assert.equal(held(), false, "the bar hidden");
    opacity = "0.4";
    winctl.fire("pointerenter", {});
    assert.equal(held(), true, "on its way out");
    winctl.fire("click", {});
    assert.equal(held(), false);
    winctl.fire("pointerenter", {});
    document.body.classList.remove("title-auto");
    placeButtons();
    assert.equal(held(), false, "back in the bar");
  } finally {
    globalThis.getComputedStyle = was;
    document.body.classList.remove("title-auto");
    placeButtons();
  }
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

test("the logo: the first page of the profile shown, in front of a mini app; nothing while the layout is edited", () => {
  const shown = [];
  board.showPage = (i) => (shown.push(i), (dash.pageIndex = i));
  dash.layout.profiles = [{ id: "home", name: "Home" }, { id: "work", name: "Work" }];
  dash.layout.pages = [{ name: "A", profile: "home" }, { name: "B", profile: "work" }, { name: "C", profile: "work" }];
  dash.pageIndex = 2;
  dashEl.scrollTop = 300;
  document.body.classList.add("editing");
  logo.click();
  assert.deepEqual([shown, toDash], [[], 0]);
  document.body.classList.remove("editing");
  logo.click();
  assert.deepEqual([shown, toDash, dashEl.scrollTop], [[1], 1, 0]);
  // There already: the app steps behind, and the page is not drawn again.
  logo.click();
  assert.deepEqual([shown, toDash], [[1], 2]);
});

test("the logo held and moved moves the window; a click's small shake does not", () => {
  const at = (x, buttons = 1) => ({ button: 0, buttons, clientX: x, clientY: 10 });
  logo.fire("pointerdown", at(10));
  logo.fire("pointermove", at(12));
  assert.equal(dragged, 0);
  logo.fire("pointermove", at(20));
  logo.fire("pointermove", at(40));
  assert.equal(dragged, 1);
  logo.fire("pointerdown", at(10));
  logo.fire("pointermove", at(40, 0));
  assert.equal(dragged, 1);
});

test("in full screen neither the bar nor the logo moves the window, which would bring the taskbar over it", async () => {
  const at = (x) => ({ button: 0, buttons: 1, clientX: x, clientY: 10 });
  const was = dragged;
  await board.toggleFullscreen();
  assert.equal(bar.getAttribute("data-tauri-drag-region"), "false");
  logo.fire("pointerdown", at(10));
  logo.fire("pointermove", at(40));
  assert.equal(dragged, was);
  await board.toggleFullscreen();
  assert.equal(bar.getAttribute("data-tauri-drag-region"), "true");
  logo.fire("pointerdown", at(10));
  logo.fire("pointermove", at(40));
  assert.equal(dragged, was + 1);
});
