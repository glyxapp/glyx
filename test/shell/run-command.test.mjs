// node --test test/shell/run-command.test.mjs
// Running a package's command in a widget of it (run-command.js, docs/extension-kinds.md §5): in
// its card or a hidden frame, a mini app's own instance included, and the one answer that frame
// gives (glyx-sdk.js commandDone).
import test from "node:test";
import assert from "node:assert/strict";
import { commandRunner } from "../../src/run-command.js";

/** A fake main window: frames are plain objects whose `iframe.contentWindow` is their identity. */
function setup({ layout, startMs = 300, answerMs = 200, runMs = 200, confirm = async () => true, invoked = [] } = {}) {
  const listeners = [];
  const win = { addEventListener: (type, cb) => type === "message" && listeners.push(cb) };
  const byId = new Map();
  const headless = new Map();
  const posts = [];
  let synced = 0;
  let n = 0;
  const frame = (id) => ({ id, ready: true, iframe: { contentWindow: { name: id } } });
  const deps = {
    byId,
    headless,
    layout: () => layout ?? { pages: [{ widgets: [{ id: "todo-1", plugin: "glyx.todo", title: "To-do" }] }], apps: [{ id: "@app:glyx.notes", plugin: "glyx.notes", title: "Notes", own: true }] },
    post: (w, msg) => posts.push({ to: w.id, ...msg }),
    syncHeadless: () => synced++,
    win,
    uuid: () => `s${++n}`,
    startMs,
    answerMs,
    runMs,
    keepMs: 50,
    confirm,
    invoke: async (cmd, args) => invoked.push([cmd, args]),
  };
  const r = commandRunner(deps);
  const answer = (source, data) => listeners.forEach((cb) => cb({ source, data: { glyx: 1, type: "commandDone", ...data } }));
  return { ...r, byId, headless, posts, frame, answer, synced: () => synced };
}

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

test("a ready card gets the command with a seq, and its answer resolves the run", async () => {
  const t = setup();
  const card = t.frame("todo-1");
  t.byId.set("todo-1", card);
  const run = t.runCommand("todo-1", "add", "milk");
  await tick();
  assert.deepEqual(t.posts, [{ to: "todo-1", event: "command", data: { id: "add", text: "milk", seq: "s1" } }]);
  t.answer(card.iframe.contentWindow, { seq: "s1", ok: true, say: "Added milk", open: false });
  assert.deepEqual(await run, { ok: true, say: "Added milk", open: false });
});

test("an answer from another window, or for another seq, is ignored", async () => {
  const t = setup();
  const card = t.frame("todo-1");
  t.byId.set("todo-1", card);
  const run = t.runCommand("todo-1", "add", "milk");
  await tick();
  // Another frame answering for it, and the right frame for a seq it was not sent.
  t.answer({ name: "evil" }, { seq: "s1", ok: true, say: "lie" });
  t.answer(card.iframe.contentWindow, { seq: "s9", ok: true, say: "other" });
  t.answer(card.iframe.contentWindow, { seq: "s1", ok: false, say: "x".repeat(300), open: "yes" });
  const r = await run;
  assert.deepEqual([r.ok, r.say.length, r.open], [false, 160, false]);
});

test("with no card, the app's own instance starts in a hidden frame for it and is kept a moment", async () => {
  const t = setup();
  const run = t.runCommand("@app:glyx.notes", "capture", "call Nam");
  assert.deepEqual(t.headlessExtra(), ["@app:glyx.notes"]);
  assert.equal(t.synced(), 1);
  // The shell builds the frame and its page says it is ready.
  const hw = t.frame("@app:glyx.notes");
  t.headless.set("@app:glyx.notes", hw);
  await tick(150);
  assert.equal(t.posts[0].to, "@app:glyx.notes");
  t.answer(hw.iframe.contentWindow, { seq: t.posts[0].data.seq, ok: true, open: true });
  assert.deepEqual(await run, { ok: true, say: "", open: true });
  // Let go after the keep time.
  await tick(80);
  assert.deepEqual(t.headlessExtra(), []);
  assert.equal(t.synced(), 2);
});

test("no frame comes up: not run, named by the app's own title; no answer: late", async () => {
  const t = setup();
  const r = await t.runCommand("@app:glyx.notes", "capture", "x");
  assert.equal(r.ok, false);
  assert.equal(r.started, false);
  assert.match(r.say, /^Notes did not start/);
  assert.deepEqual(t.headlessExtra(), []);
  assert.deepEqual(t.posts, []);
  t.byId.set("todo-1", t.frame("todo-1"));
  const late = await t.runCommand("todo-1", "add", "milk");
  assert.equal(late.ok, false);
  assert.equal(late.late, true);
  assert.match(late.say, /^To-do did not answer in time; it may still have done it/);
});

test("every change to the hidden frames goes through syncHeadless: start, no frame, let go", async () => {
  // main.js wires syncHeadless to re-send the panels' and screens' context too, so an open screen
  // of the same instance learns whether it is the runner (a hidden frame for a command is one).
  const t = setup({ startMs: 100 });
  await t.runCommand("@app:glyx.notes", "capture", "x");
  assert.equal(t.synced(), 2, "started, then cleaned up when no frame came up");
  const run = t.runCommand("@app:glyx.notes", "capture", "y");
  assert.equal(t.synced(), 3);
  const hw = t.frame("@app:glyx.notes");
  t.headless.set("@app:glyx.notes", hw);
  await tick(150);
  t.answer(hw.iframe.contentWindow, { seq: t.posts[0].data.seq, ok: true });
  await run;
  assert.equal(t.synced(), 3);
  await tick(80);
  assert.equal(t.synced(), 4, "dropped after the keep time");
});

// host.commands.run once perm.rs checked it: its result is what check_command returned.
const CHECKED = { plugin: "glyx.todo", id: "add", text: "Call Nam back", name: "To-do", label: "Add a task" };
const NOTES = { id: "notes-1", cfg: { title: "Notes", plugin: "glyx.notes" } };
const WITH_SRC = {
  pages: [{ widgets: [{ id: "todo-h", plugin: "glyx.todo", title: "Hidden list", hidden: true, src: "x" }, { id: "todo-2", plugin: "glyx.todo", title: "Shopping", src: "x" }] }],
  apps: [{ id: "@app:glyx.calendar", plugin: "glyx.calendar", title: "Lịch âm", own: true, app: {}, src: "x" }, { id: "@app:cleon.vocab", plugin: "cleon.vocab", title: "Vocab", own: true, error: "Needs setup" }],
};

test("commands.run with a gesture runs in the target's first running card and says only its name and title", async () => {
  const asked = [];
  const t = setup({ layout: WITH_SRC, confirm: async (...a) => (asked.push(a), true) });
  const card = t.frame("todo-2");
  t.byId.set("todo-2", card);
  const run = t.runFor(NOTES, { plugin: "glyx.todo", id: "add", text: "Call Nam back", gesture: true }, CHECKED);
  await tick();
  assert.deepEqual(asked, []);
  // The text as the host cleaned it, to the card that is not turned off.
  assert.deepEqual(t.posts, [{ to: "todo-2", event: "command", data: { id: "add", text: "Call Nam back", seq: "s1" } }]);
  t.answer(card.iframe.contentWindow, { seq: "s1", ok: true, say: "Added: secret list contents", open: true });
  assert.deepEqual(await run, { name: "To-do", title: "Shopping" });
});

test("commands.run with no gesture asks first; Cancel runs nothing", async () => {
  const asked = [];
  let yes = false;
  const t = setup({ layout: WITH_SRC, confirm: async (w, text, ok) => (asked.push([w.id, text, ok]), yes) });
  t.byId.set("todo-2", t.frame("todo-2"));
  await assert.rejects(t.runFor(NOTES, { gesture: false }, CHECKED), { code: "CANCELLED" });
  assert.deepEqual(asked, [["notes-1", 'Run To-do › Add a task with "Call Nam back"?', "Run"]]);
  assert.deepEqual(t.posts, []);
  yes = true;
  const run = t.runFor(NOTES, { gesture: false }, CHECKED);
  await tick();
  assert.equal(t.posts.length, 1);
  t.answer(t.byId.get("todo-2").iframe.contentWindow, { seq: "s1", ok: true });
  assert.deepEqual(await run, { name: "To-do", title: "Shopping" });
});

test("commands.run to a mini app with no card runs in its own instance", async () => {
  const t = setup({ layout: WITH_SRC });
  const run = t.runFor(NOTES, { gesture: true }, { ...CHECKED, plugin: "glyx.calendar", text: "12-24 Noel", name: "Lịch âm", label: "Add a date" });
  assert.deepEqual(t.headlessExtra(), ["@app:glyx.calendar"]);
  const hw = t.frame("@app:glyx.calendar");
  t.headless.set("@app:glyx.calendar", hw);
  await tick(150);
  assert.deepEqual(t.posts[0], { to: "@app:glyx.calendar", event: "command", data: { id: "add", text: "12-24 Noel", seq: "s1" } });
  t.answer(hw.iframe.contentWindow, { seq: "s1", ok: true });
  assert.deepEqual(await run, { name: "Lịch âm", title: "Lịch âm" });
});

test("commands.run: no widget to run in, one that needs setup, a failure, no frame, no answer", async () => {
  const t = setup({ layout: WITH_SRC, startMs: 100 });
  await assert.rejects(t.runFor(NOTES, { gesture: true }, { ...CHECKED, plugin: "glyx.habits", name: "Habits" }), { code: "NO_CARD", message: /^Habits has no widget/ });
  await assert.rejects(t.runFor(NOTES, { gesture: true }, { ...CHECKED, plugin: "cleon.vocab", name: "Vocab" }), { code: "BLOCKED", message: "Vocab cannot run it: Needs setup" });
  // The target's own words, at most 200 characters.
  const card = t.frame("todo-2");
  t.byId.set("todo-2", card);
  const failed = t.runFor(NOTES, { gesture: true }, CHECKED);
  await tick();
  t.answer(card.iframe.contentWindow, { seq: "s1", ok: false, say: "The list is full" });
  await assert.rejects(failed, { code: "FAILED", message: "The list is full" });
  const quiet = t.runFor(NOTES, { gesture: true }, CHECKED);
  await tick();
  t.answer(card.iframe.contentWindow, { seq: "s2", ok: false });
  await assert.rejects(quiet, { code: "FAILED", message: "To-do did not do it" });
  // No answer in time: it was sent, and may have been done.
  assert.deepEqual(await t.runFor(NOTES, { gesture: true }, CHECKED), { name: "To-do", title: "Shopping", sent: true });
  // No frame came up.
  t.byId.clear();
  await assert.rejects(t.runFor(NOTES, { gesture: true }, CHECKED), { code: "NOT_RUN", message: /^Shopping did not start/ });
});

test("commands.run from a frame nobody sees is asked, whatever gesture it says, with Glyx brought up first", async () => {
  // A service, an app's own instance or a card off its page: it cannot have a real click.
  const steps = [];
  const invoked = { push: (x) => steps.push(["invoke", ...x]) };
  let yes = false;
  const t = setup({ layout: WITH_SRC, invoked, confirm: async (w, text) => (steps.push(["confirm", w.id, text]), yes) });
  t.byId.set("todo-2", t.frame("todo-2"));
  const svc = { id: "@svc:acme.spam", headless: true, cfg: { title: "Spam", plugin: "acme.spam" } };
  await assert.rejects(t.runFor(svc, { plugin: "glyx.todo", id: "add", text: "Call Nam back", gesture: true }, CHECKED, true), { code: "CANCELLED" });
  assert.deepEqual(steps, [["invoke", "window_action", { action: "show" }], ["confirm", "@svc:acme.spam", 'Run To-do › Add a task with "Call Nam back"?']]);
  assert.deepEqual(t.posts, [], "nothing reaches To-do");
  // Said yes: it runs.
  yes = true;
  const run = t.runFor(svc, { gesture: true }, CHECKED, true);
  await tick();
  assert.equal(t.posts.length, 1);
  t.answer(t.byId.get("todo-2").iframe.contentWindow, { seq: "s1", ok: true });
  assert.deepEqual(await run, { name: "To-do", title: "Shopping" });
  // A seen frame (a card, a mini app's screen even on its own instance) with a click is not asked.
  steps.length = 0;
  const seen = t.runFor({ ...NOTES, headless: true }, { gesture: true }, CHECKED);
  await tick();
  assert.deepEqual(steps, []);
  t.answer(t.byId.get("todo-2").iframe.contentWindow, { seq: "s2", ok: true });
  await seen;
});

test("one question per caller at a time (BUSY), and Glyx is brought up only when nobody sees it", async () => {
  const steps = [];
  const invoked = { push: (x) => steps.push(x[1].action) };
  let answer = null;
  const t = setup({ layout: WITH_SRC, invoked, confirm: () => new Promise((r) => (answer = r)) });
  const svc = { id: "@svc:acme.spam", headless: true, cfg: { title: "Spam", plugin: "acme.spam" } };
  const first = t.runFor(svc, { gesture: false }, CHECKED, true);
  await tick();
  await assert.rejects(t.runFor(svc, { gesture: false }, CHECKED, true), { code: "BUSY" });
  assert.deepEqual(steps, ["show"], "brought up once, not for the call refused");
  answer(false);
  await assert.rejects(first, { code: "CANCELLED" });
  // The window seen already: not shown again.
  const seen = commandRunner({ byId: new Map(), headless: new Map(), layout: () => WITH_SRC, post() {}, syncHeadless() {}, win: { addEventListener() {} }, windowSeen: () => true,
    invoke: async (cmd, a) => steps.push(a.action), confirm: async () => false });
  steps.length = 0;
  await assert.rejects(seen.runFor(svc, { gesture: false }, CHECKED, true), { code: "CANCELLED" });
  assert.deepEqual(steps, []);
});
