// node --test test/shell/frame-registry.test.mjs
// One registry of every plugin frame (src/frame-registry.js): what reaches every page of a plugin
// reaches each kind, parked cards included where they need it; a frame is found by its window;
// the main window hidden or shown is told to every frame; and what all frames send alike (calls,
// item menus, the watchdog's pong) is handled once.
import test from "node:test";
import assert from "node:assert/strict";
import { addFrame, frameOf, framesOf, tell, tellFrame, common, windowSeen, setWindowSeen, allFrames } from "../../src/frame-registry.js";

/** A frame of `kind` for widget `id` of `plugin`; `got` is what it was posted. */
function frame(kind, id, plugin, { ready = true, parked = false, frameId = `${kind}:${id}`, el = null } = {}) {
  const win = {};
  const f = {
    kind, w: { id, cfg: { plugin } }, got: [], seenTold: 0, isReady: ready,
    win: () => win, post: (m) => f.got.push(m), ready: () => f.isReady, frame: () => frameId,
    parked: () => parked, seen: () => !parked, el: () => el, seenChanged: () => f.seenTold++,
  };
  f.remove = addFrame(f);
  return f;
}

test("a plugin's pushes reach every kind of frame of it; parked cards only when asked; never one not ready", () => {
  const card = frame("card", "todo-1", "glyx.todo");
  const parked = frame("card", "todo-2", "glyx.todo", { parked: true });
  const panel = frame("panel", "todo-1", "glyx.todo");
  const screen = frame("screen", "@app:glyx.todo", "glyx.todo");
  const loading = frame("headless", "todo-3", "glyx.todo", { ready: false });
  const other = frame("card", "notes-1", "glyx.notes");
  const all = [card, parked, panel, screen, loading, other];
  try {
    tell("glyx.todo", { event: "state" });
    assert.deepEqual(all.map((f) => f.got.length), [1, 1, 1, 1, 0, 0]);
    tell("glyx.todo", { event: "source" }, { parked: false });
    assert.deepEqual(all.map((f) => f.got.length), [2, 1, 2, 2, 0, 0]);
    // A widget's own: its pages only; and the page that wrote is left out when it says so.
    tell("glyx.todo", { event: "alarm" }, { instance: "todo-1", except: panel });
    assert.deepEqual(all.map((f) => f.got.length), [3, 1, 2, 2, 0, 0]);
    // By kind (a resume to the panel, screens and companion), any plugin for null.
    tell(null, { event: "refresh" }, { kinds: ["panel", "screen", "companion"] });
    assert.deepEqual(all.map((f) => f.got.length), [3, 1, 3, 3, 0, 0]);
    assert.deepEqual([...framesOf("glyx.notes")], [other]);
  } finally {
    all.forEach((f) => f.remove());
  }
  assert.equal(allFrames().length, 0);
});

test("a source key due goes to its page only, and never to a parked card", () => {
  const a = frame("card", "w1", "p", { frameId: "card:1" });
  const b = frame("card", "w1", "p", { frameId: "card:2", parked: true });
  const c = frame("panel", "w1", "p", { frameId: "panel:3" });
  try {
    tellFrame("panel:3", { event: "refresh" });
    tellFrame("card:2", { event: "refresh" });
    tellFrame(null, { event: "refresh" });
    assert.deepEqual([a.got.length, b.got.length, c.got.length], [0, 0, 1]);
  } finally {
    [a, b, c].forEach((f) => f.remove());
  }
});

test("a frame is found by its window, and is gone once taken out", () => {
  const f = frame("companion", "@companion", "glyx.assistant");
  assert.equal(frameOf(f.win()), f);
  assert.equal(frameOf({}), null);
  assert.equal(frameOf(null), null);
  f.remove();
  assert.equal(frameOf(f.win()), null);
});

test("the main window hidden or shown is told to every frame, once per change", () => {
  const f = frame("card", "c", "p");
  try {
    assert.equal(windowSeen(), true);
    setWindowSeen(false);
    setWindowSeen(false);
    assert.equal(windowSeen(), false);
    setWindowSeen(true);
    assert.equal(f.seenTold, 2);
  } finally {
    f.remove();
  }
});

test("calls, item menus and pongs are handled alike for every frame", () => {
  const answered = [];
  const menus = [];
  const pongs = [];
  const el = { tag: "iframe" };
  const f = frame("panel", "w", "p", { el });
  f.answer = (m, reply) => (answered.push(m.method), reply({ id: m.id, ok: true }));
  f.menu = (m, at) => menus.push([m.item, at]);
  const dog = { pong: (fr, m) => pongs.push([fr, m.seq]) };
  try {
    assert.equal(common(f, { glyx: 1, id: 1, method: "storage.get" }, dog), true);
    assert.deepEqual(answered, ["storage.get"]);
    assert.deepEqual(f.got, [{ id: 1, ok: true }]);
    assert.equal(common(f, { glyx: 1, type: "itemMenu", item: "a" }, dog), true);
    assert.deepEqual(menus, [["a", el]]);
    assert.equal(common(f, { glyx: 1, type: "pong", seq: "p1" }, dog), true);
    assert.deepEqual(pongs, [[f, "p1"]]);
    assert.equal(common(f, { glyx: 1, type: "status" }, dog), false);
    // Where no item menu is drawn (a screen's window), nothing happens, and nothing breaks.
    const win = frame("screen", "w", "p");
    win.menu = () => assert.fail("no menu in a window of its own");
    common(win, { glyx: 1, type: "itemMenu", item: "a" });
    win.remove();
  } finally {
    f.remove();
  }
});

test("a call's reply reaches the page that asked, never one loaded since", async () => {
  // The SDK numbers its calls from 1 on every load: the old page's answer to its call 5 would
  // settle the new page's call 5.
  let page = "card:1";
  let answer;
  const got = [];
  const f = { kind: "card", w: { id: "w", cfg: { plugin: "p" } }, win: () => null, ready: () => true, frame: () => page, post: (m) => got.push([page, m]), answer: (m, reply) => (answer = reply) };
  common(f, { glyx: 1, id: 5, method: "fetch" });
  page = "card:2";
  answer({ id: 5, ok: true, result: "old" });
  assert.deepEqual(got, [], "the reloaded page does not hear it");
  common(f, { glyx: 1, id: 5, method: "fetch" });
  answer({ id: 5, ok: true, result: "new" });
  assert.deepEqual(got, [["card:2", { id: 5, ok: true, result: "new" }]]);
});
