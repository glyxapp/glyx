// node --test test/shell/watchdog.test.mjs
// The watchdog of plugin pages (src/watchdog.js, DESIGN.md §12): a page that never says it is
// ready fails with a way to load it again, and one that stays silent two rounds in a row while
// another page of its renderer answers is unloaded and marked so (a parked card is let go); a
// renderer where nobody answers is a stall, and nobody is blamed. A page with no pong in its SDK,
// one that went or loaded again mid-round, or a round that came late, is never taken for stuck.
import test from "node:test";
import assert from "node:assert/strict";
import { createWatchdog } from "../../src/watchdog.js";

/** Fake timers the test moves by hand, and a clock. */
function clock() {
  let now = 0;
  let seq = 0;
  const timers = new Map();
  return {
    now: () => now,
    setTimeout: (f, ms) => (timers.set(++seq, { f, at: now + ms }), seq),
    clearTimeout: (t) => timers.delete(t),
    setInterval: (f, ms) => {
      const id = ++seq;
      const run = () => (timers.set(id, { f: () => (run(), f()), at: now + ms }));
      run();
      return id;
    },
    /** Moves the clock by `ms`, running what comes due on the way, in order. */
    advance(ms) {
      const end = now + ms;
      for (;;) {
        const next = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        timers.delete(next[0]);
        now = next[1].at;
        next[1].f();
      }
      now = end;
    },
  };
}

/** A frame of the registry: ready or not, seen or not; what it was told and how it failed. */
function frame({ kind = "card", seen = true, renderer } = {}) {
  const f = { kind, renderer, isReady: false, isSeen: seen, posts: [], failed: [], unloaded: 0 };
  Object.assign(f, {
    ready: () => f.isReady, seen: () => f.isSeen, post: (m) => f.posts.push(m),
    fail: (msg) => f.failed.push(msg), unload: () => f.unloaded++,
  });
  return f;
}

function setup() {
  const c = clock();
  const frames = [];
  const stalls = [];
  const dog = createWatchdog({ frames: () => frames, ...c, onStall: (n) => stalls.push(n) });
  return { c, frames, dog, stalls };
}

/** Frames made ready, answering pings, in the registry. */
function readyFrames(frames, dog, ...list) {
  for (const f of list) {
    frames.push(f);
    dog.loading(f);
    f.isReady = true;
    dog.ready(f, { watchdog: 1 });
  }
  return list;
}

/** One round: pinged, `answering` answer, the check runs. */
function round(c, dog, answering) {
  dog.ping();
  for (const f of answering) if (f.posts.length) dog.pong(f, { seq: f.posts.at(-1).data });
  c.advance(10000);
}

test("a page that is not ready in 15 s fails, one that is ready in time does not", () => {
  const { c, frames, dog } = setup();
  const slow = frame();
  const quick = frame();
  frames.push(slow, quick);
  dog.loading(slow);
  dog.loading(quick);
  c.advance(5000);
  quick.isReady = true;
  dog.ready(quick, { type: "ready", watchdog: 1 });
  c.advance(10001);
  assert.deepEqual(slow.failed, ["did not start in 15 s"]);
  assert.deepEqual(quick.failed, []);
  assert.equal(slow.unloaded, 0, "a page that never started is not unloaded: it may still come");
  // Loaded again, it has its 15 s again; a frame gone meanwhile is not failed.
  dog.loading(slow);
  frames.splice(frames.indexOf(slow), 1);
  c.advance(20000);
  assert.equal(slow.failed.length, 1);
});

test("a ready page silent two rounds in a row while another answers is unloaded and marked; one that answers is left", () => {
  const { c, frames, dog } = setup();
  const [stuck, fine] = readyFrames(frames, dog, frame(), frame());
  dog.ping();
  assert.equal(stuck.posts.length, 1);
  assert.equal(stuck.posts[0].event, "ping");
  dog.pong(fine, { seq: fine.posts[0].data });
  // A pong for another round counts for nothing.
  dog.pong(stuck, { seq: "p0" });
  c.advance(10000);
  assert.equal(stuck.unloaded, 0, "one round missed is not enough");
  // An answer in between starts the count over.
  round(c, dog, [fine, stuck]);
  round(c, dog, [fine]);
  assert.equal(stuck.unloaded, 0);
  round(c, dog, [fine]);
  assert.equal(stuck.unloaded, 1);
  assert.deepEqual(stuck.failed, ["stopped responding, so Glyx stopped it"]);
  assert.ok(dog.dead(stuck));
  assert.equal(fine.unloaded, 0);
  // A dead frame is not pinged again until it loads again.
  const asked = stuck.posts.length;
  dog.ping();
  assert.equal(stuck.posts.length, asked);
  dog.loading(stuck);
  assert.ok(!dog.dead(stuck));
});

test("every ready page whose SDK answers pings is pinged, seen or not (parked, hidden frames)", () => {
  const { frames, dog } = setup();
  const old = frame();
  const unseen = frame({ seen: false });
  const parked = frame({ seen: false });
  const hidden = frame({ kind: "headless", seen: false });
  frames.push(old, unseen, hidden, parked);
  for (const f of frames) {
    f.isReady = true;
    dog.ready(f, f === old ? {} : { watchdog: 1 });
  }
  dog.ping();
  assert.deepEqual(frames.map((f) => f.posts.length), [0, 1, 1, 1]);
  // Not ready yet: not pinged.
  const loading = frame();
  frames.push(loading);
  dog.loading(loading);
  dog.ping();
  assert.equal(loading.posts.length, 0);
});

test("rounds run every 30 s; a round after a sleep, or a check that came late, takes nobody for stuck", () => {
  const { c, frames, dog } = setup();
  const f = frame();
  frames.push(f);
  f.isReady = true;
  dog.ready(f, { watchdog: 1 });
  dog.start();
  c.advance(30000);
  assert.equal(f.posts.length, 1, "pinged on the first round");
  dog.pong(f, { seq: f.posts[0].data });
  c.advance(30000);
  assert.equal(f.posts.length, 2);
  dog.pong(f, { seq: f.posts[1].data });
  c.advance(10000);
  assert.equal(f.unloaded, 0);
  // A check that runs 20 s after its ping (the shell itself was held up, or the computer slept):
  // the page was not the one that was late, so nothing is unloaded.
  let t = 0;
  const g = frame();
  frames.push(g);
  const late = createWatchdog({ frames: () => frames, setTimeout: (fn) => (fn(), 0), clearTimeout() {}, setInterval() {}, now: () => (t += 20000) });
  late.ready(f, { watchdog: 1 });
  late.ready(g, { watchdog: 1 });
  g.isReady = true;
  for (let i = 0; i < 3; i++) {
    late.ping();
    late.pong(g, { seq: g.posts.at(-1).data });
  }
  assert.equal(f.unloaded, 0);
  assert.ok(!late.dead(f));
});

test("when every page asked stays silent, the shared renderer is held up: nobody is stopped, onStall is told", () => {
  const { c, frames, dog, stalls } = setup();
  const pages = readyFrames(frames, dog, frame(), frame(), frame());
  dog.ping();
  c.advance(10000);
  assert.deepEqual(pages.map((f) => f.unloaded), [0, 0, 0]);
  assert.deepEqual(pages.map((f) => f.failed.length), [0, 0, 0]);
  assert.deepEqual(stalls, [1]);
  dog.ping();
  c.advance(10000);
  assert.deepEqual(stalls, [1, 2], "rounds in a row are counted");
  // The loop ended: they answer again, and one that alone stays silent is the one stopped.
  round(c, dog, [pages[0], pages[1]]);
  round(c, dog, [pages[0], pages[1]]);
  assert.deepEqual(pages.map((f) => f.unloaded), [0, 0, 1]);
  assert.deepEqual(stalls, [1, 2]);
});

test("a page alone in its renderer is never blamed: silent, it is a stall", () => {
  const { c, frames, dog, stalls } = setup();
  const [only] = readyFrames(frames, dog, frame());
  round(c, dog, []);
  round(c, dog, []);
  round(c, dog, []);
  assert.equal(only.unloaded, 0);
  assert.deepEqual(only.failed, []);
  assert.deepEqual(stalls, [1, 2, 3]);
});

test("pages are compared within their renderer: a screen window answering during a main-window stall blames nobody", () => {
  const { c, frames, dog, stalls } = setup();
  const [a, b, hidden] = readyFrames(frames, dog, frame(), frame({ seen: false }), frame({ kind: "headless", seen: false }));
  const [win1, win2] = readyFrames(frames, dog, frame({ kind: "screen", renderer: "screen:s1" }), frame({ kind: "screen", renderer: "screen:s2" }));
  round(c, dog, [win1, win2]);
  round(c, dog, [win1, win2]);
  assert.deepEqual([a, b, hidden, win1, win2].map((f) => f.unloaded), [0, 0, 0, 0, 0]);
  assert.deepEqual(stalls, [1, 2]);
  // A screen window stuck on its own is a stall of its renderer too, never the main window's fault.
  round(c, dog, [a, b, hidden, win2]);
  round(c, dog, [a, b, hidden, win2]);
  assert.deepEqual([a, b, hidden, win1, win2].map((f) => f.unloaded), [0, 0, 0, 0, 0]);
  assert.deepEqual(stalls, [1, 2, 3, 4]);
  // In the main window, the unseen card that loops is the one stopped, not the one seen.
  round(c, dog, [a, hidden, win1, win2]);
  round(c, dog, [a, hidden, win1, win2]);
  assert.deepEqual([a, b, hidden].map((f) => f.unloaded), [0, 1, 0]);
  assert.deepEqual(stalls, [1, 2, 3, 4]);
});

test("a frame that left the registry or loaded again mid-round counts neither as answering nor as silent", () => {
  const { c, frames, dog, stalls } = setup();
  const [left, reloaded, stuck] = readyFrames(frames, dog, frame(), frame(), frame());
  // Only `left` and `reloaded` answer, and neither counts: nobody answered, a stall.
  for (let i = 0; i < 2; i++) {
    dog.ping();
    if (i === 0) dog.pong(left, { seq: left.posts.at(-1).data });
    dog.pong(reloaded, { seq: reloaded.posts.at(-1).data });
    if (i === 0) frames.splice(frames.indexOf(left), 1);
    dog.loading(reloaded);
    c.advance(10000);
    reloaded.isReady = true;
    dog.ready(reloaded, { watchdog: 1 });
  }
  assert.equal(stuck.unloaded, 0);
  assert.equal(left.unloaded + reloaded.unloaded, 0);
  assert.deepEqual(stalls, [1, 2]);
});

test("a parked card blamed is let go from the parking, not marked on a card nobody sees", () => {
  const { c, frames, dog } = setup();
  const [seen, park] = readyFrames(frames, dog, frame(), frame({ seen: false }));
  let dropped = 0;
  park.parked = () => true;
  park.drop = () => dropped++;
  round(c, dog, [seen]);
  round(c, dog, [seen]);
  assert.equal(dropped, 1);
  assert.equal(park.unloaded, 0);
  assert.deepEqual(park.failed, []);
  assert.equal(seen.unloaded, 0);
});

test("a page that did not start in time and is ready after all is put back", () => {
  const { c, frames, dog } = setup();
  const late = frame();
  let recovered = 0;
  late.recover = () => recovered++;
  frames.push(late);
  dog.loading(late);
  c.advance(15001);
  assert.equal(late.failed.length, 1);
  late.isReady = true;
  dog.ready(late, { watchdog: 1 });
  assert.equal(recovered, 1);
  // One that was ready in time is not "put back".
  dog.loading(late);
  dog.ready(late, { watchdog: 1 });
  assert.equal(recovered, 1);
});
