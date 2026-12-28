// Tries a page of 48 cells across (docs/grid.md §7) in a real Glyx, at the size of a 2560 × 1440 screen
// and in a narrow window: that the cards sit where glyx.json says, that a drag past cell 24 is
// saved, that Edit layout changes the grid and takes it back, and that a narrow window writes nothing.
//
//   cd src-tauri && cargo build        (the debug glyx.exe)
//   node tools/smoke/grid.mjs [path to a debug glyx.exe] [folder for screenshots]
//
// Its own config folder, WebView2 profile and windows off the screen, as tools/smoke/app-smoke.mjs.
// Exit code 0 when every check passed.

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

const work = fs.mkdtempSync(path.join(os.tmpdir(), "glyx-grid-"));
const configDir = path.join(work, "config");
const configFile = path.join(configDir, "glyx.json");
fs.mkdirSync(configDir, { recursive: true });
// Widgets that need no network and no account. The first page is of 24 cells, the second of 48, the third of 48 on one screen.
const PLUGINS = ["glyx.clock", "glyx.calendar", "glyx.todo", "glyx.system", "glyx.timer", "glyx.habits", "glyx.notes", "glyx.breaks"];
const place = (of, prefix, across) => of.map((plugin, i) => ({ plugin, id: `${prefix}${i}`, x: (i % across) * 6, y: Math.floor(i / across) * 8, cols: 6, rows: 8, fixed: true }));
fs.writeFileSync(configFile, JSON.stringify({
  pages: [{ name: "Home", widgets: place(PLUGINS.slice(0, 6), "h", 4) }, { name: "Wide", grid: 48, widgets: place(PLUGINS, "w", 8) },
    { name: "One", grid: 48, mode: "fit", widgets: place(PLUGINS.slice(0, 5), "f", 8) }],
}, null, 2));
const readConfig = () => JSON.parse(fs.readFileSync(configFile, "utf8"));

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
/** The window's page as large as a screen of this size, with no window to resize. */
const screen = async (width, height) => {
  await shell.call("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  await sleep(900);
};
const page = (name) => shell.run(`[...document.querySelectorAll("#tabs .tab")].find((b) => b.textContent.trim() === ${JSON.stringify(name)})?.click()`);
/** Each card on show: its id, and its cell, row and size in px, as laid out. */
const cards = (root = "#dash") => shell.run(`(() => { const d = document.querySelector(${JSON.stringify(root)}); if (!d) return []; const b = d.getBoundingClientRect();
  return [...d.querySelectorAll(".widget")].map((w) => { const r = w.getBoundingClientRect(); return { id: w.dataset.id, status: w.dataset.status, grid: w.style.gridColumn + " | " + w.style.gridRow,
    x: Math.round(r.left - b.left), y: Math.round(r.top - b.top + d.scrollTop), w: Math.round(r.width), h: Math.round(r.height), over: w.dataset.overflow || "" }; }); })()`);
const cells = () => shell.run(`document.querySelector("#dash").style.getPropertyValue("--grid-cells")`);
const apart = (list) => list.every((a, i) => list.every((b, j) => i >= j || a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y));
const drag = async (from, to, steps = 12) => {
  const mouse = (type, x, y, buttons) => shell.call("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons, clickCount: 1 });
  await mouse("mouseMoved", from.x, from.y, 0);
  await mouse("mousePressed", from.x, from.y, 1);
  for (let i = 1; i <= steps; i++) await mouse("mouseMoved", from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps, 1), await sleep(30);
  await sleep(300);
  await mouse("mouseReleased", to.x, to.y, 0);
};
const grip = (id) => shell.run(`(() => { const r = document.querySelector('.widget[data-id="${id}"] .w-head .t')?.getBoundingClientRect(); return r ? { x: Math.round(r.left + 12), y: Math.round(r.top + r.height / 2) } : null; })()`);
const wide = () => readConfig().pages[1];
const editing = () => shell.run(`document.body.classList.contains("editing")`);
const button = (sel, text) => shell.run(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(sel)})].find((n) => n.textContent.includes(${JSON.stringify(text)})); if (!b || b.disabled) return false; b.click(); return true; })()`);
const edit = async () => {
  await shell.run(`document.querySelector("#btnMore")?.click(), document.querySelector('.act-menu [data-more="layout"]')?.click()`);
  return until(editing, 8000);
};
const grids = () => shell.run(`[...document.querySelectorAll(".grid-menu .am-item[aria-checked]")].map((b) => ({ text: b.textContent, on: b.getAttribute("aria-checked"), off: b.disabled }))`);

console.log("A page of 48 cells at 2560 × 1440");
await screen(2560, 1440);
check(await until(async () => { const c = await cards(); return c.length === 6 && c.every((x) => x.status === "ok"); }, 40000), "the page of 24 cells has its cards", JSON.stringify(await cards()));
check((await cells()) === "24", "and is drawn on 24", await cells());
const card24 = (await cards())[0];
await shot(shell, "home-24");
await page("Wide");
check(await until(async () => { const c = await cards(); return c.length === PLUGINS.length && c.every((x) => x.status === "ok"); }, 40000), "the page of 48 has its cards", JSON.stringify(await cards()));
check((await cells()) === "48", "and is drawn on 48", await cells());
await sleep(1500);
let on = await cards();
check(on.every((c, i) => c.grid === `${i * 6 + 1} / span 6 | 1 / span 8`), "all eight side by side, where glyx.json has them", JSON.stringify(on.map((c) => c.grid)));
check(on[0].w > 290 && on[0].w < 320 && card24.w > on[0].w * 1.8, "each as large as on a 1282 px window, half as wide as on 24 cells", `${card24.w} -> ${on[0].w} px`);
check(on.every((c) => !c.over), "none spills out of its card", JSON.stringify(on.filter((c) => c.over)));
check(!(await shell.run(`!!document.getElementById("gridNote")`)), "no line about a narrow window");
check(!((await invoke("settings_get")).ok?.issues?.warnings || []).length, "glyx.json is read with no warning");
await shot(shell, "wide-48");

console.log("A card dragged past cell 24");
{
  const from = await grip("w0"), to = { x: from.x + Math.round((on[7].x - on[0].x)), y: from.y + 8 * 43 };
  await drag(from, to);
  check(await until(() => wide().widgets[0].x === 42 && wide().widgets[0].y === 8, 8000), "is saved there", JSON.stringify(wide().widgets[0]));
  check(wide().grid === 48, "and the page keeps its grid");
  await shot(shell, "dragged");
  check(await button(".toast-act", "Undo"), "with Undo");
  check(await until(() => wide().widgets[0].x === 0 && wide().widgets[0].y === 0, 8000), "which puts it back", JSON.stringify(wide().widgets[0]));
}

console.log("The same page in a narrow window");
{
  await sleep(3500);
  const before = JSON.stringify(readConfig().pages);
  await screen(1282, 822);
  check((await cells()) === "24", "it is shown on 24 cells", await cells());
  const c = await cards();
  check(c.length === PLUGINS.length && apart(c), "no card over another", JSON.stringify(c.map((x) => x.grid)));
  check(c.every((x) => x.w > 290), "each still wide enough", JSON.stringify(c.map((x) => x.w)));
  check(/48/.test((await shell.run(`document.getElementById("gridNote")?.textContent`)) || ""), "and a line says why");
  await shot(shell, "narrow");
  const from = await grip("w0");
  await drag(from, { x: from.x + 400, y: from.y + 100 });
  await sleep(1000);
  check(JSON.stringify(readConfig().pages) === before, "a drag there moves nothing, and glyx.json is as it was");
  await screen(2560, 1440);
  on = await cards();
  check((await cells()) === "48" && on.every((x, i) => x.grid.startsWith(`${i * 6 + 1} /`)), "wide again, every card is back where it was", JSON.stringify(on.map((x) => x.grid)));
  check(!(await shell.run(`!!document.getElementById("gridNote")`)), "and the line is gone");
}

console.log("A page of 48 cells that fits the screen");
{
  await page("One");
  check(await until(async () => { const c = await cards(); return c.length === 5 && c.every((x) => x.status === "ok"); }, 30000), "has its cards", JSON.stringify(await cards()));
  await sleep(1200);
  const at = JSON.stringify((await cards()).map((c) => c.grid)), before = JSON.stringify(readConfig().pages);
  check((await cells()) === "48" && (await cards()).every((c, i) => c.grid.startsWith(`${i * 6 + 1} / span 6 | 1 `)), "where glyx.json has them", at);
  await screen(1000, 700);
  const c = await cards();
  check((await cells()) === "24" && apart(c), "narrow, it is shown on 24, none over another", JSON.stringify(c.map((x) => x.grid)));
  await shell.run(`document.querySelector("#dash").scrollTop = 0`);
  await screen(2560, 1440);
  await sleep(600);
  check((await cells()) === "48" && JSON.stringify((await cards()).map((x) => x.grid)) === at, "wide again, as it was", JSON.stringify((await cards()).map((x) => x.grid)));
  check(JSON.stringify(readConfig().pages) === before, "and glyx.json is as it was");
}

console.log("A height set in a narrow window");
{
  await page("Wide");
  await until(async () => (await cards()).length === PLUGINS.length, 8000);
  await screen(1282, 822);
  const edge = await shell.run(`(() => { const r = document.querySelector('.widget[data-id="w1"] .w-grip')?.getBoundingClientRect(); return r ? { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } : null; })()`);
  await drag(edge, { x: edge.x, y: edge.y - 4 * 45 });
  check(await until(() => wide().widgets[1].rows === 4, 8000), "is saved", JSON.stringify(wide().widgets[1]));
  check(wide().widgets.every((w, i) => w.x === i * 6 && w.y === 0 && w.cols === 6), "with every card still on its own cells of the 48", JSON.stringify(wide().widgets.map((w) => [w.x, w.y, w.cols, w.rows])));
  await shell.run(`[...document.querySelectorAll(".toast-act")].at(-1)?.click()`);
  check(await until(() => wide().widgets[1].rows === 8, 8000), "and Undo puts it back");
  await screen(2560, 1440);
}

console.log("Edit layout");
{
  await page("Home");
  await until(async () => (await cards()).length === 6, 8000);
  const saved = JSON.stringify(readConfig().pages);
  check(await edit(), "opens");
  const lanes = () => shell.run(`document.querySelectorAll("#edash .e-cells i").length`);
  const label = () => shell.run(`document.querySelector(".eb-grid")?.textContent`);
  const spots = () => shell.run(`[...document.querySelectorAll("#edash .ghost .g-size")].map((b) => b.textContent.split(" ")[0]).join(" ")`);
  const sizes = await spots();
  check((await lanes()) === 24 && /24/.test(await label()), "the grid button says 24", await label());
  check(await button(".eb-grid", "24"), "and opens its menu");
  const list = await grids();
  check(list.length === 3 && list[0].on === "true" && list.every((g) => !g.off), "with three grids, all there is room for", JSON.stringify(list));
  await shot(shell, "grid-menu");
  check(await button(".grid-menu .am-item", "48"), "48 is picked");
  await sleep(300);
  const e48 = await cards("#edash");
  check((await lanes()) === 48 && (await spots()) === sizes, "every card keeps its cells and rows", `${sizes} -> ${await spots()}`);
  check(e48[0].w < 320 && e48[1].x < 340, "and is smaller", JSON.stringify(e48));
  await shot(shell, "edit-48");
  await shell.run(`document.querySelector(".editbar .ibtn").click()`);
  await sleep(200);
  check((await lanes()) === 24, "one Undo takes it back");
  await shell.run(`document.querySelectorAll(".editbar .ibtn")[1].click()`);
  await sleep(200);
  await button(".editbar .btn", "Smart layout");
  await sleep(2500);
  const smart = await cards("#edash");
  check(apart(smart) && Math.max(...smart.map((c) => c.x + c.w)) > 1300, "Smart layout uses the room past cell 24", JSON.stringify(smart));
  await shot(shell, "smart-48");
  await shell.run(`document.querySelector(".editbar .ibtn").click()`);
  await sleep(200);
  check(JSON.stringify(readConfig().pages) === saved, "nothing is written before Done");
  await button(".editbar .btn", "Done");
  check(await until(() => readConfig().pages[0].grid === 48, 8000), "Done writes the page's grid", JSON.stringify(readConfig().pages[0]));
  check(await until(async () => !(await editing()) && (await cells()) === "48" && (await cards()).every((c) => c.status === "ok"), 10000), "and the dashboard is drawn on it", await cells());
  const was = JSON.parse(saved)[0].widgets, now = readConfig().pages[0].widgets;
  check(now.every((w, i) => ["x", "y", "cols", "rows"].every((k) => w[k] === was[i][k])), "no card moved or changed size in cells", JSON.stringify(now));

  await page("Wide");
  await until(async () => (await cards()).length === PLUGINS.length, 8000);
  await edit();
  await button(".eb-grid", "48");
  await button(".grid-menu .am-item", "24");
  await sleep(400);
  const back = await cards("#edash");
  const width = await shell.run(`document.getElementById("edash").clientWidth`);
  check(apart(back) && back.every((c) => c.x + c.w <= width), "to fewer cells, cards with no room left are laid out again", JSON.stringify(back));
  await button(".editbar .btn", "Done");
  check(await until(() => wide().grid === undefined && wide().widgets.every((w) => w.x + w.cols <= 24), 8000), "and glyx.json has a page of 24 again", JSON.stringify(wide()));
  await until(async () => !(await editing()), 8000);
  await screen(1282, 822);
  await edit();
  await button(".eb-grid", "24");
  const narrow = await grids();
  check(narrow.length === 3 && narrow[1].off && narrow[2].off && !narrow[0].off, "in a narrow window the grids it has no room for are off", JSON.stringify(narrow));
  await shot(shell, "grid-menu-narrow");
}

check(!shell.errors.length, "nothing threw in the shell", shell.errors.join("\n        "));
app.kill();
await until(() => exited, 5000);
await sleep(500);
try { fs.rmSync(work, { recursive: true, force: true }); } catch {}
console.log(failed ? `\n${failed} failed` : "\nAll passed");
process.exit(failed ? 1 : 0);
