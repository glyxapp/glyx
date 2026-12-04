// node --test test/sdk/video.test.mjs
// host.video and host.actions.choose in glyx-sdk.js: what a page asks of the shell. The SDK runs
// in a bare VM with just enough of a page around it; the test plays the shell.
import test from "node:test";
// Loose asserts: values made inside the VM have its prototypes, which strict ones compare.
import assert from "node:assert";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const SDK = readFileSync(new URL("../../sdk/glyx-sdk.js", import.meta.url), "utf8");

/** A page running the SDK, 400 × 300 px. `calls` are what it asked the shell, `posts` what it told it. */
function page() {
  const calls = [];
  const posts = [];
  const onMessage = [];
  const onResize = [];
  const observers = [];
  const el = () => ({ dataset: {}, style: { setProperty() {} }, toggleAttribute() {} });
  const win = {
    console,
    innerWidth: 400,
    innerHeight: 300,
    navigator: { language: "en" },
    document: { visibilityState: "visible", documentElement: el(), body: null, addEventListener() {}, querySelectorAll: () => [] },
    addEventListener: (type, cb) => (type === "message" ? onMessage : type === "resize" ? onResize : []).push(cb),
    removeEventListener: (type, cb) => type === "resize" && onResize.splice(onResize.indexOf(cb) >>> 0, 1),
    setTimeout,
    clearTimeout,
    AbortController,
    requestAnimationFrame: (f) => setTimeout(f, 0),
    ResizeObserver: class {
      constructor(cb) {
        this.cb = cb;
        this.on = true;
        observers.push(this);
      }
      observe() {}
      disconnect() {
        this.on = false;
      }
    },
  };
  win.window = win;
  win.parent = {
    postMessage(msg) {
      const m = JSON.parse(JSON.stringify(msg));
      (typeof m.id === "number" ? calls : posts).push(m);
      // The shell answers every call at once.
      if (typeof m.id === "number") queueMicrotask(() => send({ id: m.id, ok: true, result: null }));
    },
  };
  vm.createContext(win);
  vm.runInContext(SDK, win);
  const send = (data) => onMessage.forEach((cb) => cb({ source: win.parent, data: { glyx: 1, ...data } }));
  send({ event: "context", data: { instance: "tv-1", frame: "card:1", mode: "card" } });
  /** Resizes the page and tells whoever watches. */
  const resize = (w, h) => {
    win.innerWidth = w;
    win.innerHeight = h;
    onResize.forEach((cb) => cb());
    observers.filter((o) => o.on).forEach((o) => o.cb([]));
  };
  return { host: win.host, calls, posts, send, resize, observers };
}

/** An element at `r` (px) in the page. */
const box = (r) => ({ isConnected: true, getBoundingClientRect: () => ({ left: r.x, top: r.y, width: r.w, height: r.h }) });

test("video: the features are there", () => {
  const p = page();
  assert.equal(p.host.supports("video"), true);
  assert.equal(p.host.supports("actions.choose"), true);
});

test("video.load: youtube, a video unless a playlist is asked for, the id as a string", async () => {
  const p = page();
  await p.host.video.load({ id: "aqz-KE-bpKQ", volume: 40 });
  await p.host.video.load({ id: "UUSJ4gkVC6NrvII8umztf0Ow", kind: "playlist", muted: true });
  await p.host.video.load({ id: 12345, kind: "channel" });
  const loads = p.calls.filter((c) => c.method === "video.load").map((c) => c.args);
  assert.deepEqual(loads[0], { provider: "youtube", kind: "video", id: "aqz-KE-bpKQ", start: 0, muted: false, volume: 40 });
  assert.deepEqual(loads[1], { provider: "youtube", kind: "playlist", id: "UUSJ4gkVC6NrvII8umztf0Ow", start: 0, muted: true, volume: null });
  // Anything else is a video: the host checks the id's form, and refuses one that is not.
  assert.equal(loads[2].kind, "video");
  assert.equal(loads[2].id, "12345");
});

test("video.screen: the place as fractions of the page, sent again only when it changes", async () => {
  const p = page();
  const r = { x: 40, y: 30, w: 200, h: 150 };
  await p.host.video.screen(box(r), { look: "holo", mono: true, radius: 6 });
  const places = () => p.calls.filter((c) => c.method === "video.place").map((c) => c.args);
  assert.deepEqual(places()[0], { rect: { x: 0.1, y: 0.1, width: 0.5, height: 0.5 }, radius: 6, look: "holo", mono: true, pauseHidden: true, shown: true });
  // The same place again: nothing sent. The page twice as large: the screen's share halves.
  p.resize(400, 300);
  assert.equal(places().length, 1);
  p.resize(800, 600);
  assert.deepEqual(places()[1].rect, { x: 0.05, y: 0.05, width: 0.25, height: 0.25 });
  // A look the host does not know is plain; an element with no size is not shown.
  await p.host.video.screen(box({ x: 0, y: 0, w: 0, h: 0 }), { look: "glitter" });
  assert.equal(places()[2].look, "plain");
  assert.equal(places()[2].shown, false);
  // Paused under another card of its stack unless the page says to play on in the background.
  assert.equal(places()[2].pauseHidden, true);
  await p.host.video.screen(box(r), { pauseHidden: false });
  assert.equal(places()[3].pauseHidden, false);
  // No element: the player is put away, and the old element is no longer watched.
  const watching = p.observers.filter((o) => o.on).length;
  await p.host.video.screen(null);
  assert.deepEqual(places()[4], { rect: null, shown: false });
  assert.equal(p.observers.filter((o) => o.on).length, watching - 1);
});

test("video: commands, the OSD and hide are calls of their own", async () => {
  const p = page();
  await p.host.video.play();
  await p.host.video.volume(35);
  await p.host.video.osd("CH 03", 1500);
  await p.host.video.hide();
  const sent = p.calls.map((c) => [c.method, c.args]);
  assert.deepEqual(sent, [
    ["video.command", { name: "play" }],
    ["video.command", { name: "volume", value: 35 }],
    ["video.osd", { text: "CH 03", ms: 1500 }],
    ["video.hide", null],
  ]);
});

test("video.onState: hears what the host's player does", () => {
  const p = page();
  const heard = [];
  p.host.video.onState((s) => heard.push(s));
  p.send({ event: "video", data: { state: "playing", shown: true, volume: 60 } });
  assert.deepEqual(heard, [{ state: "playing", shown: true, volume: 60 }]);
});

test("actions.choose: tells the shell which value of which action, nothing more", () => {
  const p = page();
  p.host.actions.choose("style", "space");
  p.host.actions.choose("scanlines", false);
  assert.deepEqual(p.posts.filter((m) => m.type === "actionChoose").map(({ id, value }) => [id, value]), [["style", "space"], ["scanlines", false]]);
});
