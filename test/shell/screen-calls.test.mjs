// node --test test/shell/screen-calls.test.mjs
// A mini app's screen in a window of its own makes the calls that need no shell UI itself
// (src/screen-calls.js, screen-window.js), as its widget and with the main window's frame id, and
// leaves the rest to the main window (screen.js -> main.js answer()).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { direct, call, drain, settle, heard, asks, dialog } from "../../src/screen-calls.js";
import { askLimits, ASK_PER_MIN } from "../../src/ask-limits.js";

const ROOT = resolve(import.meta.dirname, "../..");
const read = (p) => readFileSync(join(ROOT, p), "utf8");
const msg = (method, args, more = {}) => ({ glyx: 1, id: 7, method, ...(args === undefined ? {} : { args }), ...more });

test("what needs the shell goes to the main window", () => {
  for (const m of [
    msg("toast", { text: "Saved" }), msg("confirm", { text: "Sure?" }), msg("video.load", {}), msg("video.close"),
    msg("openUrl", { url: "https://example.com", gesture: true }), msg("config.patch", { level: 2 }),
    msg("storage.set", { key: "k", value: 1 }), msg("storage.set", { key: "k", value: 1, scope: "plugin" }), msg("storage.delete", { key: "k" }),
    msg("someday.new"),
  ]) assert.equal(direct(m), false, m.method);
  // Not calls: what onFrame handles, and messages without an id or not of the SDK.
  assert.equal(direct({ glyx: 1, type: "ready" }), false);
  assert.equal(direct({ glyx: 1, type: "status", id: 1, method: "state.set" }), false);
  assert.equal(direct({ glyx: 1, method: "state.get" }), false);
  assert.equal(direct({ id: 1, method: "state.get" }), false);
  assert.equal(direct(null), false);
});

test("the widget's own calls are made by the window", () => {
  for (const m of [
    msg("state.set", { key: "k", value: 1 }), msg("state.get", { key: "k" }), msg("state.ops", {}), msg("source.claim", {}),
    msg("fetch", { url: "https://example.com" }), msg("storage.set", { key: "k", value: 1, scope: "widget" }),
    msg("storage.delete", { key: "k", scope: "widget" }), msg("storage.get", { key: "k" }), msg("alarm.set", {}), msg("config"),
  ]) assert.equal(direct(m), true, m.method);
});

test("a call goes as the bound widget and frame, and is answered as answer() answers", async () => {
  const seen = [];
  const invoke = async (cmd, a) => (seen.push([cmd, a]), { v: 1 });
  const bound = { instance: "vocab-1", frame: "panel:4" };
  assert.deepEqual(await call(msg("state.get"), bound, invoke), { glyx: 1, id: 7, ok: true, result: { v: 1 } });
  assert.deepEqual(seen, [["plugin_call", { instanceId: "vocab-1", method: "state.get", args: null, frame: "panel:4" }]]);

  const denied = { code: "PERMISSION_DENIED", message: "no" };
  assert.deepEqual(await call(msg("fetch", {}), bound, async () => { throw denied; }), { glyx: 1, id: 7, ok: false, error: denied });
  assert.deepEqual(await call(msg("fetch", {}), bound, async () => { throw "boom"; }),
    { glyx: 1, id: 7, ok: false, error: { code: "INTERNAL", message: "boom" } });
});

test("a frame's state writes reach the host in the order it sent them", async () => {
  const order = [];
  let first;
  const invoke = (cmd, a) => {
    order.push(`start ${a.args.n}`);
    return a.args.n === 1 ? new Promise((r) => (first = () => (order.push("end 1"), r(null)))) : (order.push(`end ${a.args.n}`), Promise.resolve(null));
  };
  const bound = { instance: "vocab-1", frame: "panel:9" };
  const a = call(msg("state.set", { n: 1 }), bound, invoke);
  const b = call(msg("state.set", { n: 2 }), bound, invoke);
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(order, ["start 1"], "the second waits for the first");
  first();
  await Promise.all([a, b]);
  assert.deepEqual(order, ["start 1", "end 1", "start 2", "end 2"]);
});

test("a closing window says it is drained only once its queued state writes reached the host", async () => {
  const order = [];
  let first;
  const invoke = (cmd, a) => {
    order.push(`start ${a.args.n}`);
    return a.args.n === 1 ? new Promise((r) => (first = () => (order.push("end 1"), r(null)))) : (order.push(`end ${a.args.n}`), Promise.resolve(null));
  };
  const bound = { instance: "notes-1", frame: "panel:11" };
  // A slow write (a nearly full disk), and the second state saved with it queued behind it.
  call(msg("state.set", { n: 1 }), bound, invoke);
  call(msg("state.set", { n: 2 }), bound, invoke);
  // What screen-window.js does on "closing": emit "drained" after drain().
  const drained = drain().then(() => order.push("drained"));
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(order, ["start 1"], "not drained while a write waits");
  first();
  await drained;
  assert.deepEqual(order, ["start 1", "end 1", "start 2", "end 2", "drained"]);
  // Nothing under way: at once. A call other than state is not waited for (it left at once).
  let hang;
  call(msg("fetch", { n: 3 }), bound, () => new Promise((r) => (hang = r)));
  await drain();
  hang();
});

const later = (ms) => new Promise((r) => setTimeout(r, ms));

test("a closing window waits for what its frame saves on hearing it is unseen", async () => {
  const order = [];
  const bound = { instance: "notes-1", frame: "panel:12" };
  const invoke = (cmd, a) => (order.push(`write ${a.args.n}`), later(5).then(() => null));
  // The frame's flush (a note's last keys, before its debounce) reaches the window after
  // "closing": drain() alone would have said drained before it.
  setTimeout(() => (heard(), call(msg("state.set", { n: 1 }), bound, invoke)), 20);
  const t0 = Date.now();
  await settle(60);
  assert.deepEqual(order, ["write 1"]);
  assert.ok(Date.now() - t0 >= 60, "a quiet period after the last message");

  // A write the SDK held back (more than it sends at once) leaves the frame only once the reply
  // to an earlier one reached it: it is waited for too.
  order.length = 0;
  const reply = (p) => p.then(() => later(10)).then(() => (heard(), call(msg("state.patch", { n: 3 }), bound, invoke)));
  heard();
  reply(call(msg("state.set", { n: 2 }), bound, invoke));
  await settle(40);
  assert.deepEqual(order, ["write 2", "write 3"]);

  // Nothing said: done after one quiet period, however the timer is late (a hidden page's are).
  let slept = 0;
  await settle(40, (ms) => ((slept += ms), later(ms + 30)));
  assert.ok(slept > 0 && slept <= 40);

  const win = read("src/screen-window.js");
  assert.match(win, /type === "closing"[\s\S]{0,500}event: "context", data: \{ \.\.\.context, visible: false \}[\s\S]{0,700}heardIt\.then\(\(\) => settle\(\)\)\.then\(\(\) => emitTo\(\{ kind: "App" \}, "glyx:screen", \{[^}]*type: "drained", token: d\.token \?\? null \}\)\)/);
  // Only to the main window or the host, never to every webview (capabilities/screen.json: emit-to).
  assert.doesNotMatch(win, /\bemit\(/);
  assert.match(win, /e\.data\.glyx !== 1\) return;\s+heard\(\);/, "every frame message counts");
  assert.match(win, /event === "context" && d\.msg\.data\) context = d\.msg\.data/);
  // Hiding a window does not tell WebView2: the page is told it is unseen before "closing".
  const rs = read("src-tauri/src/screen.rs");
  assert.match(rs, /w\.hide\(\);\s+crate::window::set_webview_seen\(&w, false\);[\s\S]{0,1500}"closing"/);
});

test("a window's dialogs are drawn in it, and a link with no gesture is asked about there", async () => {
  const L = askLimits();
  const asked = [];
  const ui = {
    toast: async (text, action) => (asked.push(["toast", text, action]), action === "Undo"),
    confirm: async (text, ok) => (asked.push(["confirm", text, ok]), ok !== "Open"),
  };
  assert.deepEqual(await dialog(msg("toast", { text: "Deleted", action: "Undo" }), ui, L), { glyx: 1, id: 7, ok: true, result: true });
  assert.deepEqual(await dialog(msg("confirm", { text: "Delete it?", ok: "Delete" }), ui, L), { glyx: 1, id: 7, ok: true, result: true });
  assert.deepEqual(await dialog(msg("confirm", { text: "Sure?" }), ui, L), { glyx: 1, id: 7, ok: true, result: true });
  assert.deepEqual(asked, [["toast", "Deleted", "Undo"], ["confirm", "Delete it?", "Delete"], ["confirm", "Sure?", "OK"]]);
  const link = msg("openUrl", { url: "https://example.com", gesture: false });
  assert.deepEqual(await dialog(link, ui, L), { glyx: 1, id: 7, ok: false, error: { code: "CANCELLED", message: "The user chose not to open it" } });
  const yes = { ...ui, confirm: async () => true };
  assert.deepEqual(await dialog(link, yes, L), { up: { ...link, args: { url: "https://example.com", gesture: true } } }, "opened by the main window, as said yes to");
  // A link from a click goes to the main window as it is; the rest are not dialogs.
  for (const m of [msg("openUrl", { url: "https://example.com", gesture: true }), msg("state.set", {}), msg("video.load", {}), { glyx: 1, type: "status", id: 1, method: "toast" }]) {
    assert.equal(asks(m), false, m.method);
    assert.equal(await dialog(m, ui, L), null);
  }
  for (const m of [msg("toast", {}), msg("confirm", {}), link]) assert.equal(direct(m), false, "never plugin_call");
  const win = read("src/screen-window.js");
  // The page's message with no PIN of its own in it (pin.js clean) is what is asked about and sent.
  assert.match(win, /const m = clean\(e\.data\);/);
  assert.match(win, /if \(asks\(m\)\) return void dialog\(m, ui\).*r\.up \? up\(\{ type: "msg", msg: r\.up \}\) : r\.call \? .*: reply\(r\)/);
  assert.match(win, /showModal\(\)/);
});

test("another package's command with no gesture is asked about in the window, then run by the main window", async () => {
  const L = askLimits();
  const asked = [];
  let yes = false;
  const ui = { toast: async () => false, confirm: async (text, ok) => (asked.push([text, ok]), yes) };
  const run = msg("commands.run", { plugin: "glyx.todo", id: "add", text: " Call\n Nam  back ", gesture: false });
  assert.equal(asks(run), true);
  assert.equal(direct(run), false, "never plugin_call from the window (screen.rs shell_only)");
  assert.deepEqual(await dialog(run, ui, L), { glyx: 1, id: 7, ok: false, error: { code: "CANCELLED", message: "The user chose not to run it" } });
  assert.deepEqual(asked, [['Run glyx.todo › add with "Call Nam back"?', "Run"]]);
  yes = true;
  assert.deepEqual(await dialog(run, ui, L), { up: { ...run, args: { ...run.args, gesture: true } } });
  // From a click: to the main window as it is, which runs it without asking.
  const clicked = msg("commands.run", { plugin: "glyx.todo", id: "add", text: "x", gesture: true });
  assert.equal(asks(clicked), false);
  assert.equal(direct(clicked), false);
  assert.equal(await dialog(clicked, ui, L), null);
  // The main window runs it after the host's check (main.js answer() -> extensions.js afterCall).
  const main = read("src/main.js");
  // A window's calls come from its screen's frame entry, seen while the window is not minimized,
  // so they are not taken for a hidden frame's (a screen may run on the app's own instance, whose
  // frame is a hidden one); a page nobody sees, and the companion, are asked about (frame-calls.js).
  assert.match(main, /afterCall: \(\.\.\.a\) => ext\.afterCall\(\.\.\.a\)/);
  assert.match(read("src/frame-calls.js"), /result = await deps\.afterCall\(w, m, result, !seen \|\| \(f\.kind === "companion" && m\.method === "commands\.run"\)\);\s+reply\(\{ id: m\.id, ok: true, result \}\);/);
  assert.match(read("src/screen.js"), /const seen = \(\) => state\.visible && \(surface === "window" \|\| windowSeen\(\)\);/);
  assert.match(read("src/extensions.js"), /afterCall: \(w, m, result, hidden = false\) => \(m\.method === "commands\.run" \? runFor\(w, m\.args, result, hidden\) : m\.method === "card\.add" \? addCard\(w, m\.args, result, hidden\) : result\)/);
});

test("a card of the app's own package (host.addCard) is placed by the main window, never from the window", async () => {
  const ui = { toast: async () => false, confirm: async () => true };
  // From a click or not: the main window comes up and asks there (add-card.js); with no gesture it
  // refuses, NO_GESTURE, and the window asks nothing of its own.
  for (const gesture of [true, false]) {
    const add = msg("card.add", { config: { name: "n1" }, title: "Shopping", gesture });
    assert.equal(direct(add), false, "never plugin_call from the window (screen.rs shell_only)");
    assert.equal(asks(add), false);
    assert.equal(await dialog(add, ui), null);
  }
});

test("a window shows its app's error line, as a page screen does", () => {
  const screen = read("src/screen.js");
  const win = screen.slice(screen.indexOf("function windowTransport"));
  assert.match(win, /status: \(m, env\) => \{[\s\S]{0,300}send\(\{ type: "status", error: m\.status === "error" \? \(env\.errorText\?\.\(s\.w,/);
  const page = read("src/screen-window.js");
  assert.match(page, /d\.type === "status"[\s\S]{0,300}err\.hidden = !d\.error/);
  assert.match(page, /err\.setAttribute\("role", "alert"\)/);
});

test("a window left from a screen closed while it opened goes", () => {
  const screen = read("src/screen.js");
  // Only a window session hears a window; a hello nobody asked for closes that window.
  assert.match(screen, /x\.label === d\.label && x\.surface === "window"/);
  assert.match(screen, /d\.type === "hello".*invoke\("screen_window_close", \{ label: d\.label, plugin: "", forget: false \}\)/);
  const rs = read("src-tauri/src/screen.rs");
  const close = rs.slice(rs.indexOf("pub async fn screen_window_close"));
  assert.match(close.slice(0, 600), /cancel_opening\(&label\);\s+if app\.get_webview_window/);
  assert.equal([...rs.matchAll(/if opening\.cancelled\(\)/g)].length, 2, "after waiting for the last window, and after building");
});

test("the window learns its frame and widget from each load, and never runs screen.js", () => {
  const screen = read("src/screen.js");
  const loads = [...screen.matchAll(/send\(\{ type: "load"[^}]*\}\)/g)].map((m) => m[0]);
  assert.equal(loads.length, 2);
  for (const l of loads) assert.match(l, /frame: s\.frame, instance: s\.w\.id/);
  const win = read("src/screen-window.js");
  assert.match(win, /from "\.\/screen-calls\.js"/);
  assert.doesNotMatch(win, /from "\.\/screen\.js"/);
  assert.doesNotMatch(win, /newFrame/, "the frame id is the main window's");
});

test("a window's app asks one question at a time, and at most as often a minute as a card", async () => {
  let t = 0;
  const L = askLimits(() => t);
  const waiting = [];
  const ui = { toast: async () => false, confirm: () => new Promise((r) => waiting.push(r)) };
  const first = dialog(msg("confirm", { text: "Delete it?" }), ui, L);
  // While it waits: a second question, or a link with no gesture, is BUSY; nothing more is drawn.
  assert.equal((await dialog(msg("confirm", { text: "And this?" }), ui, L)).error.code, "BUSY");
  assert.equal((await dialog(msg("openUrl", { url: "https://example.com", gesture: false }), ui, L)).error.code, "BUSY");
  assert.equal(waiting.length, 1);
  waiting.shift()(true);
  assert.equal((await first).result, true);
  // The three counted against the minute's questions; two more may come, then RATE_LIMITED.
  for (let i = 0; i < ASK_PER_MIN - 3; i++) {
    const p = dialog(msg("confirm", { text: `q${i}` }), ui, L);
    waiting.shift()(false);
    assert.equal((await p).ok, true);
  }
  assert.deepEqual((await dialog(msg("confirm", { text: "more" }), ui, L)).error.code, "RATE_LIMITED");
  for (let i = 0; i < ASK_PER_MIN; i++) assert.equal((await dialog(msg("toast", { text: `t${i}` }), ui, L)).ok, true);
  assert.equal((await dialog(msg("toast", { text: "more" }), ui, L)).error.code, "RATE_LIMITED");
  // A minute later it may again.
  t = 61000;
  assert.equal((await dialog(msg("toast", { text: "later" }), ui, L)).ok, true);
  // The window uses the module's own limits (one app per window).
  assert.match(read("src/screen-window.js"), /dialog\(m, ui\)/);
});
