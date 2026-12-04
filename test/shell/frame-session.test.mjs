// node --test test/shell/frame-session.test.mjs
// The lifecycle every kind of plugin frame shares (frame-session.js), over a fake frame: the
// handshake when its page says ready, the context every kind builds on, reload and unload with a
// new frame id, the registry entry, the watchdog's hooks, answers kept from a page loaded since,
// and the way out: a page that goes hears nobody sees it and has its calls answered a moment more.
import test from "node:test";
import assert from "node:assert/strict";

// frames.js tells the host when a frame goes (frame_closed) and asks a config ahead (bootFrame).
const host = [];
// bootFrame forgets an answer nobody asked for after a minute: not waited for here.
const timeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms, ...a) => (ms >= 1000 ? 0 : timeout(fn, ms, ...a));
globalThis.window = { __TAURI__: { core: { invoke: async (cmd, args) => (host.push([cmd, args]), { ok: 1 }) }, event: { listen: () => {} } } };

const { frameSession, baseContext, LEAVE_MS } = await import("../../src/frame-session.js");
const { frameOf, tell, allFrames } = await import("../../src/frame-registry.js");
const { LOCALE, TIME_ZONE } = await import("../../src/host.js");

/** A frame with a page: what was posted to it, the addresses it was given, and a watchdog that notes its calls. */
function fake(over = {}) {
  const rec = { posted: [], loaded: [], dog: [], steps: [] };
  const win = {};
  const dog = { loading: (f) => rec.dog.push(["loading", f.frame()]), ready: (f, m) => rec.dog.push(["ready", m.watchdog ?? null]), forget: () => rec.dog.push(["forget"]), pong: (f, m) => rec.dog.push(["pong", m.seq]) };
  const session = frameSession({
    kind: "panel",
    instance: () => "notes-1",
    apiVersion: () => 3,
    send: (wire) => rec.posted.push(wire),
    load: (src) => rec.loaded.push(src),
    src: (n) => `plugin://glyx.notes/index.html?v=${n}`,
    theme: () => ({ "--accent": "#f00" }),
    context: () => ({ mode: "panel", px: [400, 300] }),
    entry: { w: { id: "notes-1", cfg: { plugin: "glyx.notes" } }, win: () => win, seen: () => true, el: () => null, answer: (m, reply) => rec.steps.push(["call", m.method, reply]) },
    watchdog: dog,
    ...over,
  });
  return { session, rec, win };
}
const events = (rec) => rec.posted.map((p) => p.event ?? `reply ${p.id}`);
/** What the host was told of `frame`: a frame closed in an earlier test goes a moment later, during this one. */
const told = (frame) => host.filter(([, a]) => a?.frame === frame);
/** Once a page on its way out is out (frame-session.js leave). */
const out = () => new Promise((r) => timeout(r, LEAVE_MS + 30));

test("baseContext: what a page with nothing to say of itself is told", () => {
  assert.deepEqual(baseContext({ instance: "a-1", frame: "card:1", apiVersion: 3 }), {
    variant: null, fixed: false, cols: null, rows: null, px: null, inset: null, locale: LOCALE, timeZone: TIME_ZONE,
    mode: "card", instance: "a-1", frame: "card:1", runner: true, visible: true, apiVersion: 3,
  });
  assert.equal(baseContext({ instance: "a-1", frame: "card:1" }).apiVersion, null);
});

test("a new session has a frame id of its kind, is not ready, is in the registry and watched", () => {
  const { session, rec, win } = fake();
  assert.match(session.frame, /^panel:\d+$/);
  assert.equal(session.ready, false);
  assert.equal(frameOf(win), session.entry);
  assert.equal(session.entry.kind, "panel");
  assert.equal(session.entry.frame(), session.frame);
  assert.deepEqual(rec.dog, [["loading", session.frame]]);
  // Not ready: nothing is told yet.
  session.tellContext();
  session.tellTheme();
  assert.deepEqual(rec.posted, []);
  session.close();
});

test("ready: the watchdog hears it, then the page is told its theme, its context, and asked for its first refresh", () => {
  const { session, rec } = fake({ onReady: () => rec.steps.push("onReady") });
  session.hello({ type: "ready", watchdog: 1 });
  assert.equal(session.ready, true);
  assert.deepEqual(rec.dog.at(-1), ["ready", 1]);
  assert.deepEqual(rec.steps, ["onReady"]);
  assert.deepEqual(events(rec), ["theme", "context", "refresh"]);
  assert.ok(rec.posted.every((p) => p.glyx === 1));
  assert.deepEqual(rec.posted[0].data, { "--accent": "#f00" });
  assert.deepEqual(rec.posted[2], { glyx: 1, event: "refresh", data: "init" });
  // The context: the base every kind shares, with the kind's own fields over it.
  assert.deepEqual(rec.posted[1].data, { ...baseContext({ instance: "notes-1", frame: session.frame, apiVersion: 3 }), mode: "panel", px: [400, 300] });
  session.close();
});

test("a kind may greet its own way (a card tells context, then theme), still before the first refresh", () => {
  const order = [];
  const { session, rec } = fake({ greet: () => order.push("greet") });
  session.hello({ type: "ready" });
  assert.deepEqual(order, ["greet"]);
  assert.deepEqual(events(rec), ["refresh"]);
  session.close();
});

test("reload: the host lets go of the old frame, a new frame id, not ready, the address set, the watchdog told", async () => {
  const { session, rec } = fake({ onReload: () => rec.steps.push(`reload while ready=${session.ready}`) });
  session.hello({ type: "ready" });
  const old = session.frame;
  host.length = 0;
  session.reload();
  // The page there is let out first: nothing of the frame changes until it is.
  assert.equal(session.frame, old);
  assert.deepEqual([told(old), rec.loaded, rec.steps], [[], [], []]);
  await out();
  assert.notEqual(session.frame, old);
  assert.deepEqual(told(old), [["frame_closed", { frame: old }]]);
  assert.equal(session.ready, false);
  assert.deepEqual(rec.steps, ["reload while ready=false"]);
  assert.deepEqual(rec.loaded, ["plugin://glyx.notes/index.html?v=1"]);
  assert.deepEqual(rec.dog.at(-1), ["loading", session.frame]);
  // No page said ready since: nothing to let out, loaded again at once.
  session.reload();
  session.reload("plugin://other");
  assert.deepEqual(rec.loaded.slice(1), ["plugin://glyx.notes/index.html?v=2", "plugin://other"]);
  // The registry entry is the same one, and gives the new id.
  assert.equal(session.entry.frame(), session.frame);
  session.close();
});

test("an answer to a call of the page before a reload reaches nobody; one to the page now does", async () => {
  const { session, rec } = fake();
  session.hello({ type: "ready" });
  const late = session.replier();
  session.reload();
  await out();
  session.hello({ type: "ready" });
  rec.posted.length = 0;
  late({ id: 1, ok: true, result: "old" });
  assert.deepEqual(rec.posted, []);
  session.replier()({ id: 1, ok: true, result: "new" });
  assert.deepEqual(rec.posted, [{ glyx: 1, id: 1, ok: true, result: "new" }]);
  session.close();
});

test("what every frame sends alike goes through the registry's common: a call to the kind's answer, a pong to the watchdog", async () => {
  const { session, rec } = fake();
  session.hello({ type: "ready" });
  assert.equal(session.common({ id: 4, method: "storage.get", args: {} }), true);
  assert.equal(rec.steps[0][1], "storage.get");
  // Its reply is guarded as replier's.
  session.reload();
  await out();
  rec.posted.length = 0;
  rec.steps[0][2]({ id: 4, ok: true, result: 1 });
  assert.deepEqual(rec.posted, []);
  assert.equal(session.common({ type: "pong", seq: "p1" }), true);
  assert.deepEqual(rec.dog.at(-1), ["pong", "p1"]);
  assert.equal(session.common({ type: "status", status: "ok" }), false, "the kind's own");
  session.close();
});

test("unload empties the frame and lets the host go of its loads; the entry's unload is the session's", () => {
  const { session, rec } = fake({ onUnload: () => rec.steps.push("onUnload") });
  session.hello({ type: "ready" });
  host.length = 0;
  session.entry.unload();
  assert.equal(session.ready, false);
  assert.deepEqual(told(session.frame), [["frame_closed", { frame: session.frame }]]);
  assert.deepEqual(rec.loaded, ["about:blank"]);
  assert.deepEqual(rec.steps, ["onUnload"]);
  session.close();
});

test("close: out of the registry and the watchdog, the host told; twice is once", () => {
  const { session, rec, win } = fake();
  const before = allFrames().length;
  host.length = 0;
  session.close();
  session.close();
  assert.equal(frameOf(win), null);
  assert.equal(allFrames().length, before - 1);
  assert.deepEqual(told(session.frame), [["frame_closed", { frame: session.frame }]]);
  assert.deepEqual(rec.dog.filter(([what]) => what === "forget").length, 1);
});

test("the plugin's pushes reach a ready session through the registry; the window shown or hidden tells its context again", () => {
  let seen = true;
  const { session, rec } = fake({ context: () => ({ mode: "panel", visible: seen }) });
  tell("glyx.notes", { event: "state", data: 1 });
  assert.deepEqual(rec.posted, [], "not ready: not told");
  session.hello({ type: "ready" });
  rec.posted.length = 0;
  tell("glyx.notes", { event: "state", data: 1 });
  assert.deepEqual(rec.posted, [{ glyx: 1, event: "state", data: 1 }]);
  seen = false;
  session.entry.seenChanged();
  assert.equal(rec.posted.at(-1).data.visible, false);
  session.close();
});

test("the entry keeps the kind's getters: `w` is the widget as it is now", () => {
  let live = { id: "notes-1", cfg: { plugin: "glyx.notes", title: "Notes" } };
  const { session } = fake({ entry: { get w() { return live; }, win: () => null, seen: () => true } });
  assert.equal(session.entry.w.cfg.title, "Notes");
  live = { id: "notes-1", cfg: { plugin: "glyx.notes", title: "Notes 2" } };
  assert.equal(session.entry.w.cfg.title, "Notes 2");
  session.close();
});

test("a frame in no registry (a lab card) is not watched, takes no pushes, and has no common", async () => {
  const { session, rec } = fake({ kind: "lab", entry: null });
  assert.match(session.frame, /^lab:\d+$/);
  assert.equal(session.entry, null);
  session.hello({ type: "ready" });
  assert.deepEqual(events(rec), ["theme", "context", "refresh"]);
  assert.deepEqual(rec.dog, []);
  rec.posted.length = 0;
  tell("glyx.notes", { event: "state", data: 1 });
  assert.deepEqual(rec.posted, []);
  assert.equal(session.common({ id: 1, method: "config" }), false);
  session.reload();
  await out();
  assert.equal(rec.loaded.length, 1);
  session.close();
});

test("a context is told again only when it changed, when asked so (a card's); nobody sees it is always news", () => {
  let px = [400, 300];
  const { session, rec } = fake({ context: () => ({ mode: "card", px }) });
  session.tellContext(true);
  assert.deepEqual(rec.posted, [], "not ready");
  session.hello({ type: "ready" });
  rec.posted.length = 0;
  session.tellContext(true);
  assert.deepEqual(rec.posted, [], "what the page was told at ready");
  session.tellContext();
  assert.equal(rec.posted.length, 1, "told whatever it heard before, when not asked otherwise");
  px = [500, 300];
  session.tellContext(true);
  assert.deepEqual(rec.posted.at(-1).data.px, [500, 300]);
  // Whoever posted it: a kind that posts a context of its own (screen.js) is heard here too.
  session.post({ event: "context", data: { ...session.context(), px: [1, 1] } });
  session.tellContext(true);
  assert.deepEqual(rec.posted.at(-1).data.px, [500, 300]);
  // Unseen: its context as last told, but for `visible`; then its real one is news again.
  rec.posted.length = 0;
  session.unseen();
  assert.deepEqual(rec.posted, [{ glyx: 1, event: "context", data: { ...session.context(), visible: false } }]);
  session.tellContext(true);
  assert.equal(rec.posted.at(-1).data.visible, true);
  session.close();
});

test("a frame that closes: its page hears nobody sees it and its calls are answered a moment more, then it goes", async () => {
  const { session, rec, win } = fake();
  session.hello({ type: "ready" });
  rec.posted.length = 0;
  host.length = 0;
  let removed = 0;
  session.close(() => removed++);
  // At once: told, and no more of what a running page gets; still there to answer.
  assert.deepEqual(rec.posted.map((p) => [p.event, p.data.visible]), [["context", false]]);
  assert.deepEqual([session.leaving, session.ready, removed], [true, false, 0]);
  assert.equal(frameOf(win), session.entry, "still found by its page's messages");
  assert.deepEqual(told(session.frame), [], "its loads are let go of when it is gone, not before");
  tell("glyx.notes", { event: "state", data: 1 });
  session.tellContext();
  assert.equal(rec.posted.length, 1, "no push, no context");
  // What its page does on hearing so: a write it held back is its kind's to answer, with a reply.
  const flush = { glyx: 1, id: 9, method: "state.set", args: { name: "text", value: "last keys" } };
  assert.equal(session.takes(flush), true);
  assert.equal(session.common(flush), true);
  assert.equal(rec.steps.at(-1)[1], "state.set");
  rec.steps.at(-1)[2]({ id: 9, ok: true, result: null });
  assert.deepEqual(rec.posted.at(-1), { glyx: 1, id: 9, ok: true, result: null });
  // What it would show, or ask of its frame, is nobody's now; the watchdog's pong still counts.
  for (const m of [{ type: "status", status: "error" }, { type: "closePanel" }, { type: "ready" }, { type: "itemMenu" }]) assert.equal(session.takes(m), false, m.type);
  assert.equal(session.takes({ type: "pong", seq: "p1" }), true);
  await out();
  assert.deepEqual([session.leaving, removed], [false, 1]);
  assert.equal(frameOf(win), null);
  assert.deepEqual(told(session.frame), [["frame_closed", { frame: session.frame }]]);
  assert.equal(session.takes(flush), false, "gone: nothing of it is handled");
  // A page that never said ready holds nothing back: gone at once.
  const b = fake();
  let gone = 0;
  b.session.close(() => gone++);
  assert.deepEqual([gone, frameOf(b.win), b.rec.posted.length], [1, null, 0]);
});

test("a frame that loads again lets its page out first, under the frame id it called with", async () => {
  const { session, rec } = fake();
  session.hello({ type: "ready" });
  const old = session.frame;
  rec.posted.length = 0;
  session.reload();
  assert.deepEqual(rec.posted.map((p) => [p.event, p.data.visible]), [["context", false]]);
  assert.deepEqual([session.leaving, session.frame, rec.loaded.length], [true, old, 0]);
  // Its write goes out as the old frame's, and its reply reaches it.
  session.common({ glyx: 1, id: 3, method: "state.set", args: {} });
  assert.equal(session.entry.frame(), old);
  const reply = rec.steps.at(-1)[2];
  reply({ id: 3, ok: true, result: null });
  assert.equal(rec.posted.at(-1).id, 3);
  // Asked again while it waits: one load, of the address asked last.
  session.reload("plugin://second");
  await out();
  assert.deepEqual(rec.loaded, ["plugin://second"]);
  assert.notEqual(session.frame, old);
  assert.equal(session.leaving, false);
  assert.equal(session.takes({ type: "ready" }), true, "the new page is a running one");
  // The old page's late reply would settle a call of the new one: it reaches nobody.
  rec.posted.length = 0;
  reply({ id: 3, ok: true, result: "late" });
  assert.deepEqual(rec.posted, []);
  // Closed while it waits to load again: it goes, and loads nothing.
  session.hello({ type: "ready" });
  session.reload("plugin://never");
  session.close();
  session.reload("plugin://nor-this");
  await out();
  assert.deepEqual(rec.loaded, ["plugin://second"]);
  assert.equal(allFrames().includes(session.entry), false);
});

test("seen again after all: a page hears its context as it is, but a parked card stays unseen", () => {
  let parked = false;
  const entry = { w: { id: "notes-1", cfg: { plugin: "glyx.notes" } }, win: () => null, seen: () => !parked, parked: () => parked };
  const { session, rec } = fake({ kind: "card", context: () => ({ visible: true }), entry });
  session.hello({ type: "ready" });
  session.unseen();
  assert.equal(rec.posted.at(-1).data.visible, false);
  session.seenAgain();
  assert.equal(rec.posted.at(-1).data.visible, true);
  parked = true;
  session.unseen();
  const n = rec.posted.length;
  session.seenAgain();
  assert.equal(rec.posted.length, n);
  session.close();
});

test("with `boot`, the widget's config is asked of the host as the frame is made, and again for a reload", () => {
  host.length = 0;
  const calls = [];
  const invoke = async (cmd, args) => (calls.push([cmd, args.method, args.instanceId, args.frame]), {});
  const { session } = fake({ kind: "card", boot: { instance: "notes-1", invoke } });
  assert.deepEqual(calls, [["plugin_call", "config", "notes-1", session.frame]]);
  session.reload();
  assert.deepEqual(calls.at(-1), ["plugin_call", "config", "notes-1", session.frame]);
  assert.equal(calls.length, 2);
  session.close();
});
