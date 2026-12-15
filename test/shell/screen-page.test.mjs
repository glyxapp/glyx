// node --test test/shell/screen-page.test.mjs
// A mini app's screen shown in Glyx, in place of the dashboard (src/screen.js pageTransport): its
// error line says what its page reported, and it closes on its page's own closePanel also when
// its widget has no card on the page shown (src/extensions.js openApp gives it a stand-in).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fakeDom } from "../support/dom.mjs";

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const later = (ms) => new Promise((r) => setTimeout(r, ms));

const invoke = async () => null;
const dom = fakeDom();
dom.install();
const win = dom.el("div", { id: "win" }, dom.el("div", { class: "titlebar", box: { top: 0, height: 44 } }), dom.el("div", { id: "appTabs" }));
dom.document.body.append(win);
const createElement = dom.document.createElement;
dom.document.createElement = (tag) => {
  const n = createElement(tag);
  if (tag !== "iframe") return n;
  const page = { told: [], postMessage: (msg) => page.told.push(msg) };
  n.page = page;
  Object.defineProperty(n, "contentWindow", { get: () => (n.isConnected ? page : null) });
  return n;
};
globalThis.window = Object.assign(dom.window, { __TAURI__: { core: { invoke }, event: { listen: async () => () => {}, emitTo: async () => {} } } });

const { LEAVE_MS } = await import("../../src/frame-session.js");
const { callAnswerer } = await import("../../src/frame-calls.js");
const { openScreen, runningScreens } = await import("../../src/screen.js");

const calls = callAnswerer({
  invoke, ask: async () => true, toast: async () => false, videoCall: async () => null,
  saveOptions: async () => true, afterCall: (w, m, result) => result,
});
/** A page's message arriving at the main window, a turn later as a real one does. */
const say = (page, data) => new Promise((r) => setTimeout(() => (dom.window.fire("message", { source: page, data: { glyx: 1, ...data } }), r()), 2));
const app = { name: "Notes", src: "plugin://glyx.notes/screen.html", surfaces: ["page", "window"], route: "all" };

test("a page screen's error line says what its page reported, worded by the dashboard for its widget", async () => {
  const w = { id: "notes-1", cfg: { title: "Notes", plugin: "glyx.notes", app } };
  const worded = [];
  const env = {
    vars: () => ({}), variant: () => null, runner: () => false, live: (x) => x, result() {},
    answer: (f, m, reply) => calls.answer(f, m, reply),
    errorText: (x, message, code) => (worded.push([x.id, code]), code === "QUOTA_EXCEEDED" ? `The storage of ${x.cfg.title} is full.` : message),
  };
  assert.equal(await openScreen(w, "page", env), "page");
  const box = win.querySelector(".wscreen");
  const err = box.querySelector(".wp-err");
  const page = win.querySelectorAll(".wscreen iframe").at(-1).page;
  await say(page, { type: "ready" });
  assert.equal(err.hidden, true);
  await say(page, { type: "status", status: "error", message: "No network" });
  assert.equal(err.hidden, false);
  assert.equal(err.textContent, "No network");
  // The dashboard words it for the screen's widget (a full store names it).
  await say(page, { type: "status", status: "error", message: "full", code: "QUOTA_EXCEEDED" });
  assert.equal(err.textContent, "The storage of Notes is full.");
  assert.deepEqual(worded, [["notes-1", null], ["notes-1", "QUOTA_EXCEEDED"]]);
  await say(page, { type: "status", status: "ok" });
  assert.equal(err.hidden, true);
  assert.equal(err.textContent, "");
  await say(page, { type: "closePanel" });
  assert.deepEqual(runningScreens(), []);
  await later(LEAVE_MS + 30);
});

test("a screen of an app with no card on the page closes on its page's own closePanel", async () => {
  // The stand-in extensions.js openApp opens it with: the app's config, and no frame of a card.
  const w = { id: "@app:glyx.notes", cfg: { style: {}, title: "Notes", plugin: "glyx.notes", app }, frame: null };
  // The dashboard's side, as main.js panelEnv has it: the result goes to the card's page, when there is one.
  const main = read("src/main.js");
  assert.match(main, /result: \(w, data\) => live\(w\)\.iframe && post\(live\(w\), \{ event: "panelResult", data \}\),/);
  const told = [];
  const post = (x, msg) => x.iframe.contentWindow.postMessage(msg);
  const env = {
    vars: () => ({}), variant: () => null, runner: () => false, live: (x) => x, errorText: (x, message) => message,
    answer: (f, m, reply) => calls.answer(f, m, reply),
    result: (x, data) => x.iframe && post(x, (told.push(data), { event: "panelResult", data })),
  };
  assert.equal(await openScreen(w, "page", env), "page");
  const page = win.querySelectorAll(".wscreen iframe").at(-1).page;
  await say(page, { type: "ready" });
  assert.deepEqual(runningScreens(), [{ plugin: "glyx.notes", surface: "page", shown: true }]);
  await say(page, { type: "closePanel", result: { saved: true } });
  assert.deepEqual(runningScreens(), [], "closed, with nobody to hand its result to");
  assert.deepEqual(told, []);
  await later(LEAVE_MS + 30);
});
