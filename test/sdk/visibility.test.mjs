// node --test test/sdk/visibility.test.mjs
// What glyx-sdk.js does that the shell's watchdog and the hidden window rely on: it answers pings,
// says it answers them when ready, pauses host.onTick while nobody sees the page (host.visible,
// host.onVisibility) but not in a hidden frame, sends the page's uncaught errors to the host (and
// as the card's error before it ever drew), warns once of setInterval, leaves the webview's own
// menu where the host draws no item menu (and where text is typed), asks for the widget's menu on
// a right-click elsewhere on a card, and gives the plugin's apiVersion the shell sends.
import test from "node:test";
import assert from "node:assert";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const SDK = readFileSync(new URL("../../sdk/glyx-sdk.js", import.meta.url), "utf8");

/** A page running the SDK, its timers kept by hand. */
function page() {
  const posts = [];
  const winListeners = {};
  const docListeners = {};
  const timers = new Map();
  let seq = 0;
  const intervals = [];
  const el = () => ({ dataset: {}, style: { setProperty() {}, removeProperty() {} }, toggleAttribute() {} });
  const doc = {
    visibilityState: "visible", documentElement: el(), body: null, querySelectorAll: () => [],
    addEventListener: (t, cb) => (docListeners[t] ||= []).push(cb),
  };
  const win = {
    Element: class Element {}, Node: class Node {},
    console: { ...console, error() {} }, navigator: { language: "en" }, AbortController, document: doc,
    addEventListener: (t, cb) => (winListeners[t] ||= []).push(cb),
    setTimeout: (f, ms) => (timers.set(++seq, { f, ms }), seq),
    clearTimeout: (t) => timers.delete(t),
    setInterval: (f, ms) => (intervals.push(ms), 0),
    requestAnimationFrame: () => 0,
  };
  win.window = win;
  win.parent = { postMessage: (m) => posts.push(JSON.parse(JSON.stringify(m))) };
  vm.createContext(win);
  vm.runInContext(SDK, win);
  const send = (data) => (winListeners.message || []).forEach((cb) => cb({ source: win.parent, data: { glyx: 1, ...data } }));
  return {
    win, host: win.host, posts, timers, intervals, send, docListeners, winListeners,
    context: (data) => send({ event: "context", data: { instance: "w1", frame: "card:1", mode: "card", ...data } }),
    /** Runs the timers set now (once each). */
    run: () => [...timers].forEach(([id, t]) => (timers.delete(id), t.f())),
  };
}

test("a ping is answered with its own seq; ready says the page answers pings", () => {
  const p = page();
  p.send({ event: "ping", data: "p7" });
  assert.deepStrictEqual(p.posts.at(-1), { glyx: 1, type: "pong", seq: "p7" });
  assert.match(SDK, /post\(\{ type: "ready", watchdog: 1 \}\)/);
});

test("host.onTick pauses while the page is not seen, catches up when it is, and runs on in a hidden frame", () => {
  const p = page();
  p.context({ visible: true });
  const ticks = [];
  const seen = [];
  const stopSeen = p.host.onVisibility((v) => seen.push(v));
  p.host.onTick("second", (now) => ticks.push(now));
  assert.equal(p.host.visible, true);
  assert.equal(p.timers.size, 1, "a timer for the next second");
  p.context({ visible: false });
  assert.equal(p.host.visible, false);
  assert.equal(p.timers.size, 0, "no timer while unseen");
  assert.deepStrictEqual(seen, [false]);
  p.context({ visible: true });
  assert.deepStrictEqual(seen, [false, true]);
  assert.equal(ticks.length, 1, "the second it missed, at once");
  assert.equal(p.timers.size, 1);
  stopSeen();
  p.context({ visible: false });
  assert.deepStrictEqual(seen, [false, true], "stopped hearing");
  // A hidden frame is never "visible", and keeps its ticks: it feeds the tray and pills.
  p.context({ visible: false, mode: "headless" });
  assert.equal(p.host.visible, false);
  assert.equal(p.timers.size, 1);
});

test("an uncaught error goes to the host's log, and is the card's error until the page says otherwise", () => {
  const p = page();
  p.winListeners.error[0]({ message: "boom", filename: "http://plugin.localhost/x/main.js", lineno: 3 });
  const log = p.posts.find((m) => m.method === "log");
  assert.deepStrictEqual(log.args, { level: "error", args: ["boom (main.js:3)"] });
  assert.deepStrictEqual(p.posts.find((m) => m.type === "status"), { glyx: 1, type: "status", status: "error", message: "boom (main.js:3)", at: null, stale: false });
  // Once the page said how it is, a later error is logged only.
  p.host.setStatus("ok");
  const before = p.posts.filter((m) => m.type === "status").length;
  p.winListeners.unhandledrejection[0]({ reason: { message: "late" } });
  assert.equal(p.posts.filter((m) => m.type === "status").length, before);
  assert.ok(p.posts.some((m) => m.method === "log" && m.args.args[0] === "Unhandled rejection: late"));
});

test("Chromium's ResizeObserver notice is logged, never the card's error", () => {
  const p = page();
  for (const message of ["ResizeObserver loop completed with undelivered notifications.", "ResizeObserver loop limit exceeded"]) p.winListeners.error[0]({ message });
  assert.equal(p.posts.filter((m) => m.method === "log").length, 2);
  assert.ok(!p.posts.some((m) => m.type === "status"));
  assert.match(SDK, /!readied \|\| Date\.now\(\) - bornAt < 10000/, "after ready, only the first 10 s turn the card red");
});

test("the page's first setInterval is said once in the log; it still runs", () => {
  const p = page();
  p.win.setInterval(() => {}, 200);
  p.win.setInterval(() => {}, 1000);
  assert.deepStrictEqual(p.intervals, [200, 1000]);
  const warns = p.posts.filter((m) => m.method === "log" && m.args.level === "warn");
  assert.equal(warns.length, 1);
  assert.match(warns[0].args.args[0], /^setInterval\(200 ms\) runs on while the widget is hidden/);
});

test("where the host draws no item menu, the webview's own stays; the plugin's apiVersion comes from the context", () => {
  const p = page();
  // A mini app's screen in its window: mode "panel", no item menu.
  p.context({ itemMenu: false, apiVersion: 2, mode: "panel" });
  assert.equal(p.host.pluginApiVersion, 2);
  let prevented = false;
  const item = { closest: (sel) => (sel === "[data-item]" ? item : null), dataset: { item: "a" }, querySelector: () => null };
  const target = Object.assign(Object.create(p.win.Element.prototype), { closest: (sel) => (sel === "[data-item]" ? item : null) });
  for (const cb of p.docListeners.contextmenu || []) cb({ target, preventDefault: () => (prevented = true), clientX: 1, clientY: 1 });
  assert.equal(prevented, false);
  assert.ok(!p.posts.some((m) => m.type === "itemMenu"));
  assert.ok(!p.posts.some((m) => m.type === "cardMenu"));
});

/** A right-click on `target` (closest(sel) answers per selector) on page `p`; whether it was prevented. */
function rightClick(p, closest, extra = {}) {
  let prevented = false;
  const target = Object.assign(Object.create(p.win.Element.prototype), { closest });
  const e = { target, preventDefault: () => (prevented = e.defaultPrevented = true), defaultPrevented: false, clientX: 10.4, clientY: 20.6, ...extra };
  for (const cb of p.docListeners.contextmenu || []) cb(e);
  return prevented;
}

test("a right-click on a card off its items asks for the widget's menu, with the selected text to copy", () => {
  const p = page();
  p.context({});
  p.win.getSelection = () => "  hello  ";
  assert.equal(rightClick(p, () => null), true);
  assert.deepStrictEqual(p.posts.at(-1), { glyx: 1, type: "cardMenu", x: 10, y: 21, copy: "hello" });
  p.win.getSelection = () => "";
  rightClick(p, () => null);
  assert.equal(p.posts.at(-1).copy, null);
});

test("where text is typed, or the page took the right-click, or off a card, no widget menu", () => {
  const p = page();
  p.context({});
  const before = p.posts.length;
  assert.equal(rightClick(p, (sel) => (sel.startsWith("input") ? {} : null)), false);
  assert.equal(rightClick(p, () => null, { defaultPrevented: true }), false);
  for (const mode of ["panel", "companion", "headless"]) {
    p.context({ mode });
    assert.equal(rightClick(p, () => null), false, mode);
  }
  assert.ok(!p.posts.slice(before).some((m) => m.type === "cardMenu"));
});

test("a card's page says where the pointer is only while a companion is drawn over it", () => {
  const p = page();
  p.win.requestAnimationFrame = (f) => (f(), 1);
  const move = (x) => (p.winListeners.pointermove || []).forEach((cb) => cb({ clientX: x, clientY: 5, buttons: 0 }));
  const pointers = () => p.posts.filter((m) => m.type === "pointer").length;
  p.context({});
  move(1);
  assert.equal(pointers(), 0, "no companion: nothing to tell");
  p.context({ companion: true });
  move(2);
  assert.equal(pointers(), 1);
  p.context({ companion: true, mode: "panel" });
  move(3);
  assert.equal(pointers(), 1, "a panel never");
  p.context({ companion: false });
  move(4);
  assert.equal(pointers(), 1);
});
