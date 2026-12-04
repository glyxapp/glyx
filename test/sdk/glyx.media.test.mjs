// node --test test/sdk/glyx.media.test.mjs
// Now playing (plugins/glyx.media): its page runs in a bare VM with a host whose host.media
// answers as svc/media.rs does, `cover` left out when the page's `have` names the cover it holds.
// Checks that the page says what it holds, keeps the cover it was sent, sets each image only when
// it changed (a data URL is decoded again on every set), and holds the second tick only while
// the track plays.
import test from "node:test";
// Loose asserts: values made inside the VM have its prototypes, which strict ones compare.
import assert from "node:assert";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { hostHelpers } from "../support/host-helpers.mjs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

/** An element that takes whatever the page does to it, and counts the images set on it. */
function node() {
  let bg = "";
  const n = {
    sets: 0, dataset: {}, children: [], hidden: false, textContent: "", title: "", disabled: false,
    style: {
      setProperty() {}, removeProperty() {},
      get backgroundImage() { return bg; },
      set backgroundImage(v) { bg = v; n.sets++; },
    },
    classList: { toggle() {}, add() {}, remove() {}, contains: () => false },
    addEventListener() {}, setAttribute() {}, removeAttribute() {}, toggleAttribute() {},
  };
  return n;
}

/** The page loaded with readings to answer in turn; what it asked and what it set. */
function load(readings, config = {}) {
  const els = {};
  const asked = [];
  const ticks = { on: 0, off: 0 };
  let refresh;
  const win = {
    console, Promise, Date, setTimeout: () => 0,
    document: { getElementById: (id) => (els[id] ??= node()), documentElement: node() },
    host: {
      t: (s) => s.en, setHeader() {}, glance() {},
      config: () => Promise.resolve(config),
      onRefresh: (cb) => (refresh = cb),
      onTick: () => (ticks.on++, () => ticks.off++),
      media: Object.assign((opts) => (asked.push(opts), Promise.resolve(readings.shift() ?? null)), { command: () => Promise.resolve(true) }),
    },
  };
  win.window = win;
  vm.createContext(hostHelpers(win));
  vm.runInContext(read("../../plugins/glyx.media/main.js"), win);
  return { els, asked, ticks, refresh: (reason = "timer") => refresh(reason) };
}

const track = (over = {}) => ({ title: "Song", artist: "Band", app: "Spotify", status: "playing", positionMs: 1000, durationMs: 60000, updatedAt: Date.now(), ...over });
const A = "data:image/png;base64,AAAA";
const B = "data:image/png;base64,BBBB";

test("media: the cover is sent once, kept, and set on the card only when it changes", async () => {
  const p = load([
    track({ cover: A, coverKey: "a" }),
    track({ coverKey: "a" }), // the host left it out: the page has it
    track({ coverKey: "a" }),
    track({ cover: B, coverKey: "b" }), // the cover came late, for the same title
    track({ cover: null, coverKey: null }),
  ]);
  await p.refresh("init");
  // A page just loaded holds nothing, so it says nothing and gets the cover.
  assert.equal(p.asked[0], undefined);
  assert.equal(p.els.art.style.backgroundImage, `url("${A}")`);
  assert.equal(p.els.bg.style.backgroundImage, `url("${A}")`);
  const sets = p.els.art.sets;
  await p.refresh();
  await p.refresh();
  assert.deepEqual(p.asked.slice(1), [{ have: "a" }, { have: "a" }]);
  assert.equal(p.els.art.style.backgroundImage, `url("${A}")`);
  assert.equal(p.els.art.sets, sets, "the same cover is not set again");
  await p.refresh();
  assert.deepEqual(p.asked[3], { have: "a" });
  assert.equal(p.els.art.style.backgroundImage, `url("${B}")`);
  await p.refresh();
  assert.deepEqual(p.asked[4], { have: "b" });
  assert.equal(p.els.art.style.backgroundImage, "");
  assert.equal(p.els.bg.style.backgroundImage, "");
});

test("media: the backdrop follows its option at once, without a new cover", async () => {
  const config = { backdrop: true };
  const p = load([track({ cover: A, coverKey: "a" }), track({ coverKey: "a" }), track({ coverKey: "a" })], config);
  await p.refresh("init");
  assert.equal(p.els.bg.style.backgroundImage, `url("${A}")`);
  config.backdrop = false;
  await p.refresh("config");
  assert.equal(p.els.bg.style.backgroundImage, "");
  assert.equal(p.els.art.style.backgroundImage, `url("${A}")`);
  config.backdrop = true;
  await p.refresh("config");
  assert.equal(p.els.bg.style.backgroundImage, `url("${A}")`);
});

test("media: the second tick runs only while the track plays", async () => {
  const p = load([track(), track(), track({ status: "paused" }), null, track()]);
  await p.refresh("init");
  assert.deepEqual([p.ticks.on, p.ticks.off], [1, 0]);
  await p.refresh();
  assert.deepEqual([p.ticks.on, p.ticks.off], [1, 0], "one tick while it plays on");
  await p.refresh();
  assert.deepEqual([p.ticks.on, p.ticks.off], [1, 1], "paused: stopped");
  assert.equal(p.els.prog.hidden, false, "a paused track keeps its bar");
  await p.refresh();
  assert.deepEqual([p.ticks.on, p.ticks.off], [1, 1]);
  assert.equal(p.els.np.hidden, true, "nothing plays: the card says so");
  await p.refresh();
  assert.deepEqual([p.ticks.on, p.ticks.off], [2, 1]);
});
