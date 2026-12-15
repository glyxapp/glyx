// node --test test/shell/frame-calls.test.mjs
// The calls of plugin pages the shell answers (src/frame-calls.js): a link or another package's
// command from a page nobody sees is asked about whatever its `gesture` says, the pet never
// runs a command without asking, a page has one question waiting at a time and at most five a
// minute, a hidden frame asks nothing, and a shared storage key reaches the plugin's other pages.
import test from "node:test";
import assert from "node:assert/strict";

globalThis.window = { __TAURI__: { core: { invoke: async () => null } } };
const { callAnswerer, ASK_PER_MIN } = await import("../../src/frame-calls.js");
const { addFrame } = await import("../../src/frame-registry.js");

/** An answerer with fake dialogs; `asked` holds the questions, `invoked` the host's calls, `after` afterCall's `hidden`. */
function setup({ yes = true, now = () => 0 } = {}) {
  const log = { asked: [], invoked: [], after: [], toasts: [] };
  // Questions waiting, answered in the order they were asked.
  const waiting = [];
  const calls = callAnswerer({
    now,
    invoke: async (cmd, a) => (log.invoked.push(a.method), { ok: true }),
    ask: (text) => (log.asked.push(text), yes === "wait" ? new Promise((r) => waiting.push(r)) : Promise.resolve(yes)),
    toast: async (text) => (log.toasts.push(text), false),
    videoCall: async () => null,
    saveOptions: async () => true,
    afterCall: async (w, m, result, hidden) => (log.after.push([m.method, hidden]), result),
  });
  return { calls, log, release: (v) => waiting.shift()(v) };
}

/** A frame of `kind`, seen or not; `replies` what its page got. */
function frame(kind, { seen = true, id = "w1", plugin = "p" } = {}) {
  const f = { kind, w: { id, cfg: { plugin, title: "Feed" } }, replies: [], seen: () => seen, frame: () => `${kind}:1`, ready: () => true, win: () => null, post() {} };
  return f;
}
const ask = async (calls, f, method, args = {}, id = 1) => {
  await calls.answer(f, { id, method, args }, (r) => f.replies.push(r));
  return f.replies.at(-1);
};

test("a link from a page someone sees opens at once with a gesture; from one nobody sees it is asked about", async () => {
  const { calls, log } = setup({ yes: false });
  const card = frame("card");
  assert.equal((await ask(calls, card, "openUrl", { url: "https://a", gesture: true })).ok, true);
  assert.deepEqual(log.asked, []);
  // A hidden frame, a parked card, a panel in a hidden window: whatever their gesture says.
  for (const f of [frame("headless", { seen: false }), frame("card", { seen: false }), frame("panel", { seen: false })]) {
    const r = await ask(calls, f, "openUrl", { url: "https://b", gesture: true });
    assert.equal(r.ok, false);
    assert.equal(r.error.code, "CANCELLED");
  }
  assert.equal(log.asked.length, 3);
  assert.match(log.asked[0], /^Feed: Open https:\/\/b in your browser\?$/);
  assert.deepEqual(log.invoked, ["openUrl"]);
});

test("a command from a page nobody sees, or from the pet, counts as hidden", async () => {
  const { calls, log } = setup();
  await ask(calls, frame("card"), "commands.run", { gesture: true });
  await ask(calls, frame("screen", { seen: false }), "commands.run", { gesture: true });
  await ask(calls, frame("pet"), "commands.run", { gesture: true });
  await ask(calls, frame("pet"), "storage.get", {});
  assert.deepEqual(log.after, [["commands.run", false], ["commands.run", true], ["commands.run", true], ["storage.get", false]]);
});

test("one question per widget at a time (BUSY); a hidden frame may not ask (NO_GESTURE)", async () => {
  const { calls, log, release } = setup({ yes: "wait" });
  const card = frame("card");
  const first = ask(calls, card, "confirm", { text: "Delete it?" }, 1);
  const second = await ask(calls, card, "confirm", { text: "And this?" }, 2);
  assert.equal(second.error.code, "BUSY");
  // Another widget may ask meanwhile.
  const other = frame("card", { id: "w2" });
  const third = ask(calls, other, "confirm", { text: "Mine?" }, 3);
  release(true);
  assert.equal((await first).result, true);
  release(false);
  assert.equal((await third).result, false);
  assert.equal(log.asked.length, 2);
  // Done: the widget may ask again.
  const again = setup();
  assert.equal((await ask(again.calls, card, "confirm", { text: "Again?" })).result, true);
  const hidden = await ask(calls, frame("headless", { seen: false }), "confirm", { text: "Hm?" });
  assert.equal(hidden.error.code, "NO_GESTURE");
  // A command's question is the same kind of question: one at a time with host.confirm's.
  const busy = setup({ yes: "wait" });
  const pending = busy.calls.confirmOnce(card.w, "Run it?", "Run");
  await assert.rejects(busy.calls.confirmOnce(card.w, "Run it again?", "Run"), (e) => e.code === "BUSY");
  busy.release(true);
  assert.equal(await pending, true);
});

test(`at most ${ASK_PER_MIN} questions and ${ASK_PER_MIN} toasts a minute per widget`, async () => {
  let t = 0;
  const { calls, log } = setup({ now: () => t });
  const card = frame("card");
  for (let i = 0; i < ASK_PER_MIN; i++) assert.equal((await ask(calls, card, "toast", { text: `t${i}` })).ok, true);
  assert.equal((await ask(calls, card, "toast", { text: "more" })).error.code, "RATE_LIMITED");
  for (let i = 0; i < ASK_PER_MIN; i++) assert.equal((await ask(calls, card, "confirm", { text: `q${i}` })).ok, true);
  assert.equal((await ask(calls, card, "confirm", { text: "more" })).error.code, "RATE_LIMITED");
  // Another widget has its own; a minute later this one may again.
  assert.equal((await ask(calls, frame("card", { id: "w2" }), "toast", { text: "x" })).ok, true);
  t = 61000;
  assert.equal((await ask(calls, card, "toast", { text: "later" })).ok, true);
  assert.equal(log.toasts.length, ASK_PER_MIN + 2);
});

test("a shared storage key reaches the plugin's other pages, a parked card too, not the one that wrote", async () => {
  const { calls } = setup();
  const got = [];
  const mk = (kind, id, parked = false) => {
    const f = { kind, w: { id, cfg: { plugin: "glyx.todo", title: "To-do" } }, ready: () => true, parked: () => parked, seen: () => !parked, frame: () => `${kind}:${id}`, win: () => null, post: (m) => got.push([kind, id, m.event]) };
    f.remove = addFrame(f);
    return f;
  };
  const card = mk("card", "todo-1");
  const parked = mk("card", "todo-2", true);
  const panel = mk("panel", "todo-1");
  try {
    await calls.answer(panel, { id: 1, method: "storage.set", args: { key: "list", value: 1 } }, () => {});
    assert.deepEqual(got, [["card", "todo-1", "storage"], ["card", "todo-2", "storage"]]);
    got.length = 0;
    await calls.answer(card, { id: 2, method: "storage.set", args: { key: "mine", value: 1, scope: "widget" } }, () => {});
    assert.deepEqual(got, [], "a widget's own key is nobody else's");
  } finally {
    [card, parked, panel].forEach((f) => f.remove());
  }
});

test("a live preview opens no link, runs no command and places no card; its other calls go on", async () => {
  const { previewRefusal } = await import("../../src/frame-calls.js");
  for (const method of ["openUrl", "commands.run", "card.add"]) assert.equal(previewRefusal(method)?.code, "UNSUPPORTED", method);
  for (const method of ["state.get", "fetch", "config", "source.claim"]) assert.equal(previewRefusal(method), null, method);
  // lab.js previewCard (Add widget, the size tiles, the Widget lab) asks before any call reaches the host.
  const { readFileSync } = await import("node:fs");
  const lab = readFileSync(new URL("../../src/lab.js", import.meta.url), "utf8");
  const card = lab.slice(lab.indexOf("export function previewCard"));
  assert.ok(card.indexOf("previewRefusal(m.method)") > 0 && card.indexOf("previewRefusal(m.method)") < card.indexOf('invoke("plugin_call"'));
  // No tile of a picker is its widget's runner unless it says so (lab.js shelf: the first card).
  assert.match(card, /reload = 0, runner = false \}/);
});

test("an option a page picks (host.actions.choose) waits its turn with the widget's other option changes, check and save", async () => {
  // Each save is held until released, so the order the checks and the saves go is seen.
  const order = [];
  const held = [];
  const calls = callAnswerer({
    now: () => 0,
    invoke: async (cmd, a) => (order.push(`check ${JSON.stringify(a.args.patch)}`), a.args.patch),
    ask: async () => true,
    toast: async () => false,
    videoCall: async () => null,
    saveOptions: (w, patch) => new Promise((r) => held.push(() => (order.push(`save ${JSON.stringify(patch)}`), r(true)))),
    afterCall: async (w, m, result) => result,
  });
  const card = frame("card");
  const flush = () => new Promise((r) => setTimeout(r, 0));
  // A pick from the title bar, then the page's own config.patch, then another pick.
  const a = calls.patchOption(card.w, "mode", "a");
  const b = ask(calls, card, "config.patch", { patch: { mode: "b" } });
  const c = calls.patchOption(card.w, "mode", "c");
  await flush();
  assert.deepEqual(order, ['check {"mode":"a"}'], "the next check waits for the first save");
  for (let i = 0; i < 3; i++) {
    held.shift()();
    await flush();
  }
  assert.deepEqual(order, ['check {"mode":"a"}', 'save {"mode":"a"}', 'check {"mode":"b"}', 'save {"mode":"b"}', 'check {"mode":"c"}', 'save {"mode":"c"}']);
  assert.equal(await a, true);
  assert.equal((await b).ok, true);
  assert.equal(await c, true);
  // Another widget's options do not wait on these.
  const other = calls.patchOption(frame("card", { id: "w2" }).w, "mode", "x");
  await flush();
  assert.equal(order.at(-1), 'check {"mode":"x"}');
  held.shift()();
  assert.equal(await other, true);
});

test("a permission asked back, receiving on the LAN turned on or off: only from a click in a page someone sees", async () => {
  const { calls, log } = setup();
  for (const method of ["permissions.request", "lan.askReceive", "lan.stopReceiving"]) {
    for (const [f, gesture] of [[frame("card"), false], [frame("card", { seen: false }), true], [frame("headless", { seen: false }), true]]) {
      const r = await ask(calls, f, method, { perm: "keys", gesture });
      assert.equal(r.error?.code, "NO_GESTURE", `${method} from ${f.kind}`);
    }
    assert.equal((await ask(calls, frame("panel"), method, { perm: "keys", gesture: true })).ok, true, method);
  }
  // The host asks the user in its own dialog: the shell asks nothing of its own.
  assert.deepEqual(log.asked, []);
  assert.deepEqual(log.invoked, ["permissions.request", "lan.askReceive", "lan.stopReceiving"]);
});
