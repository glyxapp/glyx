// node --test test/shell/settle.test.mjs
// Nothing a page still holds is lost when its frame goes, or when Glyx does: a page that is
// taken away (a panel or a screen closed, a card let go, a page loaded again) first hears nobody
// sees it and has its calls answered a moment more (src/frame-session.js leave), and before Glyx
// quits, updates or restarts, every page of the main window hears so and their writes are waited
// for (settleFrames, hostSettle; the host's side is src-tauri/src/settle.rs). And a frame's
// writes of every kind reach the host in the order it sent them (src/frames.js).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fakeDom } from "../support/dom.mjs";

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const later = (ms) => new Promise((r) => setTimeout(r, ms));

// The host: every command invoked, and a plugin_call a test may hold back (`hold` gives its answer).
const invoked = [];
let hold = null;
const invoke = async (cmd, args) => {
  invoked.push([cmd, args]);
  return (cmd === "plugin_call" && hold?.(args)) || null;
};
/** The writes that reached the host, by what each test numbered them with (`args.n`). */
const reached = () => invoked.filter(([cmd, a]) => cmd === "plugin_call").map(([, a]) => `${a.method} ${a.args?.n ?? ""}`.trim());
const emitted = [];
const emitTo = async (...a) => void emitted.push(a);

// A page with the main window's parts, and frames whose page is there while they are in it.
const dom = fakeDom();
dom.install();
const win = dom.el("div", { id: "win" }, dom.el("div", { class: "titlebar", box: { top: 0, height: 44 } }), dom.el("div", { id: "appTabs" }));
dom.document.body.append(win);
const createElement = dom.document.createElement;
dom.document.createElement = (tag) => {
  const n = createElement(tag);
  if (tag !== "iframe") return n;
  /** The frame's page: what it was told, and `heard(msg)`, what it does about it. */
  const page = { told: [], heard: null, postMessage: (msg) => (page.told.push(msg), page.heard?.(msg)) };
  n.page = page;
  // Out of the document, a frame has no page: nothing can be posted to it and it says nothing.
  Object.defineProperty(n, "contentWindow", { get: () => (n.isConnected ? page : null) });
  return n;
};
/** What the main window listens for, by event name (screen.js hears its windows on glyx:screen). */
const listening = {};
const listen = async (name, cb) => ((listening[name] = cb), () => {});
globalThis.window = Object.assign(dom.window, { __TAURI__: { core: { invoke }, event: { listen, emitTo } } });

const { frameSession, settleFrames, hostSettle, LEAVE_MS, SETTLE_MS, HEARD_MS } = await import("../../src/frame-session.js");
const { inOrder, inTurn, written, isWrite } = await import("../../src/frames.js");
const { frameOf, common, heardBack } = await import("../../src/frame-registry.js");
const { callAnswerer } = await import("../../src/frame-calls.js");
const { openPanel } = await import("../../src/panel.js");
const { openScreen, runningScreens } = await import("../../src/screen.js");

const saved = [];
const calls = callAnswerer({
  invoke, ask: async () => true, toast: async () => false, videoCall: async () => null,
  saveOptions: async (w, patch) => (saved.push([w.id, patch]), true), afterCall: (w, m, result) => result,
});
const quiet = { loading() {}, ready() {}, forget() {}, pong() {} };
/** A page's message arriving at the main window, a turn later as a real one does. */
const say = (page, data) => setTimeout(() => dom.window.fire("message", { source: page, data: { glyx: 1, ...data } }), 2);
const unseen = (msg) => msg.event === "context" && msg.data.visible === false;
const lastContext = (told) => told.filter((m) => m.event === "context").at(-1)?.data;

/**
 * A frame of `kind` as its kind makes it (frame-session.js), its page ready; `onTold(msg, call)`
 * is what the page does about a message, `call(method, args)` making a call of it. Returns
 * { session, told, call }.
 */
function frame(kind, { id = `${kind}-1`, context = { visible: true }, parked = () => false, onTold = null, ready = true, pongs = false } = {}) {
  const told = [];
  const page = {};
  const w = { id, cfg: { plugin: "glyx.notes", title: "Notes" } };
  let n = 0;
  const call = (method, args) => setTimeout(() => session.common({ glyx: 1, id: ++n, method, args }), 2);
  const session = frameSession({
    kind: kind === "parked" ? "card" : kind,
    instance: () => id,
    send: (wire) => (told.push(wire), onTold?.(wire, call)),
    load() {},
    src: () => "plugin://glyx.notes/index.html",
    theme: () => ({}),
    context: () => context,
    entry: kind === "lab" ? null : { w, win: () => page, seen: () => !!context.visible, parked, answer: (m, reply) => calls.answer(session.entry, m, reply) },
    watchdog: quiet,
  });
  if (ready) session.hello(pongs ? { type: "ready", watchdog: 1 } : { type: "ready" });
  return { session, told, call };
}

test("before Glyx goes, every kind of frame of the main window hears nobody sees it, then the host is answered with its token", async () => {
  const kinds = ["card", "parked", "headless", "panel", "screen", "pet", "lab"];
  const frames = kinds.map((kind) => frame(kind, {
    // A hidden frame is told so all along, a parked card since it was parked: they hear it again.
    context: kind === "headless" ? { visible: false, mode: "headless" } : { visible: kind !== "parked", px: [300, 200] },
    parked: () => kind === "parked",
  }));
  const loading = frame("card", { id: "card-loading", ready: false });
  for (const f of frames) f.told.length = 0;
  emitted.length = 0;
  await hostSettle({ token: "tok-1" }, emitTo, { quiet: 20 });
  frames.forEach((f, i) => {
    // Then a ping, for a page that answers them: its pong says it handled the context.
    assert.deepEqual(f.told.map((m) => m.event).filter((e) => e !== "ping"), ["context"], kinds[i]);
    assert.equal(f.told[0].data.visible, false, kinds[i]);
    // The rest of its context is what it was last told: nothing else changes for the page.
    assert.deepEqual({ ...f.told[0].data, visible: null }, { ...f.session.context(), visible: null }, kinds[i]);
  });
  assert.deepEqual(loading.told, [], "a page that never said ready holds nothing");
  // As a screen window answers its closing (screen-window.js): to the host itself, with the token.
  assert.deepEqual(emitted, [[{ kind: "App" }, "glyx:screen", { label: "main", type: "drained", token: "tok-1" }]]);
  // The pages go on as before: a call is still answered in full.
  for (const f of frames) assert.equal(f.session.leaving, false);

  // Glyx stays after all (an update that would not install): each hears its context as it is.
  for (const f of frames) f.told.length = 0;
  await hostSettle({ back: true }, emitTo);
  assert.equal(emitted.length, 1, "nothing to answer");
  frames.forEach((f, i) => {
    if (kinds[i] === "parked") return assert.deepEqual(f.told, [], "a parked card stays unseen");
    assert.equal(lastContext(f.told).visible, kinds[i] !== "headless", kinds[i]);
  });
  for (const f of [...frames, loading]) f.session.close();
  await later(LEAVE_MS + 30);
});

test("the settle waits for what the pages write on hearing so: one queued behind an unanswered write, and one sent on its reply", async () => {
  invoked.length = emitted.length = 0;
  const order = [];
  let release;
  hold = (a) => {
    order.push(`start ${a.args.n}`);
    const done = () => (order.push(`end ${a.args.n}`), null);
    // The first is slow (a nearly full disk); the others are answered when they reach the host.
    return a.args.n === 1 ? new Promise((r) => (release = () => r(done()))) : Promise.resolve(done());
  };
  // A note's last keys and its index, saved together when the page hears nobody sees it; a
  // third write the SDK held back leaves the page only once the second was answered.
  const f = frame("card", { id: "notes-settle", onTold: (msg, call) => {
    if (unseen(msg)) (call("state.set", { n: 1 }), call("state.patch", { n: 2 }));
    if (msg.id === 2 && msg.ok) call("storage.set", { n: 3, key: "k", scope: "widget" });
  } });
  const settled = hostSettle({ token: "tok-2" }, emitTo, { quiet: 30 }).then(() => order.push("answered"));
  await later(150);
  assert.deepEqual(order, ["start 1"], "the second waits its turn, and the host is not answered while it does");
  assert.deepEqual(emitted, []);
  release();
  await settled;
  assert.deepEqual(order, ["start 1", "end 1", "start 2", "end 2", "start 3", "end 3", "answered"]);
  assert.deepEqual(emitted.at(-1)[2], { label: "main", type: "drained", token: "tok-2" });
  hold = null;
  f.session.close();
  await later(LEAVE_MS + 30);
});

test("a save that reads first, then writes several states in one go (Notes), is waited for however slow each is", async () => {
  invoked.length = emitted.length = 0;
  // Each answer takes several quiet moments, and the write leaves the page only on the read's.
  hold = () => later(120).then(() => null);
  const f = frame("card", { id: "notes-write", onTold: (msg, call) => {
    if (unseen(msg)) call("state.get", { n: 1 });
    if (msg.id === 1 && msg.ok) setTimeout(() => call("state.write", { n: 2 }), 10);
    if (msg.id === 2 && msg.ok) invoked.push(["plugin_call", { method: "answered" }]);
  } });
  await hostSettle({ token: "tok-write" }, emitTo, { quiet: 30 });
  assert.deepEqual(reached(), ["state.get 1", "state.write 2", "answered"], "Glyx goes after the write was answered");
  // A read that fails holds nothing up.
  hold = () => Promise.reject({ code: "IO", message: "no" });
  await assert.rejects(inOrder("card:y", "state.get", () => invoke("plugin_call", {})));
  await settleFrames({ quiet: 20, limit: 5000 });
  hold = null;
  f.session.close();
  await later(LEAVE_MS + 30);
});

test("a slow page is heard before the writes are counted: a save it starts late still goes, one that never answers is not waited for", async () => {
  invoked.length = emitted.length = 0;
  // A page ten times slower than usual: it starts saving 300 ms after it hears it is unseen, and
  // answers the ping after that (a page handles its messages in order). The quiet moment alone
  // (20 ms here) was over long before.
  const slow = frame("card", { id: "notes-slow", pongs: true, onTold: (msg, call) => {
    if (unseen(msg)) setTimeout(() => call("state.set", { n: 7 }), 300);
    if (msg.event === "ping") setTimeout(() => slow.session.common({ glyx: 1, type: "pong", seq: msg.data }), 305);
  } });
  await hostSettle({ token: "tok-slow" }, emitTo, { quiet: 20 });
  await written();
  assert.deepEqual(reached(), ["state.set 7"], "the late save reached the host before the answer");
  assert.deepEqual(emitted.at(-1)[2].token, "tok-slow");
  slow.session.close();
  // One that answers pings but hangs: a second at most, not the whole deadline.
  const stuck = frame("card", { id: "notes-hung", pongs: true });
  const t0 = Date.now();
  await settleFrames({ quiet: 20, limit: 5000, heardIn: 150 });
  const took = Date.now() - t0;
  assert.ok(took >= 140 && took < 1000, `${took} ms`);
  // Nor is what it was asked kept once no answer can matter.
  await later(HEARD_MS + 50);
  assert.equal(heardBack.size, 0);
  stuck.session.close();
  await later(LEAVE_MS + 30);
});

test("a page that hangs does not hold the exit: the settle answers at its deadline", async () => {
  invoked.length = emitted.length = 0;
  let release;
  hold = () => new Promise((r) => (release = () => r(null)));
  const f = frame("panel", { id: "notes-stuck", onTold: (msg, call) => unseen(msg) && call("state.set", { n: 1 }) });
  const t0 = Date.now();
  await hostSettle({ token: "tok-3" }, emitTo, { quiet: 20, limit: 120 });
  const took = Date.now() - t0;
  assert.ok(took >= 110 && took < 1000, `answered at the deadline, after ${took} ms`);
  assert.deepEqual(reached(), ["state.set 1"], "the write is with the host, unanswered");
  assert.deepEqual(emitted, [[{ kind: "App" }, "glyx:screen", { label: "main", type: "drained", token: "tok-3" }]]);
  // With nothing to wait for it takes one quiet moment, not the deadline.
  release();
  await written();
  hold = null;
  const t1 = Date.now();
  await settleFrames({ quiet: 20, limit: 5000 });
  assert.ok(Date.now() - t1 < 1000);
  // The main window's own deadline is under the host's (settle.rs), so it mostly answers in time.
  const rs = read("src-tauri/src/settle.rs");
  const deadline = Number(rs.match(/pub const DEADLINE: Duration = Duration::from_millis\((\d+)\);/)[1]);
  assert.ok(SETTLE_MS < deadline && deadline <= 4000, `${SETTLE_MS} < ${deadline}`);
  f.session.close();
  await later(LEAVE_MS + 30);
});

test("every exit Glyx starts itself goes through the settle, and the main window listens for it", () => {
  const main = read("src/main.js");
  assert.match(main, /listen\("glyx:settle", \(e\) => hostSettle\(e\.payload\)\);/);
  const rs = read("src-tauri/src/settle.rs");
  assert.match(rs, /emit_to\(MAIN, "glyx:settle", json!\(\{ "token": token \}\)\)/);
  // A screen window is asked as a closing one is, and answers the same way: no second protocol.
  assert.match(rs, /emit_to\(label\.as_str\(\), "glyx:screen-host", json!\(\{ "label": label, "type": "closing", "token": token \}\)\)/);
  assert.match(rs, /app\.listen\("glyx:screen",[\s\S]{0,300}crate::screen::is_drained\(&d, label, token\)/);
  assert.match(rs, /pub fn exit[\s\S]{0,200}pages\(&app\)\.await;\s+app\.exit\(0\);/);
  assert.match(rs, /pub fn restart[\s\S]{0,120}block_on\(pages\(app\)\);\s+app\.restart\(\)/);
  // Quit (the tray's, and window_action's), a restart for a folder, an update's installer.
  const code = (p) => read(p).split(/^#\[cfg\(test\)\]/m)[0];
  assert.match(code("src-tauri/src/window.rs"), /"quit" => crate::settle::exit\(app\),/);
  assert.match(code("src-tauri/src/bridge.rs"), /"quit" => crate::settle::exit\(&app\),/);
  for (const p of ["src-tauri/src/window.rs", "src-tauri/src/bridge.rs"]) assert.doesNotMatch(code(p), /app\.exit\(/, p);
  assert.match(code("src-tauri/src/settings/data.rs"), /sleep\(std::time::Duration::from_millis\(400\)\);[\s\S]{0,120}crate::settle::restart\(&app\);/);
  // The pages first, then what the host holds, then the installer; a failed install tells them they are seen again.
  assert.match(code("src-tauri/src/updater.rs"), /crate::settle::pages\(&app\)\.await;\s+save_before_exit\(&app\);\s+let installed = update\.install\(bytes\);[\s\S]{0,160}crate::settle::back\(&app\);/);
  // The host's own flush still runs at the exit itself.
  assert.match(read("src-tauri/src/main.rs"), /RunEvent::Exit = event \{[\s\S]{0,900}state\.storage\.flush\(\)/);
});

test("two storage.set of one key reach the host in the order sent, as do storage.delete and cache.set", async () => {
  invoked.length = 0;
  for (const m of ["state.set", "state.patch", "state.ops", "state.cas", "state.delete", "state.write", "state.merge", "db.put", "db.remove", "storage.set", "storage.delete", "cache.set"]) assert.equal(isWrite(m), true, m);
  // None the SDK sends is left out: a write is what it shows at once (stateWrite), and each call
  // of the host named as one.
  const sent = [...read("sdk/glyx-sdk.js").matchAll(/stateWrite\(rec, "([\w.]+)"/g)].map((x) => x[1]);
  assert.ok(sent.length >= 6, `${sent}`);
  const named = [...read("src-tauri/src/bridge/call.rs").matchAll(/= "((?:state|db|storage|cache)\.(?:set|patch|ops|cas|delete|write|merge|put|remove))"/g)].map((x) => x[1]);
  assert.ok(named.length >= 12, `${named}`);
  for (const m of [...sent, ...named]) assert.equal(isWrite(m), true, m);
  for (const m of ["storage.get", "cache.get", "state.get", "config.patch", "fetch", "source.put"]) assert.equal(isWrite(m), false, m);
  const order = [];
  const waiting = [];
  hold = (a) => {
    order.push(`start ${a.args.n}`);
    return new Promise((r) => waiting.push(() => (order.push(`end ${a.args.n}`), r(null))));
  };
  const replies = [];
  const f = frame("card", { id: "todo-order" });
  const other = frame("card", { id: "todo-other" });
  const send = (s, n, method, args) => calls.answer(s.session.entry, { id: n, method, args: { n, ...args } }, (r) => replies.push(r.id));
  send(f, 1, "storage.set", { key: "list", value: ["a"] });
  send(f, 2, "storage.set", { key: "list", value: ["a", "b"] });
  send(f, 3, "storage.delete", { key: "draft" });
  send(f, 4, "cache.set", { key: "feed", value: 1 });
  // A read does not wait, and another frame's write does not wait on this one's.
  send(f, 5, "storage.get", { key: "list" });
  send(other, 6, "storage.set", { key: "list", value: ["c"] });
  await later(10);
  assert.deepEqual(order.slice().sort(), ["start 1", "start 5", "start 6"], "the second set is not with the host before the first was answered");
  while (waiting.length) (waiting.shift()(), await later(5));
  assert.deepEqual(order.filter((s) => /[1-4]$/.test(s)), ["start 1", "end 1", "start 2", "end 2", "start 3", "end 3", "start 4", "end 4"]);
  assert.deepEqual(replies.slice().sort(), [1, 2, 3, 4, 5, 6]);
  // A write that fails does not stop the ones behind it.
  hold = (a) => (a.args.n === 7 ? Promise.reject({ code: "QUOTA_EXCEEDED", message: "full" }) : null);
  const failed = [];
  await Promise.all([
    calls.answer(f.session.entry, { id: 7, method: "storage.set", args: { n: 7 } }, (r) => failed.push([r.id, r.ok, r.error?.code])),
    calls.answer(f.session.entry, { id: 8, method: "storage.set", args: { n: 8 } }, (r) => failed.push([r.id, r.ok])),
  ]);
  assert.deepEqual(failed, [[7, false, "QUOTA_EXCEEDED"], [8, true]]);
  hold = null;
  // Every frame's writes go through that queue: a card's, a lab card's, a screen window's.
  assert.match(read("src/frame-calls.js"), /await inOrder\(frame, m\.method, send\)/);
  assert.match(read("src/lab.js"), /await inOrder\(frameId, m\.method, \(\) => invoke\("plugin_call"/);
  assert.match(read("src/screen-calls.js"), /m\.method\.startsWith\("state\."\) \|\| isWrite\(m\.method\)/);
  for (const s of [f, other]) s.session.close();
  await later(LEAVE_MS + 30);
});

test("a widget's option changes (config.patch) are checked and saved one at a time, in the order asked, whichever of its pages asked", async () => {
  invoked.length = saved.length = 0;
  const waiting = [];
  // The host's check of the first takes longer than the second's.
  hold = (a) => (a.method !== "config.patch" ? null : a.args.patch.n === 1 ? new Promise((r) => waiting.push(() => r(a.args.patch))) : Promise.resolve(a.args.patch));
  const card = frame("card", { id: "habits-1" });
  const panel = frame("panel", { id: "habits-1" });
  const replies = [];
  const a = calls.answer(card.session.entry, { id: 1, method: "config.patch", args: { patch: { n: 1, goal: 3 } } }, (r) => replies.push(r));
  const b = calls.answer(panel.session.entry, { id: 1, method: "config.patch", args: { patch: { n: 2, goal: 5 } } }, (r) => replies.push(r));
  await later(10);
  assert.deepEqual(saved, [], "the second is not saved before the first");
  assert.equal(invoked.filter(([, x]) => x?.method === "config.patch").length, 1, "nor checked: the first may change what it is checked against");
  waiting.shift()();
  await Promise.all([a, b]);
  assert.deepEqual(saved, [["habits-1", { n: 1, goal: 3 }], ["habits-1", { n: 2, goal: 5 }]]);
  assert.deepEqual(replies, [{ id: 1, ok: true, result: null }, { id: 1, ok: true, result: null }]);
  // Under a key of the widget, not of the frame: a state write of that frame does not wait on it.
  const seen = [];
  await Promise.all([inTurn("options:x", () => later(20).then(() => seen.push("options"))), inOrder("card:x", "state.set", async () => seen.push("state"))]);
  assert.deepEqual(seen, ["state", "options"]);
  hold = null;
  assert.match(read("src/pet.js"), /inTurn\(`options:\$\{card\.id\}`, \(\) => env\.savePatch\(/);
  for (const s of [card, panel]) s.session.close();
  await later(LEAVE_MS + 30);
});

/** What panel.js and screen.js ask of the dashboard. */
const env = {
  vars: () => ({}), variant: () => null, runner: () => false,
  answer: (f, m, reply) => calls.answer(f, m, reply),
  result() {}, errorText: (w, message) => message, live: (w) => w,
};
/** The ✕ in the header of a panel or a screen. */
const closeButton = (box) => box.querySelectorAll("button").find((b) => b.getAttribute("title") === "Close (Esc)");
/** The newest frame in the main window whose box matches `sel`, and its page. */
const frameIn = (sel) => win.querySelectorAll(`${sel} iframe`).at(-1);
/** A page that saves what it held back when it hears nobody sees it, as Notes does. */
const flushes = (page, n) => (page.heard = (msg) => unseen(msg) && say(page, { id: 40 + n, method: "state.set", args: { n, name: "text", value: "the last keys" } }));

test("a panel that closes is out of sight at once, and the write its page sends on hearing so still reaches the host", async () => {
  invoked.length = 0;
  const w = { id: "notes-1", cfg: { title: "Notes", plugin: "glyx.notes", src: "plugin://glyx.notes/index.html" } };
  openPanel(w, "all", null, env);
  const panel = win.querySelector(".wpanel");
  const iframe = frameIn(".wpanel");
  const page = iframe.page;
  dom.window.fire("message", { source: page, data: { glyx: 1, type: "ready", watchdog: 1 } });
  assert.deepEqual(page.told.map((m) => m.event), ["theme", "context", "refresh"]);
  const frameId = lastContext(page.told).frame;
  flushes(page, 1);
  closeButton(panel).click();
  // For the user it is closed: hidden, its scrim gone, no panel to whoever asks whether one is open.
  assert.equal(panel.hidden, true);
  assert.equal(win.querySelector(".wpanel"), null);
  assert.equal(win.querySelector(".wp-scrim"), null);
  assert.equal(iframe.isConnected, true, "its frame is still in the document: its page can hear and answer");
  assert.equal(lastContext(page.told).visible, false);
  // What it would show is nobody's now.
  say(page, { type: "status", status: "error", message: "late" });
  await later(40);
  assert.deepEqual(reached(), ["state.set 1"]);
  assert.equal(invoked.find(([cmd]) => cmd === "plugin_call")[1].frame, frameId, "as the frame it called with");
  assert.deepEqual(page.told.at(-1), { glyx: 1, id: 41, ok: true, result: null }, "and its page has its reply");
  assert.notEqual(panel.dataset.status, "error");
  await later(LEAVE_MS);
  assert.equal(iframe.isConnected, false, "then its frame goes");
  assert.equal(frameOf(page), null);
  assert.ok(invoked.some(([cmd, a]) => cmd === "frame_closed" && a.frame === frameId));
  assert.ok(!dom.window.own.some(([type]) => type === "message" || type === "resize"), "with its listeners");
});

test("a page screen that closes, or moves to a window of its own, lets its page's last write through", async () => {
  invoked.length = 0;
  const app = { name: "Notes", src: "plugin://glyx.notes/screen.html", surfaces: ["page", "window"], route: "all" };
  const w = { id: "notes-1", cfg: { title: "Notes", plugin: "glyx.notes", app } };
  assert.equal(await openScreen(w, "page", env), "page");
  const box = win.querySelector(".wscreen");
  const iframe = frameIn(".wscreen");
  const page = iframe.page;
  dom.window.fire("message", { source: page, data: { glyx: 1, type: "ready", watchdog: 1 } });
  assert.equal(lastContext(page.told).visible, true);
  flushes(page, 2);
  // No header of its own: the ✕ is on its tab in the title bar.
  assert.equal(box.querySelectorAll("button").length, 0);
  const tab = win.querySelector("#appTabs .app-tab");
  assert.equal(tab.getAttribute("title"), "Notes · glyx.notes");
  // Its ✕: gone from the tabs and from sight at once, its frame a moment later.
  tab.querySelectorAll(".x").find((x) => x.getAttribute("aria-label") === "Close Notes").click();
  assert.equal(win.querySelectorAll("#appTabs .app-tab").length, 0);
  assert.deepEqual(runningScreens(), []);
  assert.equal(box.hidden, true);
  assert.equal(iframe.isConnected, true);
  assert.equal(lastContext(page.told).visible, false);
  // A message that is not a call (its own close, asked twice) does nothing now.
  say(page, { type: "closePanel" });
  await later(40);
  assert.deepEqual(reached(), ["state.set 2"]);
  assert.equal(page.told.at(-1).id, 42);
  await later(LEAVE_MS);
  assert.equal(iframe.isConnected, false);
  assert.equal(win.querySelector(".wscreen"), null);

  // Moved to a window: the page screen's frame goes the same way while the window opens.
  invoked.length = 0;
  await openScreen(w, "page", env);
  const second = frameIn(".wscreen");
  dom.window.fire("message", { source: second.page, data: { glyx: 1, type: "ready" } });
  const pageFrame = lastContext(second.page.told).frame;
  flushes(second.page, 3);
  assert.equal(await openScreen(w, "window", env), "window");
  assert.deepEqual(runningScreens(), [{ plugin: "glyx.notes", surface: "window", shown: false }]);
  assert.equal(second.isConnected, true);
  await later(40);
  assert.deepEqual(reached(), ["state.set 3"]);
  assert.equal(invoked.find(([cmd, a]) => cmd === "plugin_call" && a.method === "state.set")[1].frame, pageFrame);
  await later(LEAVE_MS);
  assert.equal(second.isConnected, false);
  assert.ok(invoked.some(([cmd]) => cmd === "screen_window"));
  // The window closed (its ✕): nothing of the app is left open.
  listening["glyx:screen"]({ payload: { label: "screen-glyx_notes", type: "closed" } });
  assert.deepEqual(runningScreens(), []);
});

test("a card that is let go keeps its frame until its page's last write was answered", async () => {
  invoked.length = 0;
  // As main.js makes a card and hears its page (cardFrame, the window's message listener).
  const iframe = dom.document.createElement("iframe");
  const el = dom.el("section", { class: "widget" }, iframe);
  const holder = dom.el("div", { id: "parked", hidden: true }, el);
  win.append(holder);
  const w = { id: "notes-1", el, iframe, cfg: { title: "Notes", plugin: "glyx.notes" } };
  const handled = [];
  const session = frameSession({
    kind: "card",
    instance: () => w.id,
    send: (wire) => iframe.contentWindow?.postMessage(wire, "*"),
    load() {},
    src: () => "plugin://glyx.notes/index.html",
    theme: () => ({}),
    context: () => ({ visible: true, px: [300, 200] }),
    entry: { w, win: () => iframe.contentWindow, seen: () => true, parked: () => false, answer: (m, reply) => calls.answer(session.entry, m, reply) },
    watchdog: quiet,
  });
  w.session = session;
  const onMessage = (e) => {
    const f = frameOf(e.source);
    if (f?.kind !== "card") return;
    if (f.parked() || f.w.session.leaving) return void ((typeof e.data.id === "number" || e.data.type === "pong") && common(f, e.data, quiet));
    if (e.data.type === "ready") return void f.w.session.hello(e.data);
    if (!f.w.session.common(e.data)) handled.push(e.data.type);
  };
  dom.window.addEventListener("message", onMessage);
  const main = read("src/main.js");
  assert.match(main, /if \(f\.parked\(\) \|\| w\.session\.leaving\) return void \(\(typeof m\.id === "number" \|\| m\.type === "pong"\) && common\(f, m, watchdog\)\);/);
  // letGoCard: its element goes with its frame, not before; a parked card dropped and a hidden frame too.
  assert.match(main, /function letGoCard\(w\) \{\s+w\.session\?\.close\(\(\) => \(w\.el \|\| w\.iframe\)\.remove\(\)\);/);
  assert.match(main, /drop: \(w\) => letGoCard\(w\),/);
  assert.doesNotMatch(main.match(/function dropHeadless\(hw\) \{[\s\S]*?\n\}/)[0], /\.remove\(\)/);
  // A parked card hears nobody sees it through its session, which then tells it its context anew.
  assert.match(main, /hide: \(w\) => w\.session\.unseen\(\),/);
  assert.match(main, /function tellContext\(w\) \{\s+w\.session\.tellContext\(true\);/);

  const page = iframe.page;
  dom.window.fire("message", { source: page, data: { glyx: 1, type: "ready" } });
  say(page, { type: "status", status: "ok" });
  await later(10);
  assert.deepEqual(handled, ["status"], "a running card's messages are the dashboard's");
  flushes(page, 4);
  session.close(() => (w.el || w.iframe).remove());
  assert.equal(el.isConnected, true);
  say(page, { type: "status", status: "error" });
  await later(40);
  assert.deepEqual(reached(), ["state.set 4"]);
  assert.equal(page.told.at(-1).id, 44);
  assert.deepEqual(handled, ["status"], "what a leaving card would show is not drawn");
  await later(LEAVE_MS);
  assert.equal(el.isConnected, false);
  assert.equal(frameOf(page), null);
  dom.window.removeEventListener("message", onMessage);
});

test("a page's ping is answered by that page only: one that guesses another's number is not heard for it", async () => {
  const a = frame("card", { id: "notes-a", pongs: true });
  const b = frame("card", { id: "notes-b", pongs: true });
  let heard = false;
  a.session.unseen(true).then(() => (heard = true));
  const seq = a.told.find((m) => m.event === "ping").data;
  b.session.common({ glyx: 1, type: "pong", seq });
  await later(20);
  assert.equal(heard, false, "its last save is still waited for");
  a.session.common({ glyx: 1, type: "pong", seq });
  await later(5);
  assert.equal(heard, true);
  a.session.close();
  b.session.close();
  await later(LEAVE_MS + 30);
});
