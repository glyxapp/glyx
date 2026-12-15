// Tries every widget at every size it declares, the shell and each mini app's screen, in windows
// from wide to narrow, and says what spills out (docs/responsive.md §4). A debug build on its own
// config folder and WebView2 profile, its windows beyond every screen, driven over the DevTools
// protocol as tools/smoke/app-smoke.mjs does; your dashboard and data are never touched.
//
//   cd src-tauri && cargo build        (the debug glyx.exe)
//   node tools/responsive/check.mjs [--exe path] [--widths 1920,1282,1100,960,760,420]
//                                   [--plugins glyx.clock,glyx.weather] [--shots folder] [--json file]
//
// A widget says itself what still spills out after fitting (glyx-sdk.js auditFit: the card's
// data-overflow); the shell and the screens are measured from outside. Exit code 0 when nothing
// spills. Widgets that call a provider with your sign-in (AI usage) are left out, as in the smoke.

import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "../..");
const arg = (name, fallback = null) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const exe = arg("exe", path.join(ROOT, "src-tauri/target/debug/glyx.exe"));
const WIDTHS = arg("widths", "1920,1282,1100,960,760,420").split(",").map(Number);
const ONLY = arg("plugins") ? new Set(arg("plugins").split(",")) : null;
const shots = arg("shots");
const jsonOut = arg("json");
const HEIGHT = 820;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (!fs.existsSync(exe)) {
  console.error("Build first: cargo build (in src-tauri)");
  process.exit(1);
}
if (shots) fs.mkdirSync(shots, { recursive: true });

// Every declared shape of every plugin (and of each variant with shapes of its own).
const SKIP = new Set(["glyx.claude-usage", "glyx.chatgpt-usage", "glyx.ai-cost", "glyx.assistant"]);
const items = [];
for (const d of fs.readdirSync(path.join(ROOT, "plugins"))) {
  if (SKIP.has(d) || (ONLY && !ONLY.has(d))) continue;
  const file = path.join(ROOT, "plugins", d, "manifest.json");
  if (!fs.existsSync(file)) continue;
  const m = JSON.parse(fs.readFileSync(file, "utf8"));
  const sets = [];
  if (m.size?.shapes) sets.push([null, m.size.shapes]);
  for (const [k, v] of Object.entries(m.variants || {})) {
    if (v.size?.shapes && JSON.stringify(v.size.shapes) !== JSON.stringify(m.size?.shapes)) sets.push([k, v.size.shapes]);
  }
  for (const [variant, shapes] of sets) for (const s of shapes) {
    const [cols, rows] = s.split("x").map(Number);
    items.push({ plugin: d, variant, cols, rows });
  }
}
// Onto pages of 24 × 16, the largest first, at the first place each fits.
const pages = [];
const free = (occ, x, y, w, h) => {
  if (x + w > 24 || y + h > 16) return false;
  for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) if (occ[j]?.[i]) return false;
  return true;
};
const put = (p, it, x, y) => {
  for (let j = y; j < y + it.rows; j++) { p.occ[j] ||= []; for (let i = x; i < x + it.cols; i++) p.occ[j][i] = 1; }
  p.widgets.push({ plugin: it.plugin, ...(it.variant ? { variant: it.variant } : {}), x, y, cols: it.cols, rows: it.rows, fixed: true });
};
for (const it of items.sort((a, b) => b.rows * b.cols - a.rows * a.cols)) {
  let done = false;
  for (const p of pages) {
    if (p.widgets.length >= 14) continue;
    for (let y = 0; y < 16 && !done; y++) for (let x = 0; x < 24 && !done; x++) if (free(p.occ, x, y, it.cols, it.rows)) (put(p, it, x, y), (done = true));
    if (done) break;
  }
  if (!done) {
    const p = { occ: [], widgets: [] };
    put(p, it, 0, 0);
    pages.push(p);
  }
}

const PORT = await new Promise((resolve, reject) => {
  const s = net.createServer().once("error", reject);
  s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); });
});
const work = fs.mkdtempSync(path.join(os.tmpdir(), "glyx-responsive-"));
const configDir = path.join(work, "config");
fs.mkdirSync(configDir, { recursive: true });
fs.writeFileSync(path.join(configDir, "glyx.json"), JSON.stringify({ pages: pages.map((p, i) => ({ name: `P${i + 1}`, widgets: p.widgets })) }, null, 2));
console.log(`${items.length} cards on ${pages.length} pages, windows ${WIDTHS.join(", ")} px wide`);

const app = spawn(exe, [], {
  env: {
    ...process.env,
    GLYX_CONFIG_DIR: configDir,
    WEBVIEW2_USER_DATA_FOLDER: path.join(work, "webview"),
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

const targets = async () => (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
async function attach(t) {
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((r, no) => ((ws.onopen = r), (ws.onerror = no)));
  let seq = 0;
  const pending = new Map();
  ws.onmessage = (m) => { const msg = JSON.parse(m.data); if (msg.id && pending.has(msg.id)) pending.get(msg.id)(msg); };
  const call = (method, params = {}) => new Promise((res) => {
    const id = ++seq;
    pending.set(id, res);
    ws.send(JSON.stringify({ id, method, params }));
    setTimeout(() => res({ timeout: true }), 8000);
  });
  const run = async (expression) => {
    const r = (await call("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result;
    return r?.exceptionDetails ? { error: r.exceptionDetails.exception?.description || r.exceptionDetails.text } : r?.result?.value;
  };
  return { ws, call, run };
}
async function connect(match, tries = 60) {
  for (let i = 0; i < tries; i++) {
    try { const t = (await targets()).find(match); if (t) return await attach(t); } catch {}
    await sleep(1000);
  }
  return null;
}
const until = async (test, ms) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(300)) if (await test()) return true; return false; };
async function quit(code) {
  try { await shell?.run(`window.__TAURI__.core.invoke("window_action", { action: "quit" })`); } catch {}
  await sleep(1500);
  app.kill();
  await sleep(500);
  try { fs.rmSync(work, { recursive: true, force: true }); } catch {}
  process.exit(code);
}

// What spills past the right or left edge (and the bottom, `down`) of the page it runs in, not
// clipped by a box inside it: for the shell's overlays and a screen, which the SDK does not judge
// from outside (a screen scrolls down, so only across counts there).
const SPILL = (down) => `(() => {
  const W = innerWidth, H = innerHeight, de = document.documentElement, out = [];
  const shown = (el) => { let { left, top, right, bottom } = el.getBoundingClientRect();
    for (let p = el.parentElement; p && p !== de; p = p.parentElement) { const s = getComputedStyle(p);
      if (s.overflowX === "visible" && s.overflowY === "visible") continue; const c = p.getBoundingClientRect();
      left = Math.max(left, c.left); top = Math.max(top, c.top); right = Math.min(right, c.right); bottom = Math.min(bottom, c.bottom);
      if (right - left <= 2 || bottom - top <= 2) return null; } return { left, top, right, bottom }; };
  for (const el of document.querySelectorAll("body *")) {
    if (el.closest("[hidden],[aria-hidden=true],[data-bleed],template,script,style,dialog:not([open])")) continue;
    if (el.firstElementChild && ![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && !/^(BUTTON|INPUT|SELECT|IMG|svg)$/.test(el.tagName)) continue;
    const s = getComputedStyle(el); if (s.display === "none" || s.visibility === "hidden" || +s.opacity === 0) continue;
    const r = shown(el); if (!r) continue;
    const dx = Math.max(r.right - W, -r.left, 0), dy = ${down} ? Math.max(r.bottom - H, 0) : 0;
    if (dx > 1 || dy > 1) out.push(el.tagName.toLowerCase() + (el.id ? "#" + el.id : "") + " '" + (el.textContent || el.title || "").trim().slice(0, 30) + "' " + Math.round(dx) + "/" + Math.round(dy));
  }
  return out;
})()`;

const shell = await connect((t) => t.type === "page" && /^http:\/\/(tauri\.localhost|127\.0\.0\.1:\d+)\//.test(t.url));
if (!shell) { app.kill(); throw new Error("Glyx did not start"); }
if (!(await until(async () => (await shell.run(`!!document.getElementById("dash") && !!window.__TAURI__`)) === true, 20000))) {
  console.error("Glyx started, but its page did not load. Build again: cd src-tauri && cargo build");
  await quit(1);
}
await shell.call("Page.enable");
const shot = async (name) => {
  if (!shots) return;
  const r = await shell.call("Page.captureScreenshot", { format: "jpeg", quality: 70 });
  if (r.result?.data) fs.writeFileSync(path.join(shots, `${name}.jpg`), Buffer.from(r.result.data, "base64"));
};
const escape = async () => {
  for (const type of ["keyDown", "keyUp"]) await shell.call("Input.dispatchKeyEvent", { type, key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await sleep(250);
};
const goPage = (name) => shell.run(`[...document.querySelectorAll("#tabs .tab")].find((b) => b.textContent.trim() === ${JSON.stringify(name)})?.click()`);
const cards = () => shell.run(`[...document.querySelectorAll("#dash .widget")].filter((w) => w.checkVisibility()).map((w) => ({ plugin: w.dataset.plugin, status: w.dataset.status, w: Math.round(w.getBoundingClientRect().width), h: Math.round(w.getBoundingClientRect().height), overflow: w.dataset.overflow || "", at: w.dataset.overflowAt || "" }))`);

const found = [];
const report = (where, what) => { found.push({ where, what }); console.log(`  ✗ ${where}: ${what}`); };
await sleep(2500);
for (const W of WIDTHS) {
  console.log(`Window ${W} px`);
  await shell.call("Emulation.setDeviceMetricsOverride", { width: W, height: HEIGHT, deviceScaleFactor: 1, mobile: false });
  await sleep(900);
  // The title bar: every button it shows inside the window, and room for the page's tabs.
  const bar = await shell.run(`(() => { const off = [...document.querySelectorAll(".titlebar button")].filter((b) => !b.closest(".tabs") && b.checkVisibility() && b.getBoundingClientRect().right > innerWidth + 1).map((b) => b.id || b.title);
    const t = document.getElementById("tabs"); return { off, tabs: t ? t.clientWidth : 0 }; })()`);
  if (bar.off.length) report(`${W} title bar`, `buttons past the edge: ${bar.off.join(", ")}`);
  if (bar.tabs < 40) report(`${W} title bar`, `the page tabs have ${bar.tabs} px`);
  await shot(`shell-${W}`);
  for (const [what, open] of [["Settings", `document.querySelector("#btnMore")?.click(), document.querySelector('.act-menu [data-more="settings"]')?.click()`], ["Add widget", `document.querySelector("#btnAdd")?.click()`],
    ["Mini apps", `document.querySelector("#btnApps")?.click()`], ["Search", `document.querySelector("#btnSearch")?.click()`], ["Gallery", `dispatchEvent(new CustomEvent("glyx:gallery"))`]]) {
    await shell.run(open);
    await sleep(1500);
    const spill = await shell.run(SPILL(false));
    if (spill?.length) report(`${W} ${what}`, spill.slice(0, 3).join(" | "));
    await shot(`${what.replace(/\W+/g, "-").toLowerCase()}-${W}`);
    await escape();
    await escape();
  }
  // Widgets, page by page: the cards' own word (data-overflow).
  for (let i = 0; i < pages.length; i++) {
    await goPage(`P${i + 1}`);
    await sleep(400);
    await until(async () => { const c = (await cards()) || []; return c.length && c.every((x) => x.status && x.status !== "loading"); }, 15000);
    await sleep(1600); // the SDK audits 350 ms after its last fit
    for (const c of (await cards()) || []) if (c.overflow) report(`${W} ${c.plugin} ${c.w}×${c.h}`, c.at || c.overflow);
    await shot(`page${i + 1}-${W}`);
  }
  // Each mini app's screen on the page.
  await shell.run(`document.querySelector("#btnApps")?.click()`);
  await until(async () => (await shell.run(`document.querySelectorAll(".lnv-tile").length`)) > 0, 8000);
  const tiles = await shell.run(`document.querySelectorAll(".lnv-tile").length`);
  await escape();
  for (let k = 0; k < tiles; k++) {
    await shell.run(`document.querySelector("#btnApps")?.click()`);
    await until(async () => (await shell.run(`document.querySelectorAll(".lnv-tile").length`)) > 0, 8000);
    const name = await shell.run(`(() => { const t = document.querySelectorAll(".lnv-tile")[${k}]; if (!t || t.classList.contains("off")) return null; t.click(); return t.querySelector("b")?.textContent || "?"; })()`);
    if (!name) { await escape(); continue; }
    await sleep(3000);
    for (const t of (await targets()).filter((x) => x.type === "iframe" && /plugin\.localhost\//.test(x.url))) {
      const c = await attach(t).catch(() => null);
      if (!c) continue;
      const mode = await c.run(`typeof host === "object" && host.visible !== false ? host.mode : null`);
      if (mode && mode !== "card") {
        const spill = await c.run(SPILL(false));
        if (spill?.length) report(`${W} ${name} (screen)`, spill.slice(0, 3).join(" | "));
      }
      c.ws.close();
    }
    await shot(`app-${name.replace(/\W+/g, "-")}-${W}`);
    await goPage("P1");
    await sleep(400);
  }
}
if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify(found, null, 1));
console.log(found.length ? `\n${found.length} places spill out.` : "\nNothing spills out.");
await quit(found.length ? 1 : 0);
