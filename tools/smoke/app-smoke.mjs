// Tries the dashboard in a real Glyx: a debug build, run on its own config folder and WebView2
// profile (your dashboard and data are never touched), driven over the DevTools protocol. For what
// the tests of test/ cannot see, since they run the shell's modules without a window: that the
// cards start, that nothing throws, and that the paths a refactor of the shell moves still work
// (tabs and parked cards, a drag that saves its place, Settings, Edit layout, a config reload).
//
//   cd src-tauri && cargo build        (the debug glyx.exe)
//   node tools/smoke/app-smoke.mjs [path to a debug glyx.exe] [folder for screenshots]
//
// Its windows open beyond every screen and never take the focus, so the computer stays usable
// while it runs; GLYX_ONSCREEN=1 shows them, to watch.
//
// Exit code 0 when every check passed. Like tools/vocab/test-app.mjs, which tries the packs.

import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "../..");
const exe = process.argv[2] || path.join(ROOT, "src-tauri/target/debug/glyx.exe");
const shots = process.argv[3] || null;
/** A port nothing listens on. It was 9337: a Glyx another run or session had open there was then
 *  the one driven, and its checks failed for no fault of the build being tried. */
const PORT = await new Promise((resolve, reject) => {
  const s = net.createServer().once("error", reject);
  s.listen(0, "127.0.0.1", () => {
    const { port } = s.address();
    s.close(() => resolve(port));
  });
});
if (!fs.existsSync(exe)) {
  console.error("Build first: cargo build (in src-tauri)");
  process.exit(1);
}
if (shots) fs.mkdirSync(shots, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Widgets that need no network and no account, on two pages; the tray shows the System widget's
// CPU, so labels are set from a worker thread every few seconds while the checks run.
const work = fs.mkdtempSync(path.join(os.tmpdir(), "glyx-smoke-"));
const configDir = path.join(work, "config");
const configFile = path.join(configDir, "glyx.json");
fs.mkdirSync(configDir, { recursive: true });
const HOME = ["glyx.clock", "glyx.calendar", "glyx.todo", "glyx.system", "glyx.timer", "glyx.habits"];
// Markets is here for its panel (Find a symbol): its own data needs the network, so its card may
// be in error and is not asked to be well.
const SECOND = ["glyx.bookmarks", "glyx.breaks", "glyx.notes", "glyx.markets"];
const place = (plugins) => plugins.map((plugin, i) => ({ plugin, x: (i % 3) * 8, y: Math.floor(i / 3) * 6, cols: 8, rows: 6 }));
fs.writeFileSync(configFile, JSON.stringify({
  label: { tray: "glyx.system#cpu" },
  pages: [{ name: "Home", widgets: place(HOME) }, { name: "Second", widgets: place(SECOND) }],
}, null, 2));
const readConfig = () => JSON.parse(fs.readFileSync(configFile, "utf8"));
// A pet to be the pet (packages/: not built in), installed as the user's.
fs.cpSync(path.join(ROOT, "packages/cleon.beagle"), path.join(configDir, "plugins/cleon.beagle"), { recursive: true });

const app = spawn(exe, [], {
  env: {
    ...process.env,
    GLYX_CONFIG_DIR: configDir,
    WEBVIEW2_USER_DATA_FOLDER: path.join(work, "webview"),
    // Its windows beyond every screen, never taking the focus: the user can go on working while
    // this runs (dev builds, state.rs offscreen). WebView2 would take such a window for one
    // nobody sees, and slow its timers and drawing: told not to. The features it is given in
    // tauri.conf.json come again, as the last --disable-features is the one that counts.
    GLYX_OFFSCREEN: process.env.GLYX_ONSCREEN ? "" : "1",
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: [
      `--remote-debugging-port=${PORT}`,
      "--disable-backgrounding-occluded-windows",
      "--disable-renderer-backgrounding",
      "--disable-background-timer-throttling",
      "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,CalculateNativeWinOcclusion",
    ].join(" "),
  },
  stdio: "ignore",
});
let exited = false;
app.on("exit", () => (exited = true));

const targets = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json());

/** A DevTools connection to the first target `match` accepts; what it throws is kept in `errors`. */
async function connect(match, tries = 60) {
  for (let i = 0; i < tries; i++) {
    try {
      const t = (await targets()).find(match);
      if (t) {
        const ws = new WebSocket(t.webSocketDebuggerUrl);
        await new Promise((r, no) => ((ws.onopen = r), (ws.onerror = no)));
        let seq = 0;
        const pending = new Map();
        const errors = [];
        ws.onmessage = (m) => {
          const msg = JSON.parse(m.data);
          if (msg.id && pending.has(msg.id)) pending.get(msg.id)(msg);
          if (msg.method === "Runtime.exceptionThrown") {
            const d = msg.params.exceptionDetails;
            errors.push(`${d.exception?.description || d.text} (${d.url || ""}:${d.lineNumber ?? ""})`);
          }
          if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") {
            errors.push(`console.error: ${msg.params.args.map((a) => a.value ?? a.description ?? "").join(" ")}`);
          }
        };
        const call = (method, params = {}) => new Promise((res) => {
          const id = ++seq;
          pending.set(id, res);
          ws.send(JSON.stringify({ id, method, params }));
        });
        const run = async (expression) => {
          const r = (await call("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result;
          return r?.exceptionDetails ? { error: r.exceptionDetails.exception?.description || r.exceptionDetails.text } : r?.result?.value;
        };
        await call("Runtime.enable");
        return { ws, call, run, errors, url: t.url };
      }
    } catch {}
    await sleep(1000);
  }
  return null;
}

let failed = 0;
const check = (ok, what, detail) => {
  console.log(`${ok ? "  ok  " : "  FAIL"} ${what}${ok || !detail ? "" : `\n        ${detail}`}`);
  if (!ok) failed++;
};
const until = async (test, ms = 30000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(300)) if (await test()) return true;
  return false;
};
const shot = async (shell, name) => {
  if (!shots) return;
  const { result } = await shell.call("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(path.join(shots, `${name}.png`), Buffer.from(result.data, "base64"));
};

// The shell: tauri.localhost in a build with its pages in it, the dev server of `tauri dev` otherwise.
const shell = await connect((t) => t.type === "page" && /^http:\/\/(tauri\.localhost|127\.0\.0\.1:\d+)\//.test(t.url));
if (!shell) {
  app.kill();
  throw new Error("Glyx did not start");
}
// A build whose page is a dev server that is not running (one made for `tauri dev`) starts, but
// its page never does: said here once, rather than as every check failing after it.
if (!(await until(async () => (await shell.run(`!!document.getElementById("dash") && !!window.__TAURI__`)) === true, 20000))) {
  console.error(`Glyx started, but its page did not load (${shell.url}). A build for \`tauri dev\` without its dev server? Build again: cd src-tauri && cargo build`);
  app.kill();
  await sleep(500);
  try { fs.rmSync(work, { recursive: true, force: true }); } catch {}
  process.exit(1);
}
const invoke = (cmd, args = {}) => shell.run(`window.__TAURI__.core.invoke(${JSON.stringify(cmd)}, ${JSON.stringify(args)}).then((v) => ({ ok: v ?? null }), (e) => ({ error: String(e?.message || e), code: e?.code }))`);
const cards = () => shell.run(`[...document.querySelectorAll("#dash .widget")].map((w) => ({ id: w.dataset.id, plugin: w.dataset.plugin, status: w.dataset.status, frame: !!w.querySelector("iframe") }))`);
const press = async (key, code = key, keyCode = 0) => {
  await shell.call("Input.dispatchKeyEvent", { type: "keyDown", key, code, windowsVirtualKeyCode: keyCode });
  await shell.call("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode: keyCode });
};
const escape = () => press("Escape", "Escape", 27);
const click = (selector) => shell.run(`(() => { const b = document.querySelector(${JSON.stringify(selector)}); if (!b) return false; b.click(); return true; })()`);
/** A row of the title bar's ⋯ (context-menu.js moreRows): "layout", "mode", "theme" or "settings". */
const more = (row) => shell.run(`(() => { document.querySelector("#btnMore")?.click(); const b = document.querySelector('.act-menu [data-more="${row}"]'); if (!b) return false; b.click(); return true; })()`);
/** What a click on a title-bar button opened: a dialog, a drawer, a menu or a palette. */
const overlay = () => shell.run(`(() => { const o = [...document.querySelectorAll("dialog[open], .modal, .drawer, .palette, .as, [role=dialog], [role=menu], .launcher, .gallery, #win.apps-open")].filter((n) => n.offsetParent !== null || getComputedStyle(n).position === "fixed"); return o.map((n) => n.className || n.tagName).join(" | "); })()`);

console.log("Start");
check(await until(async () => ((await cards()) || []).length === HOME.length), "the first page has its cards", JSON.stringify(await cards()));
check(await until(async () => ((await cards()) || []).every((c) => c.frame && (c.status === "ok" || c.status === "stale")), 40000),
  "every card started, none in error", JSON.stringify(await cards()));
await shot(shell, "home");
const full = (await invoke("settings_get")).ok;
const head = (await invoke("settings_head")).ok;
check(full && !full.issues?.error && !(full.issues?.warnings || []).length, "glyx.json was read with no error or warning", JSON.stringify(full?.issues));
check(head && full && head.rev === full.rev && JSON.stringify(head.config) === JSON.stringify(full.config) && JSON.stringify(head.widgetIds) === JSON.stringify(full.widgetIds)
  && !("plugins" in head) && !("secrets" in head), "settings_head is settings_get without the manifests and the secrets", JSON.stringify(head && Object.keys(head)));

console.log("Tabs and parked cards");
const frameOf = (id) => shell.run(`(() => { const f = document.querySelector('.widget[data-id="${id}"] iframe'); if (!f) return null; f.dataset.smoke ??= String(Math.random()); return f.dataset.smoke; })()`);
const clockFrame = await frameOf("clock-1");
await shell.run(`[...document.querySelectorAll("#tabs button, #tabs [role=tab], #tabs .tab")].find((b) => b.textContent.trim() === "Second")?.click()`);
check(await until(async () => { const c = (await cards()) || []; return c.length === SECOND.length && c.every((x) => x.frame && (x.plugin === "glyx.markets" || (x.status !== "loading" && x.status !== "error"))); }),
  "the second page's cards start", JSON.stringify(await cards()));

console.log("A widget's panel");
const panel = () => shell.run(`(() => { const p = document.querySelector(".wpanel"); return p ? (p.querySelector("iframe")?.src || "no frame") : ""; })()`);
// Its title-bar action opens it; when the row has no room for the button, the action is in ⋯.
if (!(await click('.widget[data-plugin="glyx.markets"] .w-acts .act'))) {
  await click('.widget[data-plugin="glyx.markets"] .w-more');
  await shell.run(`[...document.querySelectorAll("[role=menu] [role^=menuitem]")].find((i) => /Find a symbol/.test(i.textContent))?.click()`);
}
check(await until(async () => /\/glyx\.markets\//.test((await panel()) || ""), 8000), "Markets' Find a symbol opens its panel", await panel());
// The panel's page has the card's address: of the plugin's frames, it is the one told "panel".
const modes = async () => {
  const said = [];
  for (const t of (await targets()).filter((x) => x.type === "iframe" && x.url.includes("plugin.localhost/glyx.markets/"))) {
    const page = await connect((x) => x.id === t.id, 1);
    if (!page) continue;
    said.push(await page.run(`typeof host === "object" ? host.mode + "/" + host.pluginApiVersion : "no host"`));
    page.ws.close();
  }
  return said;
};
check(await until(async () => (await modes()).some((m) => /^panel\/\d+$/.test(m)), 10000), "the panel's page is told it is a panel, and its plugin's apiVersion", JSON.stringify(await modes()));
await shot(shell, "panel");
await escape();
check(await until(async () => (await panel()) === "", 5000), "and Esc closes it", await panel());
check((await shell.run(`document.querySelectorAll("#parked iframe").length`)) >= 1, "the first page's cards are parked, not dropped");
await shell.run(`[...document.querySelectorAll("#tabs button, #tabs [role=tab], #tabs .tab")].find((b) => b.textContent.trim() === "Home")?.click()`);
check(await until(async () => ((await cards()) || []).length === HOME.length), "back on the first page");
check((await frameOf("clock-1")) === clockFrame, "the clock's frame is the one it had: brought back, not loaded again");

console.log("A drag saves its place");
const before = readConfig().pages[0].widgets.find((w) => w.plugin === "glyx.habits");
const mouse = (type, x, y, buttons = 1) => shell.call("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons, clickCount: 1, pointerType: "mouse" });
const habitsGrip = () => shell.run(`(() => { const w = document.querySelector('.widget[data-plugin="glyx.habits"]'); const h = w?.querySelector(".w-head, header, .t") || w; if (!h) return null; const r = h.getBoundingClientRect(); const dash = document.querySelector("#dash").getBoundingClientRect(); return { x: r.left + Math.min(60, r.width / 3), y: r.top + r.height / 2, cell: dash.width / 24 }; })()`);
/**
 * One drag of the Habits card by its title bar to the left edge of the page (the last card of the
 * row, onto the first one's place), in steps as a hand does. On a busy machine the page may take
 * the steps late: it is let go only once the outline of where the card goes got there. What the
 * page showed is kept, for a failure to say: whether the drag took the card at all (it fades and
 * an outline follows), whether the outline got there, and what was on the page after.
 */
async function dragHabits() {
  const grip = await habitsGrip();
  if (!grip?.x) return { moved: false, grip };
  // Nothing of an earlier step in the way: the page takes a drag, and none is going on.
  await until(async () => (await shell.run(`document.querySelector("#dash").classList.contains("can-move") && !document.body.classList.contains("moving-widget")`)) === true, 5000);
  // What the title bar hears, for a drag that does not save to say why.
  await shell.run(`(() => { window.__drag = []; const h = document.querySelector('.widget[data-plugin="glyx.habits"] .w-head'); for (const t of ["gotpointercapture", "lostpointercapture", "pointercancel", "pointerup"]) h?.addEventListener(t, () => window.__drag.push(t + " " + Math.round(performance.now())), { once: true }); })()`);
  await mouse("mouseMoved", grip.x, grip.y, 0);
  await mouse("mousePressed", grip.x, grip.y);
  const far = grip.cell * 16;
  let took = false;
  for (let i = 1; i <= 16; i++) {
    await mouse("mouseMoved", grip.x - (far * i) / 16, grip.y + 6);
    await sleep(30);
    took ||= (await shell.run(`!!document.querySelector('.widget[data-plugin="glyx.habits"].moving') && !!document.querySelector("#dash .w-slot")`)) === true;
  }
  const there = await until(async () => (await shell.run(`(document.querySelector("#dash .w-slot")?.style.gridColumn || "").startsWith("1 ")`)) === true, 3000);
  const outline = await shell.run(`document.querySelector("#dash .w-slot")?.style.gridColumn || null`);
  await mouse("mouseReleased", grip.x - far, grip.y + 6, 0);
  const moved = await until(() => {
    const now = readConfig().pages[0].widgets.find((w) => w.plugin === "glyx.habits");
    return now && (now.y !== before.y || now.x !== before.x);
  }, 15000);
  const page = moved ? null : await shell.run(`({ heard: window.__drag, body: document.body.className, dialog: document.querySelector("dialog[open], [role=dialog], [role=alertdialog]")?.textContent?.trim().slice(0, 160) || null, toasts: document.querySelector(".toasts")?.textContent?.trim().slice(0, 160) || null })`);
  return { moved, took, there, outline, page };
}
if (!(await habitsGrip())?.x) check(false, "the Habits card has a title bar to drag", JSON.stringify(await habitsGrip()));
else {
  check((await shell.run(`document.querySelector("#dash").classList.contains("can-move")`)) === true, "cards can be moved on this page");
  // Once more if the first did not save: a drag that is broken fails both, and one that took
  // the second time is said, so a page slow to take a drag still shows in the log.
  const tries = [await dragHabits()];
  if (!tries[0].moved) {
    await press("Escape");
    await sleep(1000);
    tries.push(await dragHabits());
    if (tries[1].moved) console.log(`       (saved on the second drag; the first: ${JSON.stringify(tries[0])})`);
  }
  const moved = tries.some((t) => t.moved);
  check(moved, "glyx.json has the card's new place", JSON.stringify({ before, after: readConfig().pages[0].widgets.find((w) => w.plugin === "glyx.habits"), tries }));
  check(await until(async () => ((await cards()) || []).length === HOME.length && ((await cards()) || []).every((c) => c.status !== "error")), "and the page is whole after the reload it caused");
  await shot(shell, "dragged");

  // The bottom edge of a card sets its height; the toast that says so takes it back.
  const rowsOf = () => readConfig().pages[0].widgets.find((w) => w.plugin === "glyx.clock")?.rows;
  const rowsBefore = rowsOf();
  const edge = await shell.run(`(() => { const g = document.querySelector('.widget[data-id="clock-1"] .w-grip'); if (!g) return null; g.scrollIntoView({ block: "nearest" }); const r = g.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  if (!edge) check(false, "the Clock card has an edge to drag");
  else {
    await mouse("mouseMoved", edge.x, edge.y, 0);
    await mouse("mousePressed", edge.x, edge.y);
    for (let i = 1; i <= 10; i++) {
      await mouse("mouseMoved", edge.x, edge.y - i * 12);
      await sleep(30);
    }
    await sleep(300);
    await mouse("mouseReleased", edge.x, edge.y - 120, 0);
    check(await until(() => rowsOf() !== rowsBefore, 8000), "a drag of its bottom edge saves the card's new height", `${rowsBefore} -> ${rowsOf()}`);
    const undo = await until(async () => (await shell.run(`[...document.querySelectorAll(".toasts button")].some((b) => b.textContent.trim() === "Undo")`)) === true, 5000);
    check(undo, "and offers to take it back");
    await shell.run(`[...document.querySelectorAll(".toasts button")].find((b) => b.textContent.trim() === "Undo")?.click()`);
    check(await until(() => rowsOf() === rowsBefore, 8000), "Undo puts the height back in glyx.json", `${rowsBefore} -> ${rowsOf()}`);

    // The same edge dragged sideways sets its width.
    const colsOf = () => readConfig().pages[0].widgets.find((w) => w.plugin === "glyx.clock")?.cols;
    const colsBefore = colsOf();
    await sleep(800);
    const side = await shell.run(`(() => { const c = document.querySelector('.widget[data-id="clock-1"]'); const g = c?.querySelector('.w-grip'); if (!g) return null; const r = g.getBoundingClientRect(); const d = document.querySelector("#dash"); const step = (d.clientWidth - 28 - 23 * 14) / 24 + 14; return { x: r.left + r.width / 2, y: r.top + r.height / 2, dx: (r.right + 4 * step < d.getBoundingClientRect().right ? 4 : -2) * step }; })()`);
    if (!side) check(false, "the Clock card still has its edge");
    else {
      await mouse("mouseMoved", side.x, side.y, 0);
      await mouse("mousePressed", side.x, side.y);
      for (let i = 1; i <= 10; i++) {
        await mouse("mouseMoved", side.x + (i * side.dx) / 10, side.y);
        await sleep(30);
      }
      await sleep(300);
      await mouse("mouseReleased", side.x + side.dx, side.y, 0);
      check(await until(() => colsOf() !== colsBefore, 8000), "dragged sideways, it saves the card's new width", `${colsBefore} -> ${colsOf()}`);
      await until(async () => (await shell.run(`[...document.querySelectorAll(".toasts button")].some((b) => b.textContent.trim() === "Undo")`)) === true, 5000);
      await shell.run(`[...document.querySelectorAll(".toasts button")].find((b) => b.textContent.trim() === "Undo")?.click()`);
      check(await until(() => colsOf() === colsBefore, 8000), "Undo puts the width back in glyx.json", `${colsBefore} -> ${colsOf()}`);
    }
  }
}

console.log("The title bar's ⋯, and light or dark from it saves");
await click("#btnMore");
const moreRows = await shell.run(`[...document.querySelectorAll(".act-menu [data-more]")].map((b) => b.dataset.more).join(" ")`);
check(moreRows === "layout mode autohide theme settings", "⋯ has Edit layout, the mode, Auto-hide the title bar, light or dark, Settings, in that order", moreRows);
await shot(shell, "more-menu");
await escape();
check(await until(async () => !(await overlay()), 5000), "and closes with Esc", await overlay());
const themeBefore = await shell.run(`document.documentElement.dataset.theme`);
await more("theme");
check(await until(async () => (await shell.run(`document.documentElement.dataset.theme`)) !== themeBefore, 5000), "the theme changes at once");
check(await until(() => readConfig().theme && JSON.stringify(readConfig().theme) !== "{}", 8000), "and glyx.json says so", JSON.stringify(readConfig().theme));

console.log("Screens open and close");
for (const [open, name] of [[() => more("settings"), "Settings"], ...[["#btnAdd", "Add widget"], ["#btnSearch", "the palette"], ["#btnApps", "Mini apps"]].map(([b, n]) => [() => click(b), n])]) {
  await open();
  const opened = await until(async () => Boolean(await overlay()), 8000);
  check(opened, `${name} opens`, await shell.run(`document.body.className + " / " + [...document.body.children].map((n) => n.tagName + "." + n.className).join(", ")`));
  await shot(shell, name.replace(/\W+/g, "-").toLowerCase());
  await escape();
  await sleep(300);
  if (await overlay()) await escape();
  check(await until(async () => !(await overlay()), 5000), `${name} closes with Esc`, await overlay());
}
await more("layout");
check(await until(async () => (await shell.run(`document.body.classList.contains("editing")`)) === true, 8000), "Edit layout opens");
await shot(shell, "edit-layout");
// Nothing was changed, so Cancel leaves at once (a changed layout would ask first).
await shell.run(`[...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Cancel")?.click()`);
check(await until(async () => (await shell.run(`document.body.classList.contains("editing")`)) === false && ((await cards()) || []).length === HOME.length && ((await cards()) || []).every((c) => c.frame), 8000),
  "and Cancel brings the dashboard back", JSON.stringify(await cards()));

console.log("A change of the file reloads the cards in place");
const todoFrame = await frameOf("todo-1");
const next = readConfig();
next.pages[0].widgets.find((w) => w.plugin === "glyx.todo").title = "Smoke list";
fs.writeFileSync(configFile, JSON.stringify(next, null, 2));
check(await until(async () => /Smoke list/.test((await shell.run(`document.querySelector('.widget[data-id="todo-1"]')?.textContent`)) || ""), 10000), "the To-do card takes its new title");
check((await frameOf("todo-1")) === todoFrame, "and keeps its frame");

console.log("The assistant's drawer");
const withAssistant = readConfig();
withAssistant.assistant = { plugin: "glyx.assistant" };
fs.writeFileSync(configFile, JSON.stringify(withAssistant, null, 2));
check(await until(async () => (await shell.run(`!document.getElementById("btnAssistant").hidden`)) === true, 10000), "✦ shows once there is an assistant");
await click("#btnAssistant");
check(await until(async () => (await shell.run(`!!document.querySelector(".adrawer:not([hidden]) iframe")`)) === true, 8000), "and opens its drawer beside the dashboard");
await shot(shell, "assistant");
// Keys sent here reach the shell, not a frame that has the focus (its page closes the drawer on
// Esc itself, host.closePanel): the focus goes back to the window first.
await shell.run(`document.activeElement?.blur(); document.body.focus()`);
await escape();
check(await until(async () => (await shell.run(`!document.querySelector(".adrawer:not([hidden])")`)) === true, 5000), "Esc closes it",
  await shell.run(`document.activeElement?.tagName + " / " + !!document.querySelector(".adrawer:not([hidden])")`));

console.log("Focus");
const sizeOf = () => shell.run(`[innerWidth, innerHeight].join("x")`);
const wide = await sizeOf();
await click('.widget[data-id="clock-1"] .w-focus');
check(await until(async () => (await shell.run(`document.body.classList.contains("focus-mode")`)) === true && (await sizeOf()) !== wide, 8000), "a card's Focus shrinks the window to it", await sizeOf());
await shot(shell, "focus");
await escape();
check(await until(async () => (await shell.run(`document.body.classList.contains("focus-mode")`)) === false && (await sizeOf()) === wide, 8000), "Esc brings the window back as it was", `${wide} -> ${await sizeOf()}`);
check(await until(async () => ((await cards()) || []).length === HOME.length, 5000), "with every card on the page");

console.log("Menus");
const menu = () => shell.run(`(() => { const m = [...document.querySelectorAll("[role=menu]")].find((n) => n.getClientRects().length); return m ? [...m.querySelectorAll("[role^=menuitem]")].map((i) => i.textContent.trim()).filter(Boolean).length : 0; })()`);
const title = await shell.run(`(() => { const r = document.querySelector('.widget[data-id="todo-1"] .w-head .t').getBoundingClientRect(); return { x: r.left + 4, y: r.top + r.height / 2 }; })()`);
await shell.call("Input.dispatchMouseEvent", { type: "mousePressed", x: title.x, y: title.y, button: "right", buttons: 2, clickCount: 1 });
await shell.call("Input.dispatchMouseEvent", { type: "mouseReleased", x: title.x, y: title.y, button: "right", buttons: 0, clickCount: 1 });
check(await until(async () => (await menu()) > 0, 5000), "a right-click on a card opens its menu", String(await menu()));
await press("ArrowDown", "ArrowDown", 40);
check((await shell.run(`document.activeElement?.closest("[role=menu]") != null`)) === true, "the arrow keys move in it");
await escape();
check(await until(async () => (await menu()) === 0, 5000), "Esc closes it",
  await shell.run(`[...document.querySelectorAll("[role=menu]")].map((n) => n.className + " in " + (n.parentElement.className || n.parentElement.tagName) + ": " + n.textContent.trim().slice(0, 80) + " / focus on " + (document.activeElement?.className || document.activeElement?.tagName)).join(" || ")`));

console.log("Tabs");
const tabs = () => shell.run(`[...document.querySelectorAll("#tabs .tab:not(.tab-add)")].map((t) => t.textContent.trim() || t.querySelector("input")?.value || "")`);
await click("#tabs .tab-add");
check(await until(() => readConfig().pages.length === 3, 8000), "+ adds a page to glyx.json", JSON.stringify(readConfig().pages.map((p) => p.name)));
// The new page's name is open for typing; whether it is or not, Esc leaves it as it is.
await sleep(600);
await escape();
check(await until(async () => ((await tabs()) || []).length === 3, 5000), "and a tab for it", JSON.stringify(await tabs()));
await shell.run(`[...document.querySelectorAll("#tabs .tab")].find((b) => b.textContent.trim() === "Home")?.click()`);
check(await until(async () => ((await cards()) || []).length === HOME.length && ((await cards()) || []).every((c) => c.frame), 8000), "the first page comes back whole");
// F2 renames the page shown; there and back, so the checks after this find "Home" again.
for (const [from, to] of [["Home", "Main"], ["Main", "Home"]]) {
  await shell.run(`document.querySelector("#dash").focus?.(); document.body.focus?.()`);
  await press("F2", "F2", 113);
  const typing = await until(async () => (await shell.run(`document.activeElement?.matches?.("#tabs input") === true`)) === true, 5000);
  if (typing) {
    await shell.run(`document.activeElement.select()`);
    await shell.call("Input.insertText", { text: to });
    await press("Enter", "Enter", 13);
  }
  check(typing && (await until(() => readConfig().pages[0].name === to, 8000)), `F2 renames the page ${from} to ${to} in glyx.json`, JSON.stringify(readConfig().pages.map((p) => p.name)));
  check(await until(async () => ((await tabs()) || [])[0] === to && ((await cards()) || []).length === HOME.length, 8000), "and on its tab", JSON.stringify(await tabs()));
}

console.log("Add widget shows live previews");
await click("#btnAdd");
check(await until(async () => (await shell.run(`document.querySelectorAll('.aw-modal .lab-card[data-status="ok"] iframe').length`)) > 0, 15000), "its cards run the widgets",
  String(await shell.run(`[...document.querySelectorAll(".aw-modal .lab-card")].map((c) => c.dataset.status).join(",")`)));
const preview = await connect((t) => t.type === "iframe" && /plugin\.localhost\/glyx\.[a-z-]+\/index\.html\?lab=/.test(t.url), 5);
const api = preview && (await preview.run(`typeof host === "object" ? host.pluginApiVersion : "no host"`));
check(Number.isInteger(api) && api >= 1, "a preview's page is told its plugin's apiVersion", JSON.stringify(api));
preview?.ws.close();
await escape();
check(await until(async () => !(await overlay()), 5000), "and it closes");

console.log("A mini app opens on the page");
await click("#btnApps");
await until(async () => (await shell.run(`document.querySelectorAll(".lnv-tile").length`)) > 0, 8000);
await shell.run(`[...document.querySelectorAll(".lnv-tile")].find((t) => /Notes/.test(t.textContent))?.click()`);
const screenUp = await until(async () => (await shell.run(`[...document.querySelectorAll("iframe")].some((f) => f.src.includes("/glyx.notes/") && !f.closest("#dash .widget, #parked, #headless, .lab-card"))`)) === true, 10000);
check(screenUp, "Notes opens its screen", await shell.run(`[...document.querySelectorAll("iframe")].map((f) => new URL(f.src).pathname + " in " + (f.parentElement.className || f.parentElement.id)).join("; ")`));
await shot(shell, "mini-app");
check(await until(async () => (await shell.run(`document.querySelector("#appTabs")?.hidden === false && document.querySelectorAll("#appTabs button").length > 0`)) === true, 5000), "and a tab among the open mini apps");
const shownIds = () => shell.run(`["btnAdd", "sync"].filter((id) => document.getElementById(id)?.checkVisibility())`);
check(((await shownIds()) || []).length === 0, "the title bar leaves out the page's Add and Updated over it", JSON.stringify(await shownIds()));
// The logo, over an app opened on the second page: the first page, the app still in its tab.
await shell.run(`[...document.querySelectorAll("#tabs .tab")].find((b) => b.textContent.trim() === "Second")?.click()`);
await click("#appTabs .app-tab");
await until(async () => (await shell.run(`document.getElementById("win").classList.contains("screen-open")`)) === true, 5000);
const logo = await shell.run(`(() => { const r = document.getElementById("btnHome").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
await mouse("mousePressed", logo.x, logo.y);
await mouse("mouseReleased", logo.x, logo.y, 0);
check(await until(async () => (await shell.run(`!document.getElementById("win").classList.contains("screen-open") && document.querySelector("#tabs .tab.on")?.textContent.trim() === "Home"
  && document.querySelectorAll("#appTabs .app-tab").length > 0`)) === true, 5000), "a click on the logo goes to the first page, the app still in its tab");
await click("#appTabs .app-tab");
await until(async () => (await shell.run(`document.getElementById("win").classList.contains("screen-open")`)) === true, 5000);
// Edit layout from ⋯ over a mini app: the page it edits comes forward, not under the app.
await more("layout");
check(await until(async () => (await shell.run(`document.body.classList.contains("editing") && !document.getElementById("win").classList.contains("screen-open")`)) === true, 8000),
  "Edit layout from it brings the page forward", await shell.run(`document.body.className + " / " + document.getElementById("win").className`));
await shell.run(`[...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Cancel")?.click()`);
await until(async () => (await shell.run(`document.body.classList.contains("editing")`)) === false, 8000);
await shell.run(`[...document.querySelectorAll("#tabs .tab")].find((b) => b.textContent.trim() === "Home")?.click()`);
check(await until(async () => ((await cards()) || []).length === HOME.length && ((await cards()) || []).every((c) => c.frame), 8000), "the dashboard comes back from it");

console.log("A skin that draws around the cards");
// Liquid Glass places its glass from where each card is, again at every scroll and change of the
// page (themes/effects.js): what it throws shows in "Nothing threw" below.
const skinOf = () => shell.run(`document.documentElement.dataset.skin || ""`);
const withSkin = readConfig();
const themeWas = withSkin.theme;
withSkin.theme = { ...(themeWas || {}), skin: "liquid" };
fs.writeFileSync(configFile, JSON.stringify(withSkin, null, 2));
check(await until(async () => (await skinOf()) === "liquid", 10000), "Liquid Glass is put on from glyx.json", await skinOf());
const mid = await shell.run(`(() => { const r = document.querySelector("#dash").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
for (const deltaY of [240, 240, -480]) {
  await shell.call("Input.dispatchMouseEvent", { type: "mouseWheel", x: mid.x, y: mid.y, deltaX: 0, deltaY });
  await sleep(150);
}
check(await until(async () => ((await cards()) || []).length === HOME.length && ((await cards()) || []).every((c) => c.frame && c.status !== "error"), 8000), "the cards are whole under it, scrolled there and back");
await shot(shell, "liquid");
const noSkin = readConfig();
noSkin.theme = themeWas;
fs.writeFileSync(configFile, JSON.stringify(noSkin, null, 2));
check(await until(async () => (await skinOf()) !== "liquid", 10000), "and it comes off again", await skinOf());

console.log("An item's menu");
// The To-do card's page: a line typed into it becomes an item, and a right-click on the item asks
// the shell for the item's menu (the plugin's itemActions, drawn by the shell: item-menu.js).
const frameOfPlugin = async (plugin, where = () => true) => {
  for (const t of (await targets()).filter((x) => x.type === "iframe" && x.url.includes(`plugin.localhost/${plugin}/`))) {
    const page = await connect((x) => x.id === t.id, 1);
    if (page && (await where(page))) return page;
    page?.ws.close();
  }
  return null;
};
/**
 * What a To-do page and the shell show of it, for a check of it that fails to say: the frame
 * (its address, whether it is on screen, its rows, its add bar, what it threw) and the To-do
 * frames the shell has (where each is, the card's status), and those DevTools lists.
 */
const todoState = async (page) => JSON.stringify({
  page: await page.run(`({ url: location.href, visible: document.visibilityState, seen: typeof host === "object" ? host.visible : null, rows: document.querySelectorAll("li[data-item]").length, input: document.getElementById("input")?.value, text: document.body.innerText.slice(0, 120) })`),
  errors: page.errors.slice(-4),
  // Whether the shell holds the main window for seen (glyx:seen), and the page's focus or stack.
  window: await shell.run(`import("./frame-registry.js").then((m) => ({ seen: m.windowSeen(), body: document.body.className, card: document.querySelector('.widget[data-plugin="glyx.todo"]')?.className }))`),
  shell: await shell.run(`[...document.querySelectorAll("iframe")].filter((f) => f.src.includes("/glyx.todo/")).map((f) => ({ src: f.src.slice(0, 80), in: f.closest(".widget, #parked, #headless, .lab-card")?.className || f.parentElement?.className, status: f.closest(".widget")?.dataset.status }))`),
  targets: (await targets()).filter((t) => t.url.includes("/glyx.todo/")).map((t) => t.url.slice(0, 80)),
});
const todo = await frameOfPlugin("glyx.todo", async (p) => (await p.run(`typeof host === "object" && host.mode === "card" && !!document.getElementById("input")`)) === true);
if (!todo) check(false, "the To-do card's page is there to type into");
else {
  await todo.run(`(() => { const i = document.getElementById("input"); i.value = "Smoke item"; i.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); })()`);
  const one = await until(async () => (await todo.run(`document.querySelectorAll("li[data-item]").length`)) === 1, 8000);
  check(one, "a line typed into To-do becomes an item", one ? "" : await todoState(todo));
  await todo.run(`(() => { const li = document.querySelector("li[data-item]"); const r = li.getBoundingClientRect(); li.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: r.left + 20, clientY: r.top + r.height / 2, button: 2 })); })()`);
  const itemMenu = () => shell.run(`(() => { const m = [...document.querySelectorAll("[role=menu]")].find((n) => n.getClientRects().length); return m ? [...m.querySelectorAll("[role^=menuitem]")].map((i) => i.textContent.trim()).filter(Boolean) : []; })()`);
  check(await until(async () => ((await itemMenu()) || []).length >= 3, 5000), "a right-click on the item opens its menu, drawn by the shell", JSON.stringify(await itemMenu()));
  await shot(shell, "item-menu");
  // Its last action is Delete (the manifest's itemActions, in their order): the page hears it.
  await shell.run(`(() => { const m = [...document.querySelectorAll("[role=menu]")].find((n) => n.getClientRects().length); [...m.querySelectorAll("[role^=menuitem]")].find((i) => /^(Delete|Xóa)$/.test(i.textContent.trim()))?.click(); })()`);
  check(await until(async () => (await todo.run(`document.querySelectorAll("li[data-item]").length`)) === 0, 8000), "and its Delete reaches the page: the item is gone");
  check(await until(async () => ((await itemMenu()) || []).length === 0, 3000), "the menu closed with it");
  todo.ws.close();
}

console.log("Data changed by another computer");
// The data folder may be one a sync client keeps the same on two computers. Here the other
// computer is this script: it rewrites the To-do list's file on the disk, as the client would
// when it brings that computer's change, while Glyx has the list in memory and on the page.
/** Every file under `dir` (not the browser's own). */
const filesUnder = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.name === "webview" ? [] : e.isDirectory() ? filesUnder(path.join(dir, e.name)) : [path.join(dir, e.name)]));
const onDisk = (plugin, text) => filesUnder(work).filter((f) => f.includes(`${path.sep}data${path.sep}${plugin}${path.sep}`) && f.endsWith(".json")).find((f) => { try { return fs.readFileSync(f, "utf8").includes(text); } catch { return false; } });
const todoPage = await frameOfPlugin("glyx.todo", async (p) => (await p.run(`typeof host === "object" && host.mode === "card" && !!document.getElementById("input")`)) === true);
if (!todoPage) check(false, "the To-do card's page is there");
else {
  const type = (text) => todoPage.run(`(() => { const i = document.getElementById("input"); i.value = ${JSON.stringify(text)}; i.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); })()`);
  const shown = () => todoPage.run(`[...document.querySelectorAll("li[data-item] .txt")].map((n) => n.textContent.trim())`);
  await type("Written here");
  check(await until(() => Boolean(onDisk("glyx.todo", "Written here")), 8000), "a task typed here is on the disk at once");
  const file = onDisk("glyx.todo", "Written here");
  if (file) {
    // The same file with one more task in the list, a revision and a time later: what the other
    // computer's Glyx would have written. Through a temporary file and a rename, as a client does.
    const doc = JSON.parse(fs.readFileSync(file, "utf8"));
    const groups = doc.groups ? Object.values(doc.groups) : [doc];
    const g = groups.find((x) => JSON.stringify(x.entries || {}).includes("Written here"));
    const key = Object.keys(g.entries).find((k) => Array.isArray(g.entries[k]) && JSON.stringify(g.entries[k]).includes("Written here"));
    const mine = g.entries[key].find((it) => JSON.stringify(it).includes("Written here"));
    g.entries[key].push(JSON.parse(JSON.stringify(mine).replace("Written here", "From the other computer").replace(String(mine.id), `${mine.id}x`)));
    for (const k of Object.keys(g.rev || {})) g.rev[k] += 1;
    g.at = Date.now() + 1000;
    fs.writeFileSync(`${file}.sync`, JSON.stringify(doc));
    fs.renameSync(`${file}.sync`, file);
    const came = await until(async () => ((await shown()) || []).includes("From the other computer"), 10000);
    check(came, "a task the other computer wrote into the file shows on the card, with nothing asked of the user", came ? "" : await todoState(todoPage));
    check(((await shown()) || []).includes("Written here"), "beside the one written here");
    await type("Written after");
    check(await until(() => { try { const t = fs.readFileSync(file, "utf8"); return ["Written here", "From the other computer", "Written after"].every((x) => t.includes(x)); } catch { return false; } }, 8000),
      "the next task typed here is saved with the other computer's, not over it", (() => { try { return fs.readFileSync(file, "utf8").slice(0, 600); } catch (e) { return String(e); } })());
    check(!filesUnder(path.dirname(file)).some((f) => /\.(unmerged|damaged)/.test(f)), "and nothing was set aside as damaged or unmerged");
  }
  todoPage.ws.close();
}

console.log("Widget lab");
// Settings › About & updates › Developer mode shows the Widget lab: the plugin at every size it
// declares, each a lab instance. Off, nothing for widget makers shows.
await more("settings");
await until(async () => Boolean(await overlay()), 8000);
await click('.as-link[data-for="about"]');
const rowOf = (label) => `[...document.querySelectorAll(".appset .as-row")].find((r) => r.querySelector(".as-label")?.firstChild?.textContent.trim() === ${JSON.stringify(label)})`;
check(await until(async () => (await shell.run(`(() => { const b = ${rowOf("Developer mode")}?.querySelector("input"); return !!b && !b.disabled && !b.checked; })()`)) === true, 8000), "Settings › About & updates has Developer mode, off");
check(await shell.run(`${rowOf("Widget lab")}?.hidden === true`), "and no Widget lab while it is off");
await shell.run(`${rowOf("Developer mode")}.querySelector("input").click()`);
const labButton = await until(async () => (await shell.run(`(() => { const r = ${rowOf("Widget lab")}; if (!r || r.hidden) return false; r.querySelector("button").click(); return true; })()`)) === true, 8000);
check(labButton, "Developer mode on shows the Widget lab");
check(await until(async () => (await shell.run(`!!document.querySelector('.lab[role="dialog"]')`)) === true, 8000), "which opens");
check(await until(async () => (await shell.run(`document.querySelectorAll('.lab .lab-card[data-status="ok"] iframe').length`)) > 0, 20000), "its cards run the widget",
  String(await shell.run(`[...document.querySelectorAll(".lab .lab-card")].map((c) => c.dataset.status).join(",")`)));
const labPage = await connect((t) => t.type === "iframe" && /plugin\.localhost\/glyx\.[a-z-]+\/index\.html\?lab=/.test(t.url), 5);
const labSays = labPage && (await labPage.run(`typeof host === "object" ? host.mode + "/" + host.pluginApiVersion : "no host"`));
check(/^card\/\d+$/.test(labSays || ""), "a lab card's page is told it is a card, and its plugin's apiVersion", JSON.stringify(labSays));
labPage?.ws.close();
await shot(shell, "widget-lab");
await escape();
await sleep(300);
if (await shell.run(`!!document.querySelector('.lab[role="dialog"]')`)) await escape();
check(await until(async () => (await shell.run(`!document.querySelector('.lab[role="dialog"]')`)) === true && !(await overlay()), 5000), "and closes with Esc", await overlay());

console.log("A mini app in a window of its own");
// The tile's menu has "Open in a window": the screen moves from the page to a window Glyx builds
// (screen.rs), whose page holds the app's frame and calls the host as that app only.
await click("#btnApps");
await until(async () => (await shell.run(`document.querySelectorAll(".lnv-tile").length`)) > 0, 8000);
await shell.run(`[...document.querySelectorAll(".lnv-tile")].find((t) => /Notes/.test(t.textContent))?.querySelector(".lnv-more")?.click()`);
const asked = await until(async () => (await shell.run(`(() => { const i = [...document.querySelectorAll("[role=menu] [role^=menuitem], .lnv-menu button")].find((b) => /^Open in a window$/.test(b.textContent.trim())); if (!i) return false; i.click(); return true; })()`)) === true, 5000);
check(asked, "the Notes tile offers a window of its own");
const screenPage = asked ? await connect((t) => t.type === "page" && /\/screen\.html/.test(t.url), 20) : null;
check(Boolean(screenPage), "the window opens, with the screen's page in it", JSON.stringify((await targets()).filter((t) => t.type === "page").map((t) => t.url)));
if (screenPage) {
  check(await until(async () => (await screenPage.run(`[...document.querySelectorAll("iframe")].some((f) => f.src.includes("/glyx.notes/"))`)) === true, 10000), "which holds the app's frame");
  const inWindow = await until(async () => {
    // The card's page is of the same plugin: the screen's is the one told its surface.
    for (const t of (await targets()).filter((x) => x.type === "iframe" && x.url.includes("plugin.localhost/glyx.notes/"))) {
      const p = await connect((x) => x.id === t.id, 1);
      const said = p && (await p.run(`typeof host === "object" ? host.surface : ""`));
      p?.ws.close();
      if (said === "window") return true;
    }
    return false;
  }, 10000);
  check(inWindow, "and the app's page is told it is in a window");
  // The window may call the host only as its app, and not for what needs the shell.
  const denied = await screenPage.run(`window.__TAURI__.core.invoke("settings_head").then(() => "allowed", (e) => "refused: " + String(e?.message || e))`);
  check(/^refused/.test(denied || ""), "the window cannot call the shell's commands", JSON.stringify(denied));
  await sleep(500);
  check(screenPage.errors.length === 0, "nothing threw in the window", screenPage.errors.join("\n        "));
  screenPage.ws.close();
  const label = "screen-glyx_notes";
  await invoke("screen_window_close", { label, plugin: "glyx.notes", forget: true });
  check(await until(async () => !(await targets()).some((t) => t.type === "page" && /\/screen\.html/.test(t.url)), 8000), "and it closes");
}
await escape();
await shell.run(`[...document.querySelectorAll("#tabs .tab")].find((b) => b.textContent.trim() === "Home")?.click()`);
check(await until(async () => ((await cards()) || []).length === HOME.length && ((await cards()) || []).every((c) => c.frame), 8000), "the dashboard is whole after it");

console.log("A pet");
// Beagle (copied in above): on the desktop, in a window of its own (pet.html), its page told it is
// a pet; kept inside Glyx's window (frameOnly), on the stage over the dashboard; taken out of
// glyx.json, it goes. The assistant is not a pet (its drawer, above).
const petFrame = () => shell.run(`(() => { const f = document.querySelector(".cstage iframe"); return f ? f.src : ""; })()`);
const petWindow = async () => (await targets()).some((t) => t.type === "page" && /\/pet\.html/.test(t.url));
const withPet = readConfig();
withPet.pet = { plugin: "cleon.beagle" };
fs.writeFileSync(configFile, JSON.stringify(withPet, null, 2));
check(await until(petWindow, 12000), "a pet named in glyx.json lives on the desktop, in a window of its own");
const petPage = await until(async () => {
  const p = await connect((t) => t.type === "iframe" && t.url.includes("plugin.localhost/cleon.beagle/"), 1);
  const said = p && (await p.run(`typeof host === "object" ? host.mode + "/" + host.pluginApiVersion : ""`));
  p?.ws.close();
  return /^pet\/\d+$/.test(said || "");
}, 10000);
check(petPage, "its page is told it is a pet, and its plugin's apiVersion");
check(((await cards()) || []).length === HOME.length && (await petFrame()) === "", "with the cards still on the page, and no pet over them");
const inside = readConfig();
inside.pet.frameOnly = true;
fs.writeFileSync(configFile, JSON.stringify(inside, null, 2));
check(await until(async () => /\/cleon\.beagle\//.test((await petFrame()) || ""), 12000), "kept inside Glyx's window, it is over the dashboard", await petFrame());
check(await until(async () => !(await petWindow()), 8000), "and its desktop window goes");
await shot(shell, "pet");
const noPet = readConfig();
delete noPet.pet;
fs.writeFileSync(configFile, JSON.stringify(noPet, null, 2));
check(await until(async () => (await petFrame()) === "", 10000), "and goes when glyx.json no longer names it", await petFrame());

console.log("The host stays in step");
// The tray's label is set from a worker every few seconds (label.rs): the host must still answer.
await sleep(4000);
const layout = await Promise.race([invoke("layout_get"), sleep(5000).then(() => ({ error: "no answer in 5 s" }))]);
check(layout?.ok?.pages?.length >= 2, "layout_get answers while labels are being set", JSON.stringify(layout).slice(0, 200));
check(((await cards()) || []).find((c) => c.plugin === "glyx.system")?.status === "ok", "the System card has a reading");

console.log("Nothing threw");
// A widget's frame is a target of its own. Connecting to one replays what its page threw so far
// (Runtime.enable hands over the messages the browser kept).
const frames = (await targets()).filter((t) => t.type === "iframe" && t.url.includes("plugin.localhost/"));
const thrown = [...shell.errors.map((e) => `shell: ${e}`)];
for (const t of frames) {
  const p = await connect((x) => x.id === t.id, 1);
  if (!p) continue;
  await sleep(200);
  thrown.push(...p.errors.map((e) => `${new URL(t.url).pathname}: ${e}`));
  p.ws.close();
}
// Tauri's own init scripts run in every plugin frame on Windows and one of them throws there
// (wry puts every init script in every frame; tracked upstream): not Glyx's, and without effect.
const ours = thrown.filter((e) => !/Cannot read properties of undefined \(reading 'plugins'\)/.test(e) && !/ResizeObserver loop/.test(e));
check(ours.length === 0, "no error in the shell or in a card while all this ran", ours.join("\n        "));
check(frames.length >= HOME.length, "the cards' frames are there to ask", String(frames.length));
console.log(`       (${thrown.length - ours.length} known errors left out, of ${frames.length} frames and the shell)`);

console.log("An error of the shell's is said and logged");
// A dev build with its own config folder logs there (main.rs log_plugin), not in an installed
// Glyx's %LOCALAPPDATA%\app.glyx.desktop\logs\glyx.log.
const logFile = path.join(configDir, "logs", "glyx.log");
const logged = (text) => { try { return fs.readFileSync(logFile, "utf8").includes(text); } catch { return false; } };
const mark = `smoke ${Date.now()}`;
const said = () => shell.run(`[...document.querySelectorAll(".toasts > *")].some((t) => /Something went wrong/.test(t.textContent))`);
// A refusal of the host's that nobody caught: logged, and the user is left alone.
await shell.run(`void Promise.reject({ code: "RATE_LIMITED", message: ${JSON.stringify(`${mark} refused`)} })`);
check(await until(() => logged(`${mark} refused`), 6000), "a refusal nobody caught goes to glyx.log");
check((await said()) === false, "without a word to the user");
await shell.run(`void setTimeout(() => { throw new Error(${JSON.stringify(`${mark} thrown`)}); }, 0)`);
check(await until(async () => (await said()) === true, 6000), "an error thrown is said, with a way to reload");
check(await until(() => logged(`${mark} thrown`), 6000), "and goes to glyx.log");

console.log("Quit while typing");
// Notes saves half a second after the last key. Quit asked for right after a key: the pages are
// told to hand over what they hold before Glyx goes (settle.rs), so the text is on the disk.
await shell.run(`[...document.querySelectorAll("#tabs .tab")].find((b) => b.textContent.trim() === "Second")?.click()`);
await until(async () => ((await cards()) || []).some((c) => c.plugin === "glyx.notes" && c.frame), 8000);
const notesPage = await frameOfPlugin("glyx.notes", async (p) => (await p.run(`typeof host === "object" && host.mode === "card" && !!document.getElementById("pad")`)) === true);
const typed = `typed at quit ${Date.now()}`;
if (!notesPage) check(false, "the Notes card's page is there to type into");
else {
  await until(async () => (await notesPage.run(`!document.getElementById("pad").disabled && document.getElementById("pad").offsetParent !== null`)) === true, 5000);
  await notesPage.run(`(() => { const p = document.getElementById("pad"); p.focus(); p.value = ${JSON.stringify(typed)}; p.dispatchEvent(new InputEvent("input", { bubbles: true })); })()`);
  notesPage.ws.close();
}
// On a busy computer: the read a save starts with and its write each take longer than the quiet
// moment the shell waits for (it went without them, and the text was lost).
const slowed = await shell.run(`(() => { const T = window.__TAURI__, was = T.core.invoke; const slow = (c, a, ...r) => (c === "plugin_call" && ["state.get", "state.write"].includes(a?.method) ? new Promise((k) => setTimeout(k, 600)).then(() => was(c, a, ...r)) : was(c, a, ...r)); Object.defineProperty(window, "__TAURI__", { value: { ...T, core: { ...T.core, invoke: slow } }, configurable: true, writable: true }); return window.__TAURI__.core.invoke === slow; })()`).catch((e) => String(e));
check(slowed === true, "saves are slowed, as on a busy computer", String(slowed));
// Not awaited to its answer: Glyx goes before one comes.
void invoke("window_action", { action: "quit" });
check(await until(() => exited, 8000), "Glyx goes within a few seconds of Quit");
if (!exited) app.kill();
await sleep(500);
if (notesPage) check(Boolean(onDisk("glyx.notes", typed)), "what was typed in Notes a moment before Quit is on the disk", filesUnder(work).filter((f) => f.includes("glyx.notes")).join("\n        "));
try { fs.rmSync(work, { recursive: true, force: true }); } catch {}
console.log(failed ? `\n${failed} failed` : "\nAll passed");
process.exit(failed ? 1 : 0);
