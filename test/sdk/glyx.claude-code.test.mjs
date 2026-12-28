// node --test test/sdk/glyx.claude-code.test.mjs
// Claude Code (plugins/glyx.claude-code) and Mic & camera (plugins/glyx.mic-camera): what their
// pill shows, what the smart pill goes by, and the notifications each reading brings. Each page
// runs in a bare VM with a host that records its widget.
import test from "node:test";
// Loose asserts: values made inside the VM have its prototypes, which strict ones compare.
import assert from "node:assert";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { hostHelpers } from "../support/host-helpers.mjs";

const NOW = 1_800_000_000_000;
const at = (ago) => NOW / 1000 - ago;
class FixedDate extends Date {
  static now() { return NOW; }
}

function load(id) {
  const node = () => ({
    dataset: {}, children: [], textContent: "", hidden: false, addEventListener() {}, setAttribute() {}, append() {},
    toggleAttribute(k, on) { this[k] = on; }, querySelector: () => node(),
    replaceChildren(...c) { this.children = c; },
  });
  const els = {}, notes = [], updates = {};
  let def;
  const win = {
    console, Date: FixedDate, Promise,
    document: { getElementById: (x) => (els[x] ??= node()), createElement: node },
    host: {
      t: (s) => s.en, widget: (d) => ((def = d), {}), notify: (...a) => notes.push(a), refresh() {}, setStatus() {},
      actions: { on() {}, update: (k, v) => (updates[k] = v) },
      claudeSessions: {}, capture: {},
    },
  };
  win.window = win;
  vm.createContext(hostHelpers(win));
  vm.runInContext(readFileSync(new URL(`../../plugins/${id}/main.js`, import.meta.url), "utf8"), win);
  return { def, els, notes, updates };
}

const session = (id, state, ago) => ({ id, project: id, state, at: at(ago) });
const read = (...sessions) => ({ on: true, sessions });

test("the session that waits for the user comes first, in the card and the pill", () => {
  const p = load("glyx.claude-code");
  const data = read(session("a", "working", 5), session("b", "done", 9), session("c", "question", 60));
  const g = p.def.glance({ data, now: new Date(NOW) });
  assert.deepEqual([g.text, g.level, g.stage, g.sub], ["!", "warn", "alert", "Has a question\nc · 2 more"]);
  p.def.render({ data, now: new Date(NOW) });
  assert.deepEqual(p.els.list.children.map((li) => li.dataset.s), ["question", "working", "done"]);
  assert.equal(p.els.setup.hidden, true);
  assert.deepEqual([p.updates.on.hidden, p.updates.off.hidden], [true, false]);
});

test("the smart pill gets work under way, and lets go of what is over", () => {
  const p = load("glyx.claude-code");
  const stage = (...s) => p.def.glance({ data: read(...s), now: new Date(NOW) }).stage;
  assert.equal(stage(session("a", "working", 5)), "now");
  assert.equal(stage(session("a", "done", 5)), "soon");
  assert.equal(stage(session("a", "done", 3600)), "idle");
  assert.equal(stage(session("a", "failed", 5)), "alert");
  assert.equal(stage(session("a", "failed", 3600)), "idle");
  assert.equal(stage(), "idle");
  assert.equal(p.def.glance({ data: { on: false, sessions: [] }, now: new Date(NOW) }).stage, "idle");
});

test("a notification when it becomes the user's turn, once", () => {
  const p = load("glyx.claude-code");
  const feed = (prev, data, config = {}, runner = true) => (p.def.onData({ prev, data, config, runner }), p.notes.splice(0).map(([title]) => title));
  const working = read(session("a", "working", 100));
  const asks = read(session("a", "permission", 1));
  assert.deepEqual(feed(null, asks), [], "the first reading is not news");
  assert.deepEqual(feed(working, asks), ["a: Asks for permission"]);
  assert.deepEqual(feed(asks, asks), []);
  assert.deepEqual(feed(working, asks, { notifyAsk: false }), []);
  assert.deepEqual(feed(working, asks, {}, false), [], "another page of the widget says nothing");
  assert.deepEqual(feed(read(), read(session("b", "question", 600))), [], "asked long ago");
});

test("done is said after a minute of work, always or never, as the option says", () => {
  const feed = (config, began) => {
    const p = load("glyx.claude-code");
    const working = read(session("a", "working", began));
    p.def.onData({ prev: read(), data: working, config, runner: true });
    p.def.onData({ prev: working, data: read(session("a", "done", 0)), config, runner: true });
    return p.notes;
  };
  assert.deepEqual(feed({}, 180), [["a: Done", "Worked for 3 min."]]);
  assert.deepEqual(feed({}, 10), []);
  assert.deepEqual(feed({ notifyDone: "always" }, 10), [["a: Done", ""]]);
  assert.deepEqual(feed({ notifyDone: "never" }, 180), []);
});

test("mic & camera: a pill only while one is in use, and a notice when one begins", () => {
  const p = load("glyx.mic-camera");
  const off = { microphone: [], camera: [] };
  const call = { microphone: ["Zoom"], camera: ["Zoom"] };
  assert.equal(p.def.glance({ data: off }), null);
  const g = p.def.glance({ data: call });
  assert.deepEqual([g.emoji, g.sub, g.stage], ["📷", "Mic: Zoom\nCamera: Zoom", "now"]);
  p.def.onData({ prev: off, data: call, config: {}, runner: true });
  assert.deepEqual(p.notes, [], "off by default");
  p.def.onData({ prev: off, data: call, config: { notify: true }, runner: true });
  assert.deepEqual(p.notes.map(([t]) => t), ["Zoom is using the microphone", "Zoom is using the camera"]);
  p.notes.length = 0;
  p.def.onData({ prev: call, data: call, config: { notify: true }, runner: true });
  assert.deepEqual(p.notes, []);
});
