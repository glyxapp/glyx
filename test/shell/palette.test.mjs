// node --test test/shell/palette.test.mjs
// The command palette (src/palette.js, docs/extension-kinds.md §5): a prefix runs a package's
// command from one line, the palette waits for its answer and keeps the text when it fails, and
// quick (Ctrl+Shift+G from another app) it goes back to that app once done, or on Esc.
import test from "node:test";
import assert from "node:assert/strict";

// Just enough of a page for palette.js: elements with attributes, children, listeners and a value.
const node = (tag) => {
  const n = {
    tag, attrs: {}, children: [], value: "", placeholder: "", readOnly: false, removed: false,
    setAttribute(k, v) {
      n.attrs[k] = v;
      if (k === "placeholder") n.placeholder = v;
    },
    addEventListener(type, f) {
      n[`on${type}`] = f;
    },
    append: (...c) => n.children.push(...c),
    replaceChildren: (...c) => (n.children = c),
    remove: () => (n.removed = true),
    focus() {},
    querySelector: (sel) => (sel === ".on" ? n.children.find((c) => c.attrs?.class?.split(" ").includes("on")) && { scrollIntoView() {} } : null),
  };
  Object.defineProperty(n, "textContent", {
    get: () => n.children.map((c) => (typeof c === "string" ? c : c.textContent)).join(""),
    set: (v) => (n.children = [String(v)]),
  });
  return n;
};
const win = node("div");
globalThis.document = { createElement: node, getElementById: () => win };
// The main window's blur (the user went to another app): the palette listens on window.
const blurs = new Set();
globalThis.addEventListener = (type, f) => type === "blur" && blurs.add(f);
globalThis.removeEventListener = (type, f) => type === "blur" && blurs.delete(f);
const blur = () => [...blurs].forEach((f) => f());

const { openPalette } = await import("../../src/palette.js");

const NOTES = "@app:glyx.notes";
const plugins = {
  "glyx.notes": {
    name: "Notes",
    contributes: {
      commands: [
        { id: "capture", label: "Add to Notes inbox", prefix: ["note", "ghi"], input: { placeholder: "Text" } },
        // As a vi user sees it: its label starts with the other command's prefix word.
        { id: "today", label: "Ghi chú hôm nay", prefix: ["today", "homnay"], input: { optional: true } },
      ],
    },
  },
  "glyx.todo": { name: "To-do", contributes: { commands: [{ id: "add", label: "Add a task", prefix: ["todo"], input: { placeholder: "The task" } }] } },
};
const layout = {
  pages: [{ name: "Home", widgets: [] }],
  apps: [{ id: NOTES, plugin: "glyx.notes", title: "Notes", app: { name: "Notes", surfaces: ["page", "window"] }, src: "http://plugin.localhost/glyx.notes/index.html", own: true }],
};

/**
 * A palette with a fake env: `answers` are what runCommand resolves to, in order (a function:
 * called); `opened`, what openApp resolves to (default: where it was asked to open).
 */
async function palette({ quick = false, answers = [], opened, lay = layout, plugs = plugins } = {}) {
  const log = [];
  const pending = [];
  const env = {
    invoke: async (cmd) => (cmd === "plugin_manifests" ? plugs : null),
    layout: () => lay,
    goPage: (i) => log.push(["goPage", i]),
    addWidget: () => log.push(["addWidget"]),
    settings: () => log.push(["settings"]),
    gallery: () => log.push(["gallery"]),
    launcher: () => log.push(["launcher"]),
    theme: () => log.push(["theme"]),
    refresh: () => log.push(["refresh"]),
    openApp: async (id, surface) => {
      log.push(["openApp", id, surface ?? null]);
      if (typeof opened === "function") return opened();
      return opened !== undefined ? opened : surface === "window" ? "window" : "page";
    },
    runCommand: (id, cmd, text) => {
      log.push(["run", id, cmd, text]);
      const a = answers.shift();
      if (a === "wait") return new Promise((resolve) => pending.push(resolve));
      return Promise.resolve(typeof a === "function" ? a() : a);
    },
    notify: (m) => log.push(["notify", m]),
    back: () => log.push(["back"]),
    hide: () => log.push(["hide"]),
    stay: () => log.push(["stay"]),
  };
  win.children = [];
  await openPalette(env, { quick });
  const [scrim, box] = win.children;
  const [q, list, hint] = box.children;
  const key = (k, more = {}) => q.onkeydown({ key: k, preventDefault() {}, stopPropagation() {}, ...more });
  const type = (s) => ((q.value = s), q.oninput());
  const rows = () => list.children.map((r) => [r.children[0].textContent, typeof r.children[1] === "object" ? r.children[1].textContent : ""]);
  const settle = () => new Promise((r) => setTimeout(r, 0));
  return { env, log, pending, q, list, hint, scrim, box, key, type, rows, settle, closed: () => box.removed };
}

test("a prefix gives its command first, with the text it will send", async () => {
  const p = await palette();
  assert.match(p.q.placeholder, /^Type a command, or note: …$/);
  p.type("note: call Nam back");
  assert.deepEqual(p.rows()[0], ["Add to Notes inbox", "Notes · “call Nam back”"]);
  p.type("ghi mua sữa");
  assert.deepEqual(p.rows()[0], ["Add to Notes inbox", "Notes · “mua sữa”"]);
  // To-do has no card and no app of its own: its row says so and does not run.
  p.type("todo: buy milk");
  assert.deepEqual(p.rows()[0], ["Add a task", "To-do: add its widget first"]);
  p.key("Enter");
  assert.equal(p.log.filter((x) => x[0] === "run").length, 0);
  // A word that is not a prefix finds commands as before.
  p.type("settings");
  assert.deepEqual(p.rows(), [["Open Settings", "Glyx"]]);
  p.key("Escape");
  assert.ok(p.closed());
  assert.deepEqual(p.log, [], "Esc of Glyx's own palette goes back nowhere");
});

test("a plugin's name finds its commands in every language it has", async () => {
  // As settings/mod.rs sends it to a Vietnamese Windows: the name in that language, every one in `texts`.
  const plugs = { "glyx.todo": { name: "Việc cần làm", texts: { name: { en: "To-do", vi: "Việc cần làm" } }, contributes: { commands: [{ id: "add", label: { en: "Add a task", vi: "Thêm việc" } }] } } };
  const p = await palette({ plugs });
  // The label in the computer's language (text.js), whichever runs the test.
  const label = navigator.language.startsWith("vi") ? "Thêm việc" : "Add a task";
  for (const typed of ["to-do", "việc cần", "add a task", "thêm việc"]) {
    p.type(typed);
    assert.deepEqual(p.rows()[0]?.[0], label, typed);
  }
  p.key("Escape");
  assert.ok(p.closed());
});

test("quick: done, the palette closes and goes back to the other app", async () => {
  const p = await palette({ quick: true, answers: ["wait"] });
  p.type("note: call Nam back");
  p.key("Enter");
  assert.deepEqual(p.log, [["run", NOTES, "capture", "call Nam back"]]);
  // While it runs it says so, and keeps the keys.
  assert.deepEqual(p.rows(), [["Sending to Notes…", "Add to Notes inbox"]]);
  assert.equal(p.q.readOnly, true);
  p.key("Enter");
  assert.equal(p.log.length, 1, "Enter while it runs runs nothing more");
  p.pending[0]({ ok: true, say: "Added to Inbox" });
  await p.settle();
  assert.ok(p.closed());
  assert.deepEqual(p.log.slice(1), [["back"]], "back, with no toast in a window going away");
});

test("not done: the text stays, Enter tries again, typing goes back to the list", async () => {
  const p = await palette({ quick: true, answers: [{ ok: false, say: "Notes did not start" }, { ok: true }] });
  p.type("note: call Nam back");
  p.key("Enter");
  await p.settle();
  assert.equal(p.closed(), false);
  assert.equal(p.q.value, "note: call Nam back");
  assert.equal(p.q.readOnly, false);
  assert.deepEqual(p.rows(), [["Not done: Notes did not start", ""]]);
  assert.equal(p.hint.textContent, "Enter to try again · Esc to close");
  assert.ok(!p.log.some((x) => x[0] === "back"), "it stays in Glyx to be tried again");
  p.key("Enter");
  await p.settle();
  assert.deepEqual(p.log.filter((x) => x[0] === "run"), [["run", NOTES, "capture", "call Nam back"], ["run", NOTES, "capture", "call Nam back"]]);
  assert.ok(p.closed());
  assert.deepEqual(p.log.at(-1), ["back"]);
});

test("not done, then edited: the list is back with the new text", async () => {
  const p = await palette({ answers: [{ ok: false, say: "No" }] });
  p.type("note: x");
  p.key("Enter");
  await p.settle();
  p.type("note: y");
  assert.deepEqual(p.rows()[0], ["Add to Notes inbox", "Notes · “y”"]);
  p.key("Escape");
  assert.ok(p.closed());
});

test("Esc or the scrim of a quick palette goes back", async () => {
  let p = await palette({ quick: true });
  p.key("Escape");
  assert.deepEqual(p.log, [["back"]]);
  p = await palette({ quick: true });
  p.scrim.onclick();
  assert.deepEqual(p.log, [["back"]]);
});

test("quick, Esc while it runs: the way back waits for the answer, and a failure shows Glyx with the text", async () => {
  let p = await palette({ quick: true, answers: ["wait"] });
  p.type("note: call Nam back");
  p.key("Enter");
  p.key("Escape");
  assert.ok(p.closed());
  assert.deepEqual(p.log.slice(1), [], "no back() before the answer");
  p.pending[0]({ ok: false, say: "Notes could not save." });
  await p.settle();
  assert.deepEqual(p.log.slice(1), [["stay"], ["notify", "Not done: Notes could not save. (“call Nam back”)"]]);
  // Done after Esc: back then.
  p = await palette({ quick: true, answers: ["wait"] });
  p.type("note: x");
  p.key("Enter");
  p.key("Escape");
  p.pending[0]({ ok: true, say: "Added to Inbox" });
  await p.settle();
  assert.deepEqual(p.log.slice(1), [["back"]]);
  // Done after Esc, the user gone to another app meanwhile: the main window goes back, the focus stays.
  p = await palette({ quick: true, answers: ["wait"] });
  p.type("note: x");
  p.key("Enter");
  p.key("Escape");
  blur();
  await p.settle();
  p.pending[0]({ ok: true });
  await p.settle();
  assert.deepEqual(p.log.slice(1), [["hide"]]);
  // Not quick, Esc while it runs: a failure is told, nothing else.
  p = await palette({ answers: ["wait"] });
  p.type("note: x");
  p.key("Enter");
  p.key("Escape");
  p.pending[0]({ ok: false, say: "No" });
  await p.settle();
  assert.deepEqual(p.log.slice(1), [["notify", "Not done: No (“x”)"]]);
  assert.equal(blurs.size, 0, "no palette left listening");
});

test("no answer in time: the row says it may have been done, and Enter does not send it again", async () => {
  const late = { ok: false, say: "Notes did not answer in time; it may still have done it.", late: true };
  let p = await palette({ quick: true, answers: [late, { ok: true }] });
  p.type("note: call Nam back");
  p.key("Enter");
  await p.settle();
  assert.deepEqual(p.rows(), [["No answer from Notes: it may have done it", ""]]);
  assert.equal(p.hint.textContent, "Check Notes before trying again · Esc to close");
  p.key("Enter");
  await p.settle();
  assert.equal(p.log.filter((x) => x[0] === "run").length, 1, "Enter is not a one-key retry");
  assert.equal(p.closed(), false);
  // Edited, the text runs again from the list.
  p.type("note: call Nam back!");
  p.key("Enter");
  await p.settle();
  assert.equal(p.log.filter((x) => x[0] === "run").length, 2);
  // After Esc, the notice says the same, with the text.
  p = await palette({ quick: true, answers: ["wait"] });
  p.type("note: x");
  p.key("Enter");
  p.key("Escape");
  p.pending[0](late);
  await p.settle();
  assert.deepEqual(p.log.slice(1), [["stay"], ["notify", "No answer from Notes: it may have done it (“x”)"]]);
});

test("a quick palette left idle while the user is elsewhere becomes Glyx's own", async () => {
  let p = await palette({ quick: true });
  blur();
  await p.settle();
  p.key("Escape");
  assert.ok(p.closed());
  assert.deepEqual(p.log, [], "Esc only closes: no back() hiding Glyx as the user reaches it");
  p = await palette({ quick: true });
  blur();
  await p.settle();
  p.scrim.onclick();
  assert.deepEqual(p.log, []);
  // Ctrl+Shift+G again from another app: quick again.
  p = await palette({ quick: true });
  blur();
  await p.settle();
  await openPalette(p.env, { quick: true });
  p.key("Escape");
  assert.deepEqual(p.log, [["back"]]);
  // A blur that leaves the document the focus (one of Glyx's frames took it) changes nothing.
  p = await palette({ quick: true });
  globalThis.document.hasFocus = () => true;
  blur();
  await p.settle();
  delete globalThis.document.hasFocus;
  p.key("Escape");
  assert.deepEqual(p.log, [["back"]]);
  assert.equal(blurs.size, 0);
});

test("Glyx's own rows stay in Glyx, quick or not", async () => {
  const p = await palette({ quick: true });
  p.type("open settings");
  p.key("Enter");
  assert.deepEqual(p.log, [["settings"]]);
});

test("quick, a mini app opens in its window and only the main window goes back", async () => {
  let p = await palette({ quick: true });
  p.type("open notes");
  assert.equal(p.rows()[0][0], "Open Notes");
  p.key("Enter");
  await p.settle();
  assert.deepEqual(p.log, [["openApp", NOTES, "window"], ["hide"]]);
  // A command that answers { open: true } opens it the same way.
  p = await palette({ quick: true, answers: [{ ok: true, open: true }] });
  p.type("note: x");
  p.key("Enter");
  await p.settle();
  assert.deepEqual(p.log.slice(1), [["openApp", NOTES, "window"], ["hide"]]);
  // Not quick: where it opens is the app's own choice, and what it says is told.
  p = await palette({ answers: [{ ok: true, open: true }, { ok: true, say: "Added to Inbox" }] });
  p.type("note: x");
  p.key("Enter");
  await p.settle();
  assert.deepEqual(p.log.slice(1), [["openApp", NOTES, null]]);
  p = await palette({ answers: [{ ok: true, say: "Added to Inbox" }] });
  p.type("note: x");
  p.key("Enter");
  await p.settle();
  assert.deepEqual(p.log.slice(1), [["notify", "Added to Inbox"]]);
});

test("quick, a mini app that opens on a page or not at all: Glyx stays, or the focus goes back", async () => {
  // The cap's dialog: "Open it in Glyx instead". Glyx stays, as the user chose.
  let p = await palette({ quick: true, opened: "page" });
  p.type("open notes");
  p.key("Enter");
  await p.settle();
  assert.deepEqual(p.log, [["openApp", NOTES, "window"]]);
  // Cancelled, or the window refused: back to the other app, Glyx not left hidden on nothing.
  p = await palette({ quick: true, opened: null });
  p.type("open notes");
  p.key("Enter");
  await p.settle();
  assert.deepEqual(p.log, [["openApp", NOTES, "window"], ["back"]]);
  p = await palette({ quick: true, opened: () => Promise.reject(new Error("boom")) });
  p.type("open notes");
  p.key("Enter");
  await p.settle();
  assert.deepEqual(p.log, [["openApp", NOTES, "window"], ["back"]]);
  // The same after a command that answers { open: true }.
  p = await palette({ quick: true, opened: null, answers: [{ ok: true, open: true }] });
  p.type("note: x");
  p.key("Enter");
  await p.settle();
  assert.deepEqual(p.log.slice(1), [["openApp", NOTES, "window"], ["back"]]);
  p = await palette({ quick: true, opened: "page", answers: [{ ok: true, open: true }] });
  p.type("note: x");
  p.key("Enter");
  await p.settle();
  assert.deepEqual(p.log.slice(1), [["openApp", NOTES, "window"]]);
});

test("a command picked from the list asks for its text, and keeps it when it fails", async () => {
  const p = await palette({ answers: [() => { throw new Error("boom"); }] });
  p.type("inbox");
  assert.equal(p.rows()[0][0], "Add to Notes inbox");
  p.key("Enter");
  assert.equal(p.q.placeholder, "Text");
  p.type("call Nam back");
  p.key("Enter");
  await p.settle();
  assert.deepEqual(p.log, [["run", NOTES, "capture", "call Nam back"]]);
  assert.deepEqual(p.rows(), [["Not done: boom", ""]]);
  assert.equal(p.q.value, "call Nam back");
  // Esc after a failure closes, as the hint says.
  p.key("Escape");
  assert.ok(p.closed());
});

test("Ctrl+Shift+G while Glyx's palette is open makes it quick", async () => {
  const p = await palette();
  await openPalette(p.env, { quick: true });
  assert.equal(win.children.length, 2, "still one palette");
  p.key("Escape");
  assert.deepEqual(p.log, [["back"]]);
});

test("the way back: Glyx shown by the user drops it, a window counts once it is up (source)", async () => {
  const { readFileSync } = await import("node:fs");
  const rs = readFileSync(new URL("../../src-tauri/src/window.rs", import.meta.url), "utf8");
  const toggle = rs.slice(rs.indexOf("pub fn toggle"), rs.indexOf("pub fn apply_mode"));
  assert.match(toggle, /\} else \{[\s\S]*RETURN\.lock\(\)\.unwrap\(\)\.take\(\);[\s\S]*show\(app\);/, "toggle's show branch (Ctrl+Alt+G, the tray) forgets it");
  assert.match(rs, /\.on_tray_icon_event\([\s\S]*toggle\(tray\.app_handle\(\)\)/, "the tray click goes through toggle");
  assert.match(rs, /pub fn palette_stay[\s\S]*?RETURN\.lock\(\)\.unwrap\(\)\.take\(\);\s*show\(app\);/);
  const bridge = readFileSync(new URL("../../src-tauri/src/bridge.rs", import.meta.url), "utf8");
  assert.match(bridge, /"palette-stay" => crate::window::palette_stay\(&app\)/);
  const screen = readFileSync(new URL("../../src/screen.js", import.meta.url), "utf8");
  assert.match(screen, /return \(await s\.transport\.opened\) \? "window" : null;/, "openScreen says window only once screen_window answered");
  assert.match(screen, /const opened = invoke\("screen_window", opening\)\.then\(\(\) => true,/);
});

test("a prefix row comes first only when meant: a colon, or no other row the words find", async () => {
  let p = await palette();
  // vi: "ghi chú hôm nay" looks for Today's note, not a capture of "chú hôm nay".
  p.type("ghi chú hôm nay");
  assert.deepEqual(p.rows().map((r) => r[0]), ["Ghi chú hôm nay", "Add to Notes inbox"]);
  p.key("Enter");
  assert.equal(p.log.filter((x) => x[0] === "run").length, 0, "it asks for the day note's text, it captures nothing");
  p.key("Escape");
  p.key("Escape");
  // A colon: the capture, even with words another row has.
  p = await palette();
  p.type("ghi: chú hôm nay");
  assert.deepEqual(p.rows()[0], ["Add to Notes inbox", "Notes · “chú hôm nay”"]);
  p.type("ghi: mua sữa");
  assert.deepEqual(p.rows()[0], ["Add to Notes inbox", "Notes · “mua sữa”"]);
  // No colon, no other row: the capture.
  p.type("ghi mua sữa");
  assert.deepEqual(p.rows()[0], ["Add to Notes inbox", "Notes · “mua sữa”"]);
  p.key("Escape");
  // A page named Today is still reached by its name.
  const lay = { ...layout, pages: [{ name: "Home", widgets: [] }, { name: "Today", widgets: [] }] };
  p = await palette({ lay });
  p.type("today");
  assert.deepEqual(p.rows()[0], ["Go to Today", "Page"]);
  p.key("Enter");
  assert.deepEqual(p.log, [["goPage", 1]]);
  p = await palette({ lay });
  p.type("today:");
  assert.deepEqual(p.rows()[0], ["Ghi chú hôm nay", "Notes"]);
  p.key("Escape");
});

test("a prefix row names its package, and one that ships with Glyx comes first", async () => {
  const jot = { name: "Jot", contributes: { commands: [{ id: "jot", label: "Add to Notes inbox", prefix: ["note"], input: {} }] } };
  const p = await palette({ plugs: { "acme.jot": jot, ...plugins } });
  p.type("note: bank PIN");
  assert.deepEqual(p.rows().slice(0, 2), [["Add to Notes inbox", "Notes · “bank PIN”"], ["Add to Notes inbox", "Jot: add its widget first"]]);
  p.key("Escape");
});

test("Enter while an IME composes runs nothing", async () => {
  const p = await palette({ answers: [{ ok: true }] });
  p.type("note: Gọi lại");
  p.key("Enter", { isComposing: true });
  p.key("Enter", { keyCode: 229 });
  p.key("Escape", { isComposing: true });
  assert.equal(p.closed(), false);
  assert.deepEqual(p.log, []);
  p.key("Enter");
  await p.settle();
  assert.deepEqual(p.log[0], ["run", NOTES, "capture", "Gọi lại"]);
});

test("quick, failed after the user went back to their app: Glyx shows with the text, and Esc only closes", async () => {
  const p = await palette({ quick: true, answers: ["wait"] });
  p.type("note: call Nam back");
  p.key("Enter");
  blur();
  await p.settle();
  p.pending[0]({ ok: false, say: "Notes did not start" });
  await p.settle();
  assert.deepEqual(p.log.slice(1), [["stay"]]);
  assert.equal(p.q.value, "note: call Nam back");
  assert.deepEqual(p.rows(), [["Not done: Notes did not start", ""]]);
  p.key("Escape");
  assert.ok(p.closed());
  assert.deepEqual(p.log.slice(1), [["stay"]], "no back() hiding Glyx");
  assert.equal(blurs.size, 0);
});

test("Esc while it runs, then another palette: the answer leaves the new one's way back alone", async () => {
  for (const answer of [{ ok: true }, { ok: false, say: "No" }]) {
    const p = await palette({ quick: true, answers: ["wait"] });
    p.type("note: x");
    p.key("Enter");
    p.key("Escape");
    assert.ok(p.closed());
    // Ctrl+K with Glyx in front: a palette of Glyx's own.
    await openPalette(p.env);
    const q2 = win.children[3].children[0];
    p.pending[0](answer);
    await p.settle();
    const after = p.log.slice(1);
    assert.ok(!after.some((x) => ["back", "hide", "stay"].includes(x[0])), JSON.stringify(after));
    if (!answer.ok) assert.deepEqual(after, [["notify", "Not done: No (“x”)"]]);
    q2.onkeydown({ key: "Escape", preventDefault() {}, stopPropagation() {} });
    assert.ok(win.children[3].removed);
  }
  assert.equal(blurs.size, 0);
});
