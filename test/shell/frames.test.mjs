// node --test test/shell/frames.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { onAppReturn, bootFrame, inOrder, frameClosed } from "../../src/frames.js";

/** A window whose focus is in the page, in one of its frames, or in another app. */
function fakeWindow() {
  const on = { focus: new Set(), blur: new Set() };
  const win = {
    at: "page",
    document: { hasFocus: () => win.at !== "away" },
    addEventListener: (type, f) => on[type].add(f),
    removeEventListener: (type, f) => on[type].delete(f),
    fire: (type) => on[type].forEach((f) => f()),
    listeners: () => on.focus.size + on.blur.size,
  };
  return win;
}

test("onAppReturn: coming back from another app, whichever document gets the focus", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
  const win = fakeWindow();
  let backs = 0;
  const stop = onAppReturn(win, () => backs++);

  // Leaving the app from the page, coming back to it: the window blurs and gets the focus again.
  win.at = "away";
  win.fire("blur");
  t.mock.timers.tick(0);
  win.at = "page";
  win.fire("focus");
  assert.equal(backs, 1);

  // A click in a frame, then on a button: focus never leaves the app.
  win.at = "frame";
  win.fire("blur");
  t.mock.timers.tick(1000);
  win.at = "page";
  win.fire("focus");
  t.mock.timers.tick(1000);
  assert.equal(backs, 1);

  // A click in a frame, then away and back: the window neither blurs nor gets the focus again.
  win.at = "frame";
  win.fire("blur");
  t.mock.timers.tick(500);
  win.at = "away";
  t.mock.timers.tick(500);
  win.at = "frame";
  t.mock.timers.tick(500);
  assert.equal(backs, 2);
  // Then a button: no second reload.
  win.at = "page";
  win.fire("focus");
  t.mock.timers.tick(1000);
  assert.equal(backs, 2);

  stop();
  assert.equal(win.listeners(), 0);
  win.at = "away";
  t.mock.timers.tick(500);
  win.at = "page";
  win.fire("focus");
  t.mock.timers.tick(500);
  assert.equal(backs, 2);
});

test("bootFrame: the config asked ahead answers the page's first call, once, unless glyx.yml was read again", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let reloaded = null;
  const closed = [];
  globalThis.window = { __TAURI__: { event: { listen: (name, cb) => name === "glyx:config" && (reloaded = cb) }, core: { invoke: (cmd, a) => (closed.push(a.frame), Promise.resolve()) } } };
  const asked = [];
  const invoke = (cmd, a) => (asked.push([cmd, a.instanceId, a.method, a.frame]), Promise.resolve({ of: a.instanceId, n: asked.length }));
  const sent = [];
  const send = (what) => () => (sent.push(what), Promise.resolve("asked again"));

  const frame = bootFrame("card", "rss-1", invoke);
  assert.match(frame, /^card:\d+$/);
  assert.deepEqual(asked, [["plugin_call", "rss-1", "config", frame]], "asked as the page would, for its own frame");
  // Another call of the frame does not take it; the first `config` does, and the next asks the host.
  assert.equal(await inOrder(frame, "state.load", send("load")), "asked again");
  assert.deepEqual(await inOrder(frame, "config", send("config")), { of: "rss-1", n: 1 });
  assert.equal(await inOrder(frame, "config", send("config 2")), "asked again");
  assert.deepEqual(sent, ["load", "config 2"]);

  // glyx.yml read again while the page loads: the answer from before is not given.
  const stale = bootFrame("card", "rss-1", invoke);
  reloaded();
  assert.equal(await inOrder(stale, "config", send("after a reload")), "asked again");
  // A frame of another widget, and one that went away before it asked.
  const other = bootFrame("headless", "todo-1", invoke);
  assert.deepEqual(await inOrder(other, "config", send("x")), { of: "todo-1", n: 3 });
  const gone = bootFrame("card", "rss-1", invoke);
  frameClosed(gone);
  assert.equal(await inOrder(gone, "config", send("gone")), "asked again");
  // An answer that is an error is the first call's to hear.
  const failing = bootFrame("card", "nope-1", () => Promise.reject({ code: "BAD_ARGS" }));
  await assert.rejects(inOrder(failing, "config", send("y")), { code: "BAD_ARGS" });
  // A page that never asks leaves nothing behind.
  const never = bootFrame("card", "rss-1", invoke);
  t.mock.timers.tick(60000);
  assert.equal(await inOrder(never, "config", send("late")), "asked again");
  delete globalThis.window;
});
