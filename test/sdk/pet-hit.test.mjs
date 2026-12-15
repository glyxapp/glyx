// node --test test/sdk/pet-hit.test.mjs
// How a pet's page answers the host's probe (glyx-sdk.js overPet): what covers the whole page is
// the stage, not the pet, so a canvas over it that cannot be read (pictures taint it, the
// package's own too in the sandboxed frame) never holds the pointer over the whole screen; the
// page's own areas (host.pet.hit) decide where they are given; and areas that move away from under
// a pointer that rests let it through at once.
import test from "node:test";
import assert from "node:assert";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const SDK = readFileSync(new URL("../../sdk/glyx-sdk.js", import.meta.url), "utf8");
const W = 800;
const H = 600;

/** A pet's page running the SDK; `at(x, y)` is the element there (document.elementFromPoint). */
async function petPage(at) {
  const posts = [];
  const winListeners = {};
  const el = () => ({ dataset: {}, style: { setProperty() {}, removeProperty() {} }, toggleAttribute() {}, setAttribute() {}, removeAttribute() {} });
  class HTMLCanvasElement {}
  const doc = {
    visibilityState: "visible", documentElement: el(), body: el(), querySelectorAll: () => [],
    addEventListener() {},
    elementFromPoint: (x, y) => at(x, y),
  };
  const win = {
    Element: class Element {}, Node: class Node {}, HTMLCanvasElement,
    console: { ...console, error() {} }, navigator: { language: "en" }, AbortController, document: doc,
    innerWidth: W, innerHeight: H,
    addEventListener: (t, cb) => (winListeners[t] ||= []).push(cb),
    setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, requestAnimationFrame: () => 0,
  };
  win.window = win;
  win.parent = { postMessage: (m) => posts.push(JSON.parse(JSON.stringify(m))) };
  vm.createContext(win);
  vm.runInContext(SDK, win);
  const send = (data) => (winListeners.message || []).forEach((cb) => cb({ source: win.parent, data: { glyx: 1, ...data } }));
  send({ event: "context", data: { instance: "@pet", frame: "pet:1", mode: "pet", visible: true } });
  // watchPetPointer starts once the context is in.
  await new Promise((r) => setTimeout(r, 0));
  let seq = 0;
  return {
    host: win.host, posts, HTMLCanvasElement, winListeners,
    /** The page's answer to the host's probe at (x, y). */
    probe(x, y) {
      send({ event: "probe", data: { x, y, seq: ++seq } });
      const m = posts.findLast((p) => p.type === "hit");
      assert.equal(m.seq, seq);
      return m.hit;
    },
    move: (x, y) => (winListeners.pointermove || []).forEach((cb) => cb({ clientX: x, clientY: y })),
  };
}

/** An element over [left, top, right, bottom]. */
const box = (l, t, r, b, extra = {}) => ({ getBoundingClientRect: () => ({ left: l, top: t, right: r, bottom: b, width: r - l, height: b - t }), ...extra });

test("an element over the whole page is the stage, not the pet; a smaller one is the pet", async () => {
  const stage = box(0, 0, W, H);
  const pup = box(300, 400, 420, 560);
  const p = await petPage((x, y) => (x >= 300 && x <= 420 && y >= 400 && y <= 560 ? pup : stage));
  assert.equal(p.probe(100, 100), false, "the page's own background goes through");
  assert.equal(p.probe(350, 500), true);
});

test("a canvas over the whole page counts by its pixels, and as clear where it cannot be read", async () => {
  let tainted = false;
  let alpha = 0;
  let canvas = null;
  const p = await petPage(() => canvas);
  const make = (l, t, r, b) => Object.assign(Object.create(p.HTMLCanvasElement.prototype), box(l, t, r, b), {
    width: (r - l) * 2, height: (b - t) * 2,
    getContext: () => ({ getImageData: () => { if (tainted) throw new Error("SecurityError"); return { data: [0, 0, 0, alpha] }; } }),
  });
  canvas = make(0, 0, W, H);
  assert.equal(p.probe(10, 10), false, "clear pixel");
  alpha = 255;
  assert.equal(p.probe(10, 10), true, "drawn pixel");
  // Its sprite sheets drawn on it: getImageData throws. It used to be the pet everywhere, and
  // the desktop's pet window took the pointer over the whole screen.
  tainted = true;
  assert.equal(p.probe(10, 10), false, "an unreadable canvas over the stage holds nothing");
  canvas = make(200, 200, 320, 320);
  assert.equal(p.probe(250, 250), true, "a smaller unreadable canvas is the pet where it is");
});

test("host.pet.hit's areas decide where they are given, before what is drawn", async () => {
  const p = await petPage(() => box(300, 400, 420, 560));
  p.host.pet.hit([{ x: 10, y: 20, w: 30, h: 40 }]);
  assert.deepStrictEqual(p.posts.findLast((m) => m.type === "rects").rects, [{ x: 10, y: 20, w: 30, h: 40 }]);
  assert.equal(p.probe(25, 50), true);
  assert.equal(p.probe(350, 500), false, "outside its areas, even on an element");
  p.host.pet.hit([]);
  assert.equal(p.probe(25, 50), false, "no areas: nothing takes the pointer");
});

test("areas that move from under a pointer that rests let it through at once", async () => {
  const p = await petPage(() => null);
  p.host.pet.hit([{ x: 100, y: 100, w: 50, h: 50 }]);
  assert.equal(p.probe(120, 120), true);
  const before = p.posts.length;
  p.host.pet.hit([{ x: 104, y: 100, w: 50, h: 50 }]);
  assert.ok(!p.posts.slice(before).some((m) => m.type === "hit"), "still under the pointer: nothing to say");
  p.host.pet.hit([{ x: 300, y: 100, w: 50, h: 50 }]);
  assert.deepStrictEqual(p.posts.at(-1), { glyx: 1, type: "hit", hit: false }, "gone from under it: the host lets it through");
  // Once said, the next move of the areas says nothing again.
  p.host.pet.hit([{ x: 310, y: 100, w: 50, h: 50 }]);
  assert.equal(p.posts.at(-1).type, "rects");
  // A move while the page has the pointer counts as where it rests.
  p.probe(320, 120);
  p.move(330, 130);
  p.host.pet.hit([{ x: 500, y: 100, w: 50, h: 50 }]);
  assert.deepStrictEqual(p.posts.at(-1), { glyx: 1, type: "hit", hit: false });
});
